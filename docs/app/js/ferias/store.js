import {collection,doc,getDocsFromServer,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import {positive,recipeCost,moneyRound,saleQuote,normalize} from "./domain.mjs";
const kinds=new Set(["products","purchases","batches","sales","requests","transfers"]);
const shared="inventario-global";
const isGlobal=key=>key.startsWith("global-");
const identity=(name,variant)=>encodeURIComponent(JSON.stringify([name,variant].map(normalize)));
const supplyData=(id,x)=>({
  id,name:x.name??x.nombre??id,unit:x.unit??x.unidad??"",
  unitCost:Number(x.cantidadPaquete)>0?Number(x.costoPaquete??NaN)/Number(x.cantidadPaquete):Number(x.unitCost??x.costoUnitario??NaN),
  available:0
});
export function fairStore(db){
  const root=id=>doc(db,"ferias",id);
  const inventory=kind=>collection(db,"ferias",shared,kind);
  const child=(id,kind,key)=>{
    if(!kinds.has(kind))throw Error("Colección inválida");
    const global=(kind==="products"||kind==="batches")&&isGlobal(key);
    return doc(db,"ferias",global?shared:id,kind,key);
  };
  const plan=(id,key)=>doc(db,"ferias",id,"plans",key);
  const read=async ref=>(await getDocsFromServer(ref)).docs.map(d=>({...d.data(),id:d.id}));
  const local=(id,kind)=>read(collection(db,"ferias",id,kind));
  const list=async(id,kind)=>{
    if(kind==="supplies")return (await read(collection(db,"insumos"))).map(x=>supplyData(x.id,x));
    if(!kinds.has(kind))throw Error("Colección inválida");
    const rows=await local(id,kind);
    if(kind==="batches")return rows.concat((await read(inventory(kind))).filter(b=>b.fairId===id));
    if(kind!=="products")return rows;
    const [catalog,plans,batches,sales]=await Promise.all([
      read(inventory(kind)),local(id,"plans"),list(id,"batches"),local(id,"sales")
    ]);
    return rows.concat(catalog.filter(p=>!p.deleted).map(p=>{
      const lots=batches.filter(b=>b.productId===p.id&&!b.voided);
      const sold=sales.filter(s=>!s.voided).flatMap(s=>s.items).filter(i=>i.productId===p.id);
      return {...p,planned:plans.find(x=>x.id===p.id)?.qty??0,
        produced:lots.filter(b=>b.kind==="shared-production").reduce((n,b)=>n+b.qty,0),
        purchased:lots.filter(b=>b.kind==="resale").reduce((n,b)=>n+b.qty,0),
        fairRemaining:lots.reduce((n,b)=>n+b.remaining,0),
        sold:sold.reduce((n,i)=>n+i.qty,0)};
    }));
  };
  const listFairs=async()=> (await read(collection(db,"ferias"))).filter(x=>x.id!==shared);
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
    const ref=child(id,"products",key||"global-"+doc(inventory("products")).id);
    const nameKey=identity(p.name,p.variant||"");
    if(nameKey.length>1200)throw Error("El nombre y la variante son demasiado largos");
    const index=doc(db,"ferias",shared,"identities",nameKey);
    await runTransaction(db,async tx=>{
      const old=await tx.get(ref);
      if(key&&!old.exists())throw Error("Producto inexistente");
      const previous=old.data();
      if(previous?.deleted)throw Error("Producto eliminado");
      const global=isGlobal(ref.id);
      if(!global)await writable(tx,id);
      const indexed=global?await tx.get(index):null;
      if(indexed?.exists()&&indexed.data().productId!==ref.id)throw Error("Ya existe un producto con ese nombre y variante");
      const previousIndex=global&&previous?.nameKey&&previous.nameKey!==nameKey
        ?doc(db,"ferias",shared,"identities",previous.nameKey):null;
      const {category,size,description,price,planned,recipe,extraCost,labor,promoQty,promoPrice,provisional,estimatedCost,estimatedMaterials}=p;
      positive(extraCost||0,"Adicionales",true);positive(labor||0,"Mano de obra",true);
      for(const item of recipe||[]){
        positive(item.qty,"Cantidad de receta");
        const supply=await tx.get(doc(db,"insumos",item.supplyId));
        if(!supply.exists())throw Error("Insumo inexistente");
      }
      if(promoQty||promoPrice){positive(promoQty,"Cantidad promoción");positive(promoPrice,"Precio promoción");if(!Number.isInteger(promoQty)||promoQty<2||promoPrice>price*promoQty)throw Error("Promoción inválida");}
      if(previous?.available>0&&normalize(previous.variant)!==normalize(p.variant))throw Error("No cambies la variante con stock disponible");
      const fair=id&&global?await tx.get(root(id)):null;
      if(global){
        if(previousIndex)tx.delete(previousIndex);
        tx.set(index,{productId:ref.id});
        if(fair?.exists()&&fair.data().status!=="finished")tx.set(plan(id,ref.id),{qty:planned});
      }
      tx.set(ref,{name:p.name.trim(),variant:(p.variant||"").trim(),category:category||"",size:size||"",description:description||"",price,recipe:recipe||[],extraCost:extraCost||0,labor:labor||0,promoQty:promoQty||0,promoPrice:promoPrice||0,provisional:!!provisional,estimatedCost:estimatedCost??null,estimatedMaterials:estimatedMaterials||[],
        ...(global?{nameKey}:{planned}),...(!old.exists()?{produced:0,available:0,purchased:0,sold:0,damaged:0}:{}),updatedAt:serverTimestamp()},{merge:true});
    });return ref.id;
  }
  async function produce(id,key,qty,operationId){
    const ref=child(id,"products",key),batch=child(id,"batches",isGlobal(key)?"global-"+operationId:operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [p,b]=await Promise.all([tx.get(ref),tx.get(batch)]);if(b.exists())return;if(!p.exists())throw Error("Producto inexistente");
      const product=p.data();if(product.archived||product.deleted)throw Error("Producto fuera del catálogo");if(product.provisional||!product.recipe?.length)throw Error("Confirmá una receta real y sus costos antes de producir");
      const ids=[...new Set((product.recipe||[]).map(x=>x.supplyId))];
      const refs=ids.map(k=>doc(db,"insumos",k));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const supplies=snaps.map((s,i)=>{
        if(!s.exists())throw Error("Insumo inexistente");
        return supplyData(ids[i],s.data());
      });
      positive(qty,"Cantidad");if(!Number.isInteger(qty))throw Error("Cantidad entera requerida");const needs=product.recipe.map(x=>({id:x.supplyId,required:x.qty*qty}));
      const unitCost=recipeCost(product,supplies);

      tx.update(ref,{produced:product.produced+qty,available:product.available+qty});
      tx.set(batch,{kind:"shared-production",fairId:id,productName:product.name,variant:product.variant||"",productId:key,qty,remaining:qty,unitCost,needs:needs.map(n=>{
        const supply=supplies.find(s=>s.id===n.id);
        return {supplyId:n.id,name:supply.name,unit:supply.unit,qty:n.required,unitCost:supply.unitCost};
      }),extraCost:product.extraCost||0,labor:product.labor||0,createdAt:serverTimestamp()});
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
    await runTransaction(db,async tx=>{await writable(tx,id);const b=await tx.get(ref);if(!b.exists())throw Error("Lote inexistente");const batch=b.data();if(batch.fairId&&batch.fairId!==id)throw Error("Lote de otra feria");if(batch.voided)return;if(batch.kind&&!["shared-production","production","initial"].includes(batch.kind))throw Error("Las compras requieren una reversión de compra");
      if(batch.remaining!==batch.qty)throw Error("El lote tiene unidades utilizadas");
      const productRef=child(id,"products",batch.productId),p=await tx.get(productRef);
      if(!p.exists()||p.data().available<batch.qty||(batch.kind!=="initial"&&p.data().produced<batch.qty))throw Error("Stock insuficiente para revertir");
      const legacyNeeds=new Map();
      if(batch.kind==="production"||!batch.kind){
        for(const item of batch.needs??[])legacyNeeds.set(item.supplyId,(legacyNeeds.get(item.supplyId)||0)+item.qty);
      }
      const historicalRefs=[...legacyNeeds.keys()].map(key=>doc(db,"ferias",id,"supplies",key));
      const historical=await Promise.all(historicalRefs.map(ref=>tx.get(ref)));
      if(historical.some(s=>!s.exists()))throw Error("Falta un insumo histórico de esta feria");
      historical.forEach((s,i)=>tx.update(historicalRefs[i],{available:s.data().available+legacyNeeds.get(s.id)}));
      tx.update(productRef,{available:p.data().available-batch.qty,
        produced:Math.max(0,p.data().produced-(batch.kind==="initial"&&batch.fairId?0:batch.qty))});
      tx.update(ref,{voided:true,remaining:0,voidedAt:serverTimestamp()});
    });
  }
  async function buyResale(id,key,p,operationId){
    positive(p.qty,"Cantidad");positive(p.amount,"Importe");if(!Number.isInteger(p.qty)||!p.date)throw Error("Revisá cantidad y fecha");
    const ref=child(id,"products",key),purchase=child(id,"purchases",operationId),batch=child(id,"batches",isGlobal(key)?"global-"+operationId:operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [old,prior,lot]=await Promise.all([tx.get(ref),tx.get(purchase),tx.get(batch)]);if(prior.exists())return;if(lot.exists()||!old.exists())throw Error("Producto inexistente u operación duplicada");
      const product=old.data();if(product.archived||product.deleted||product.provisional||(product.recipe||[]).length)throw Error("Seleccioná un producto de reventa sin receta");
      const amount=moneyRound(p.amount);
      tx.update(ref,{purchased:(product.purchased||0)+p.qty,available:product.available+p.qty});
      tx.set(purchase,{kind:"resale",productId:key,concept:product.name,qty:p.qty,amount,date:p.date,supplier:p.supplier||"",method:p.method||"",createdAt:serverTimestamp()});
      tx.set(batch,{kind:"resale",fairId:id,productName:product.name,variant:product.variant||"",productId:key,qty:p.qty,remaining:p.qty,unitCost:amount/p.qty,needs:[],createdAt:serverTimestamp()});
    });
  }
  async function sell(id,lines,discount,payments,operationId,extra=0){
    const sale=child(id,"sales",operationId);
    const lots=(await local(id,"batches")).concat(await read(inventory("batches")));
    const ids=[...new Set(lines.map(l=>l.productId))];
    const candidates=lots.filter(l=>ids.includes(l.productId)&&!l.voided&&l.remaining>0).sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||(a.createdAt?.nanoseconds||0)-(b.createdAt?.nanoseconds||0)||a.id.localeCompare(b.id));
    return runTransaction(db,async tx=>{
      await writable(tx,id);const prior=await tx.get(sale);if(prior.exists())return prior.data();
      const refs=ids.map(k=>child(id,"products",k));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const products=snaps.map((s,i)=>{if(!s.exists())throw Error("Producto inexistente");return {...s.data(),id:ids[i]}});
      const quote=saleQuote(lines,products,discount,extra);
      const methods=new Set(["cash","transfer","debit","credit","other"]);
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
    if(isGlobal(key))throw Error("El stock global ya está disponible en todas las ferias");
    const source=child(from,"products",key),target=child(to,"products",operationId),record=child(from,"transfers",operationId),incoming=child(to,"transfers",operationId);
    const candidates=(await list(from,"batches")).filter(b=>b.productId===key&&!b.voided&&b.remaining>0).sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||(a.createdAt?.nanoseconds||0)-(b.createdAt?.nanoseconds||0)||a.id.localeCompare(b.id));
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
  async function adoptStock(id,sourceKey,targetKey,qty,op){
    positive(qty,"Cantidad");
    if(!Number.isSafeInteger(qty)||isGlobal(sourceKey)||!isGlobal(targetKey))throw Error("Seleccioná un producto histórico y uno del catálogo");
    const source=child(id,"products",sourceKey),target=child(id,"products",targetKey);
    const movement=child(id,"transfers",op);
    const candidates=(await local(id,"batches")).filter(b=>b.productId===sourceKey&&!b.voided&&b.remaining>0)
      .sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||(a.createdAt?.nanoseconds||0)-(b.createdAt?.nanoseconds||0)||a.id.localeCompare(b.id));
    await runTransaction(db,async tx=>{
      const [fair,origin,dest,prior]=await Promise.all([tx.get(root(id)),tx.get(source),tx.get(target),tx.get(movement)]);
      if(prior.exists())return;
      if(!fair.exists()||!origin.exists()||!dest.exists()||dest.data().archived||dest.data().deleted)throw Error("El producto seleccionado ya no está disponible");
      const previous=origin.data(),product=dest.data();
      if(identity(previous.name,previous.variant||"")!==product.nameKey)throw Error("El nombre y la variante deben coincidir con el catálogo");
      if(!Number.isSafeInteger(previous.available)||previous.available<qty)throw Error("Stock insuficiente");
      const refs=candidates.map(b=>child(id,"batches",b.id)),snaps=await Promise.all(refs.map(r=>tx.get(r)));
      let pending=qty;
      const allocations=[];
      for(const [i,snap] of snaps.entries()){
        if(!pending)break;
        const lot=snap.data();
        if(!lot||lot.voided||lot.remaining<=0||lot.productId!==sourceKey)continue;
        const n=Math.min(pending,lot.remaining);
        pending-=n;
        positive(lot.unitCost,"Costo histórico",true);
        allocations.push({i,qty:n,unitCost:lot.unitCost});
      }
      if(pending)throw Error("Stock histórico insuficiente");
      tx.update(source,{available:previous.available-qty,transferredOut:(previous.transferredOut||0)+qty});
      tx.update(target,{available:product.available+qty});
      allocations.forEach((a,i)=>{
        tx.update(refs[a.i],{remaining:snaps[a.i].data().remaining-a.qty});
        tx.set(child(id,"batches","global-"+op+"-"+i),{kind:"transfer",fairId:id,productId:targetKey,
          productName:product.name,variant:product.variant||"",qty:a.qty,remaining:a.qty,unitCost:a.unitCost,
          originBatch:refs[a.i].id,createdAt:serverTimestamp()});
      });
      tx.set(movement,{direction:"catalog",productId:sourceKey,targetProductId:targetKey,productName:product.name,
        qty,cost:moneyRound(allocations.reduce((n,a)=>n+a.qty*a.unitCost,0)),createdAt:serverTimestamp()});
    });
  }
  async function adjustStock(id,key,qty,cost,reason,operationId,initial=false){
    if(!Number.isSafeInteger(qty)||qty===0||(initial&&qty<0))throw Error("Ingresá una cantidad entera válida");
    if(qty>0)positive(cost,"Costo",true);
    if(!reason.trim())throw Error("Ingresá el motivo");
    const global=isGlobal(key);
    const ref=child(id,"products",key),batch=child(id,"batches",global?"global-"+operationId:operationId);
    const movement=child(id,"transfers",operationId);
    const candidates=qty<0?(await (global?read(inventory("batches")):local(id,"batches")))
      .filter(b=>b.productId===key&&!b.voided&&b.remaining>0)
      .sort((a,b)=>(a.createdAt?.seconds||0)-(b.createdAt?.seconds||0)||(a.createdAt?.nanoseconds||0)-(b.createdAt?.nanoseconds||0)||a.id.localeCompare(b.id)):[];
    await runTransaction(db,async tx=>{
      await writable(tx,id);
      const [p,b,m]=await Promise.all([tx.get(ref),tx.get(batch),tx.get(movement)]);
      if(b.exists()||m.exists())return;
      const product=p.data();
      if(!p.exists()||product.archived||product.deleted)throw Error("Producto fuera del catálogo");
      if(!Number.isSafeInteger(product.available+qty)||product.available+qty<0)throw Error("Stock insuficiente");
      const refs=candidates.map(b=>child(id,"batches",b.id));
      const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const allocations=[];
      let pending=Math.max(0,-qty);
      for(let i=0;i<snaps.length&&pending;i++){
        const lot=snaps[i].data();
        if(!lot||lot.voided||lot.productId!==key||lot.remaining<=0)continue;
        const taken=Math.min(lot.remaining,pending);
        pending-=taken;
        allocations.push({batchId:refs[i].id,qty:taken,unitCost:lot.unitCost});
        tx.update(refs[i],{remaining:lot.remaining-taken});
      }
      if(pending)throw Error("Stock histórico insuficiente");
      tx.update(ref,{available:product.available+qty});
      if(qty>0)tx.set(batch,{kind:initial?"initial":"adjustment",fairId:id,productId:key,productName:product.name,
        variant:product.variant||"",qty,remaining:qty,unitCost:cost,needs:[],reason,createdAt:serverTimestamp()});
      tx.set(movement,{direction:"adjustment",productId:key,productName:product.name,qty,reason,allocations,
        cost:moneyRound(qty>0?qty*cost:allocations.reduce((n,a)=>n+a.qty*a.unitCost,0)),createdAt:serverTimestamp()});
    });
  }
  const addStock=(id,key,qty,cost,op)=>adjustStock(id,key,qty,cost,"Carga inicial",op,true);
  async function productStatus(id,key,action){
    const ref=child(id,"products",key);
    await runTransaction(db,async tx=>{
      if(!isGlobal(key))await writable(tx,id);
      const p=await tx.get(ref),product=p.data();
      if(!p.exists()||product.deleted)throw Error("Producto inexistente");
      if(action!=="restore"&&product.available!==0)throw Error("Retirá el stock antes de archivar o eliminar");
      if(action==="delete"){
        if(product.sold>0)throw Error("Archivá el producto para conservar la posibilidad de anular sus ventas");
        if(!isGlobal(key))throw Error("Archivá el producto histórico para conservar su referencia");
        tx.delete(doc(db,"ferias",shared,"identities",product.nameKey));
        tx.update(ref,{deleted:true,archived:true});
      }else tx.update(ref,{archived:action==="archive"});
    });
  }
  return {addStock,adjustStock,adoptStock,productStatus,listFairs,list,saveFair,saveProduct,produce,expense,reverseBatch,buyResale,sell,voidSale,saveRequest,updateRequest,transferStock};
}
