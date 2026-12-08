import {collection,doc,getDocsFromServer,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import {positive,recipeCost,productionPlan,moneyRound,saleQuote} from "./domain.mjs";
const kinds=new Set(["supplies","products","purchases","batches","sales","requests","transfers"]);
export function fairStore(db){
  const root=id=>doc(db,"ferias",id);
  const child=(id,kind,key)=>{if(!kinds.has(kind))throw Error("Colección inválida");return doc(db,"ferias",id,kind,key)};
  const list=async(id,kind)=>{if(kind==="supplies")return (await getDocsFromServer(collection(db,"insumos"))).docs.map(d=>{const x=d.data();return {...x,id:d.id,name:x.name??x.nombre??d.id,unit:x.unit??x.unidad??"",unitCost:Number(x.cantidadPaquete)>0?Number(x.costoPaquete)/Number(x.cantidadPaquete):Number(x.unitCost??x.costoUnitario??NaN),available:0}});if(!kinds.has(kind))throw Error("Colección inválida");return (await getDocsFromServer(collection(db,"ferias",id,kind))).docs.map(d=>({...d.data(),id:d.id}))};
  const listFairs=async()=> (await getDocsFromServer(collection(db,"ferias"))).docs.map(d=>({...d.data(),id:d.id}));
  async function saveFair(id,data){
    if(!data.name.trim()||!data.start||!data.end||data.end<data.start||!["preparation","active","finished"].includes(data.status))throw Error("Revisá los datos de la feria");
    const ref=id?root(id):doc(collection(db,"ferias"));
    await runTransaction(db,async tx=>{const old=await tx.get(ref);if(id&&!old.exists())throw Error("Feria inexistente");tx.set(ref,{name:data.name.trim(),start:data.start,end:data.end,location:data.location||"",notes:data.notes||"",status:data.status,updatedAt:serverTimestamp(),...(!old.exists()?{createdAt:serverTimestamp(),schemaVersion:1}:{})},{merge:true})});
    return ref.id;
  }
  async function writable(tx,id){const snap=await tx.get(root(id));if(!snap.exists()||snap.data().status==="finished")throw Error("Feria inexistente o finalizada");}
  async function saveProduct(id,key,p){
    if(!p.name.trim())throw Error("Ingresá nombre");
    positive(p.price,"Precio",true);positive(p.planned,"Plan",true);if(!Number.isInteger(p.planned))throw Error("Plan entero requerido");
    const ref=key?child(id,"products",key):doc(collection(db,"ferias",id,"products"));
    await runTransaction(db,async tx=>{await writable(tx,id);const old=await tx.get(ref);if(key&&!old.exists())throw Error("Producto inexistente");
      const {name,category,size,description,price,planned,recipe,extraCost,labor,promoQty,promoPrice,provisional,estimatedCost,estimatedMaterials}=p;
      positive(extraCost||0,"Adicionales",true);positive(labor||0,"Mano de obra",true);
      for(const item of recipe||[]){positive(item.qty,"Cantidad de receta");const supply=await tx.get(doc(db,"insumos",item.supplyId));if(!supply.exists())throw Error("Insumo inexistente");}
      if(promoQty||promoPrice){positive(promoQty,"Cantidad promoción");positive(promoPrice,"Precio promoción");if(!Number.isInteger(promoQty)||promoQty<2||promoPrice>price*promoQty)throw Error("Promoción inválida");}
      if(old.exists()&&old.data().available>0&&(old.data().variant||"")!==(p.variant||""))throw Error("No cambies la variante con stock disponible");
      tx.set(ref,{name,variant:p.variant||"",category:category||"",size:size||"",description:description||"",price,planned,recipe:recipe||[],extraCost:extraCost||0,labor:labor||0,promoQty:promoQty||0,promoPrice:promoPrice||0,provisional:!!provisional,estimatedCost:estimatedCost??null,estimatedMaterials:estimatedMaterials||[],...(!old.exists()?{produced:0,available:0,purchased:0,sold:0,damaged:0}:{}),updatedAt:serverTimestamp()},{merge:true});
    });return ref.id;
  }
  async function purchaseSupply(id,key,p,operationId){
    positive(p.packagePrice,"Precio",true);positive(p.unitsPerPackage,"Unidades");positive(p.packages,"Paquetes");if(!p.name.trim())throw Error("Ingresá nombre");
    const ref=key?child(id,"supplies",key):doc(collection(db,"ferias",id,"supplies"));
    const purchase=child(id,"purchases",operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [old,prior]=await Promise.all([tx.get(ref),tx.get(purchase)]);if(prior.exists())return;if(key&&!old.exists())throw Error("Insumo inexistente");
      if(!p.unit?.trim()||!p.date)throw Error("Completá unidad y fecha");if(old.exists()&&old.data().unit!==p.unit)throw Error("No se puede cambiar la unidad de un insumo existente");
      const units=p.unitsPerPackage*p.packages,amount=moneyRound(p.packagePrice*p.packages);
      tx.set(ref,{name:p.name,description:p.description||"",category:p.category||"",supplier:p.supplier||"",date:p.date,unit:p.unit,packagePrice:p.packagePrice,unitsPerPackage:p.unitsPerPackage,unitCost:p.packagePrice/p.unitsPerPackage,available:(old.data()?.available||0)+units,notes:p.notes||""},{merge:true});
      tx.set(purchase,{kind:"supply",supplyId:ref.id,concept:p.name,qty:units,amount,date:p.date,supplier:p.supplier||"",method:p.method||"",notes:p.notes||"",createdAt:serverTimestamp()});
    });
  }
  async function produce(id,key,qty,operationId){
    const ref=child(id,"products",key),batch=child(id,"batches",operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [p,b]=await Promise.all([tx.get(ref),tx.get(batch)]);if(b.exists())return;if(!p.exists())throw Error("Producto inexistente");
      const product=p.data();if(product.provisional||!product.recipe?.length)throw Error("Confirmá una receta real y sus costos antes de producir");
      const ids=[...new Set((product.recipe||[]).map(x=>x.supplyId))];
      const refs=ids.map(k=>doc(db,"insumos",k));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const supplies=snaps.map((s,i)=>{if(!s.exists())throw Error("Insumo inexistente");const x=s.data();const unitCost=Number(x.cantidadPaquete)>0?Number(x.costoPaquete)/Number(x.cantidadPaquete):Number(x.unitCost??x.costoUnitario??NaN);positive(unitCost,"Costo del insumo",true);return {...x,unitCost,available:0,id:ids[i]}});
      positive(qty,"Cantidad");if(!Number.isInteger(qty))throw Error("Cantidad entera requerida");const needs=product.recipe.map(x=>({id:x.supplyId,required:x.qty*qty}));
      const unitCost=recipeCost(product,supplies);
      
      tx.update(ref,{produced:product.produced+qty,available:product.available+qty});
      tx.set(batch,{kind:"shared-production",productId:key,qty,remaining:qty,unitCost,needs:needs.map(n=>({supplyId:n.id,qty:n.required,unitCost:supplies.find(s=>s.id===n.id).unitCost})),createdAt:serverTimestamp()});
    });
  }
  async function expense(id,p,operationId){
    positive(p.amount,"Importe");if(!p.concept.trim()||!p.date)throw Error("Completá concepto y fecha");
    const ref=child(id,"purchases",operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const old=await tx.get(ref);if(old.exists())return;
      tx.set(ref,{kind:"general",concept:p.concept.trim(),category:p.category||"",amount:moneyRound(p.amount),date:p.date,supplier:p.supplier||"",method:p.method||"",notes:p.notes||"",createdAt:serverTimestamp()});
    });
  }
  async function reverseBatch(id,key){
    const ref=child(id,"batches",key);
    await runTransaction(db,async tx=>{await writable(tx,id);const b=await tx.get(ref);if(!b.exists())throw Error("Lote inexistente");const batch=b.data();if(batch.voided)return;if(["resale","transfer"].includes(batch.kind))throw Error("Las compras requieren una reversión de compra");
      if(batch.remaining!==batch.qty)throw Error("El lote tiene unidades utilizadas");
      const productRef=child(id,"products",batch.productId),p=await tx.get(productRef);
      if(!p.exists()||p.data().available<batch.qty||p.data().produced<batch.qty)throw Error("Stock insuficiente para revertir");
      const restoreNeeds=batch.kind==="shared-production"?[]:batch.needs;const refs=restoreNeeds.map(n=>child(id,"supplies",n.supplyId));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      if(snaps.some(s=>!s.exists()))throw Error("Falta un insumo histórico");
      restoreNeeds.forEach((n,i)=>tx.update(refs[i],{available:snaps[i].data().available+n.qty}));
      tx.update(productRef,{available:p.data().available-batch.qty,produced:p.data().produced-batch.qty});
      tx.update(ref,{voided:true,remaining:0,voidedAt:serverTimestamp()});
    });
  }
  async function editSupply(id,key,p){
    positive(p.packagePrice,"Precio",true);positive(p.unitsPerPackage,"Unidades");if(!p.name.trim())throw Error("Ingresá nombre");
    const ref=child(id,"supplies",key);
    await runTransaction(db,async tx=>{await writable(tx,id);const old=await tx.get(ref);if(!old.exists())throw Error("Insumo inexistente");
      tx.update(ref,{name:p.name.trim(),supplier:p.supplier||"",packagePrice:p.packagePrice,unitsPerPackage:p.unitsPerPackage,unitCost:p.packagePrice/p.unitsPerPackage,notes:p.notes||""});
    });
  }
  async function buyResale(id,key,p,operationId){
    positive(p.qty,"Cantidad");positive(p.amount,"Importe");if(!Number.isInteger(p.qty)||!p.date)throw Error("Revisá cantidad y fecha");
    const ref=child(id,"products",key),purchase=child(id,"purchases",operationId),batch=child(id,"batches",operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [old,prior,lot]=await Promise.all([tx.get(ref),tx.get(purchase),tx.get(batch)]);if(prior.exists())return;if(lot.exists()||!old.exists())throw Error("Producto inexistente u operación duplicada");
      const product=old.data();if(product.provisional||(product.recipe||[]).length)throw Error("Seleccioná un producto de reventa sin receta");
      const amount=moneyRound(p.amount);
      tx.update(ref,{purchased:(product.purchased||0)+p.qty,available:product.available+p.qty});
      tx.set(purchase,{kind:"resale",productId:key,concept:product.name,qty:p.qty,amount,date:p.date,supplier:p.supplier||"",method:p.method||"",createdAt:serverTimestamp()});
      tx.set(batch,{kind:"resale",productId:key,qty:p.qty,remaining:p.qty,unitCost:amount/p.qty,needs:[],createdAt:serverTimestamp()});
    });
  }
  async function sell(id,lines,discount,payments,operationId){
    const sale=child(id,"sales",operationId);
    const lots=await list(id,"batches");
    const ids=[...new Set(lines.map(l=>l.productId))];
    const candidates=lots.filter(l=>ids.includes(l.productId)&&!l.voided&&l.remaining>0).sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||a.id.localeCompare(b.id));
    return runTransaction(db,async tx=>{
      await writable(tx,id);const prior=await tx.get(sale);if(prior.exists())return prior.data();
      const refs=ids.map(k=>child(id,"products",k));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const products=snaps.map((s,i)=>{if(!s.exists())throw Error("Producto inexistente");return {...s.data(),id:ids[i]}});
      const quote=saleQuote(lines,products,discount);
      const methods=new Set(["cash","transfer","other"]);
      for(const p of payments){if(!methods.has(p.method))throw Error("Medio de pago inválido");positive(p.amount,"Pago",true);}
      if(moneyRound(payments.reduce((a,p)=>a+p.amount,0))!==quote.total)throw Error("Los pagos deben coincidir con el total");
      const lotRefs=candidates.map(l=>child(id,"batches",l.id));const lotSnaps=await Promise.all(lotRefs.map(r=>tx.get(r)));
      const allocations=[];let cost=0;
      for(const item of quote.items){let remaining=item.qty;
        for(let i=0;i<lotSnaps.length&&remaining>0;i++){const l=lotSnaps[i].data();if(!l||l.voided||l.productId!==item.productId||l.remaining<=0)continue;const qty=Math.min(remaining,l.remaining);positive(l.unitCost,"Costo histórico",true);allocations.push({batchId:candidates[i].id,productId:item.productId,qty,unitCost:l.unitCost});remaining-=qty;cost+=qty*l.unitCost;}
        if(remaining)throw Error("Stock histórico insuficiente; actualizá y reintentá");
      }
      for(const a of allocations){const i=candidates.findIndex(l=>l.id===a.batchId);tx.update(lotRefs[i],{remaining:lotSnaps[i].data().remaining-a.qty});}
      for(const item of quote.items){const p=products.find(p=>p.id===item.productId);tx.update(child(id,"products",item.productId),{available:p.available-item.qty,sold:(p.sold||0)+item.qty});}
      const record={...quote,payments,allocations,cost:moneyRound(cost),voided:false,createdAt:serverTimestamp()};
      tx.set(sale,record);return record;
    });
  }
  async function voidSale(id,key){
    const ref=child(id,"sales",key);
    await runTransaction(db,async tx=>{await writable(tx,id);const snap=await tx.get(ref);if(!snap.exists())throw Error("Venta inexistente");const s=snap.data();if(s.voided)return;
      const ps=await Promise.all(s.items.map(i=>tx.get(child(id,"products",i.productId))));
      const bs=await Promise.all(s.allocations.map(a=>tx.get(child(id,"batches",a.batchId))));
      if(ps.some((p,i)=>!p.exists()||p.data().sold<s.items[i].qty)||bs.some((b,i)=>!b.exists()||b.data().voided||b.data().remaining+s.allocations[i].qty>b.data().qty))throw Error("No se puede restituir el stock histórico");
      s.items.forEach((i,n)=>tx.update(child(id,"products",i.productId),{available:ps[n].data().available+i.qty,sold:ps[n].data().sold-i.qty}));
      s.allocations.forEach((a,n)=>tx.update(child(id,"batches",a.batchId),{remaining:bs[n].data().remaining+a.qty}));
      tx.update(ref,{voided:true,voidedAt:serverTimestamp()});
    });
  }
  async function saveRequest(id,key,p){
    if(!p.name?.trim())throw Error("Ingresá producto o temática");
    const ref=child(id,"requests",key);
    await runTransaction(db,async tx=>{await writable(tx,id);const old=await tx.get(ref);if(old.exists())return;
      tx.set(ref,{name:p.name.trim(),reason:["soldout","notbrought","custom"].includes(p.reason)?p.reason:"custom",notes:p.notes||"",contact:p.contact||"",budget:p.budget||"",count:1,status:"pending",createdAt:serverTimestamp()});
    });
  }
  async function updateRequest(id,key,action){
    const ref=child(id,"requests",key);
    await runTransaction(db,async tx=>{await writable(tx,id);const old=await tx.get(ref);if(!old.exists())throw Error("Solicitud inexistente");
      if(action==="increment")tx.update(ref,{count:old.data().count+1,updatedAt:serverTimestamp()});
      else {if(!["pending","planned","produced","discarded"].includes(action))throw Error("Estado inválido");tx.update(ref,{status:action,updatedAt:serverTimestamp()});}
    });
  }
  async function transferStock(from,to,key,qty,operationId){
    positive(qty,"Cantidad");if(!Number.isInteger(qty)||from===to)throw Error("Traslado inválido");
    const source=child(from,"products",key),target=child(to,"products",operationId),record=child(from,"transfers",operationId),incoming=child(to,"transfers",operationId);
    const candidates=(await list(from,"batches")).filter(b=>b.productId===key&&!b.voided&&b.remaining>0).sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||a.id.localeCompare(b.id));
    await runTransaction(db,async tx=>{
      const [origin,destination,p,prior,t,inc]=await Promise.all([tx.get(root(from)),tx.get(root(to)),tx.get(source),tx.get(record),tx.get(target),tx.get(incoming)]);
      if(prior.exists())return;
      if(!origin.exists()||!destination.exists()||destination.data().status==="finished"||!p.exists()||t.exists()||inc.exists())throw Error("Destino u origen inválido");
      const product=p.data();if(!Number.isFinite(product.available)||product.available<qty)throw Error("Stock insuficiente");
      const refs=candidates.map(b=>child(from,"batches",b.id)),snaps=await Promise.all(refs.map(r=>tx.get(r)));
      let remaining=qty;const allocations=[];
      for(let i=0;i<snaps.length&&remaining>0;i++){const b=snaps[i].data();if(!b||b.voided||b.remaining<=0||b.productId!==key)continue;const n=Math.min(remaining,b.remaining);allocations.push({i,qty:n,unitCost:b.unitCost});remaining-=n;}
      if(remaining)throw Error("Stock histórico insuficiente");
      tx.update(source,{available:product.available-qty,transferredOut:(product.transferredOut||0)+qty});
      tx.set(target,{...product,recipe:[],provisional:false,planned:0,produced:0,purchased:0,sold:0,damaged:0,available:qty,transferredIn:qty,transferredOut:0,originFair:from,originProduct:key,updatedAt:serverTimestamp()});
      allocations.forEach((a,i)=>{tx.update(refs[a.i],{remaining:snaps[a.i].data().remaining-a.qty});tx.set(child(to,"batches",operationId+"-"+i),{kind:"transfer",productId:target.id,qty:a.qty,remaining:a.qty,unitCost:a.unitCost,needs:[],originBatch:candidates[a.i].id,createdAt:serverTimestamp()});});
      const data={from,to,productId:key,targetProductId:target.id,qty,cost:moneyRound(allocations.reduce((n,a)=>n+a.qty*a.unitCost,0)),createdAt:serverTimestamp()};
      tx.set(record,{...data,direction:"out"});tx.set(incoming,{...data,direction:"in"});
    });
  }
  async function addStock(id,key,qty,cost,operationId){
 positive(qty,"Cantidad");positive(cost,"Costo",true);if(!Number.isInteger(qty))throw Error("Cantidad entera requerida");const ref=child(id,"products",key),batch=child(id,"batches",operationId);await runTransaction(db,async tx=>{await writable(tx,id);const [p,b]=await Promise.all([tx.get(ref),tx.get(batch)]);if(b.exists())return;if(!p.exists())throw Error("Producto inexistente");tx.update(ref,{available:p.data().available+qty,produced:p.data().produced+qty});tx.set(batch,{kind:"initial",productId:key,qty,remaining:qty,unitCost:cost,needs:[],createdAt:serverTimestamp()});});}
 async function archiveProduct(id,key){const ref=child(id,"products",key);await runTransaction(db,async tx=>{await writable(tx,id);const p=await tx.get(ref);if(!p.exists())throw Error("Producto inexistente");if(p.data().available>0)throw Error("Retirá el stock antes de archivar");tx.update(ref,{archived:true});});}
 return {addStock,archiveProduct,listFairs,list,saveFair,saveProduct,purchaseSupply,produce,expense,reverseBatch,editSupply,buyResale,sell,voidSale,saveRequest,updateRequest,transferStock};
}
