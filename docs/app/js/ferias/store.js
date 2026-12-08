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
      tx.set(ref,{name,category:category||"",size:size||"",description:description||"",price,planned,recipe:recipe||[],extraCost:extraCost||0,labor:labor||0,promoQty:promoQty||0,promoPrice:promoPrice||0,provisional:!!provisional,estimatedCost:estimatedCost??null,estimatedMaterials:estimatedMaterials||[],...(!old.exists()?{produced:0,available:0,purchased:0,sold:0,damaged:0}:{}),updatedAt:serverTimestamp()},{merge:true});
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
  return {listFairs,list,saveFair,saveProduct,purchaseSupply,produce};
}
