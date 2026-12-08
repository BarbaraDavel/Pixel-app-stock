import {collection,doc,getDocsFromServer,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import {positive,recipeCost,productionPlan,moneyRound} from "./domain.mjs";
const kinds=new Set(["supplies","products","purchases","batches","sales","requests","transfers"]);
export function fairStore(db){
  const root=id=>doc(db,"ferias",id);
  const child=(id,kind,key)=>{if(!kinds.has(kind))throw Error("Colección inválida");return doc(db,"ferias",id,kind,key)};
  const list=async(id,kind)=>{if(!kinds.has(kind))throw Error("Colección inválida");return (await getDocsFromServer(collection(db,"ferias",id,kind))).docs.map(d=>({...d.data(),id:d.id}))};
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
      for(const item of recipe||[]){positive(item.qty,"Cantidad de receta");const supply=await tx.get(child(id,"supplies",item.supplyId));if(!supply.exists())throw Error("Insumo inexistente");}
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
      const units=p.unitsPerPackage*p.packages,amount=moneyRound(p.packagePrice*p.packages);
      tx.set(ref,{name:p.name,description:p.description||"",category:p.category||"",supplier:p.supplier||"",date:p.date,unit:p.unit,packagePrice:p.packagePrice,unitsPerPackage:p.unitsPerPackage,unitCost:p.packagePrice/p.unitsPerPackage,available:(old.data()?.available||0)+units,notes:p.notes||""},{merge:true});
      tx.set(purchase,{kind:"supply",supplyId:ref.id,concept:p.name,qty:units,amount,date:p.date,supplier:p.supplier||"",method:p.method||"",notes:p.notes||"",createdAt:serverTimestamp()});
    });
  }
  async function produce(id,key,qty,operationId){
    const ref=child(id,"products",key),batch=child(id,"batches",operationId);
    await runTransaction(db,async tx=>{await writable(tx,id);const [p,b]=await Promise.all([tx.get(ref),tx.get(batch)]);if(b.exists())return;if(!p.exists())throw Error("Producto inexistente");
      const product=p.data();if(product.provisional)throw Error("Confirmá receta y costos antes de producir");
      const ids=[...new Set((product.recipe||[]).map(x=>x.supplyId))];
      const refs=ids.map(k=>child(id,"supplies",k));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      const supplies=snaps.map((s,i)=>{if(!s.exists())throw Error("Insumo inexistente");return {...s.data(),id:ids[i]}});
      const needs=productionPlan(product,supplies,qty);if(needs.some(x=>x.missing>1e-8))throw Error("Insumos insuficientes");
      const unitCost=recipeCost(product,supplies);
      for(const n of needs)tx.update(child(id,"supplies",n.id),{available:Math.max(0,n.available-n.required)});
      tx.update(ref,{produced:product.produced+qty,available:product.available+qty});
      tx.set(batch,{productId:key,qty,remaining:qty,unitCost,needs:needs.map(n=>({supplyId:n.id,qty:n.required,unitCost:supplies.find(s=>s.id===n.id).unitCost})),createdAt:serverTimestamp()});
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
    await runTransaction(db,async tx=>{await writable(tx,id);const b=await tx.get(ref);if(!b.exists())throw Error("Lote inexistente");const batch=b.data();if(batch.voided)return;if(batch.kind==="resale")throw Error("Las compras requieren una reversión de compra");
      if(batch.remaining!==batch.qty)throw Error("El lote tiene unidades utilizadas");
      const productRef=child(id,"products",batch.productId),p=await tx.get(productRef);
      if(!p.exists()||p.data().available<batch.qty||p.data().produced<batch.qty)throw Error("Stock insuficiente para revertir");
      const refs=batch.needs.map(n=>child(id,"supplies",n.supplyId));const snaps=await Promise.all(refs.map(r=>tx.get(r)));
      if(snaps.some(s=>!s.exists()))throw Error("Falta un insumo histórico");
      batch.needs.forEach((n,i)=>tx.update(refs[i],{available:snaps[i].data().available+n.qty}));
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
  return {listFairs,list,saveFair,saveProduct,purchaseSupply,produce,expense,reverseBatch,editSupply,buyResale};
}
