// Dominio puro: sin acceso a Firebase ni al inventario general.
export const moneyRound = n => Math.round((n + Number.EPSILON)*100)/100;
export function positive(n, label, zero=false){
  if(typeof n!=="number" || !Number.isFinite(n) || (zero?n<0:n<=0)) throw Error(label+" inválido");
  return n;
}
export function recipeCost(product, supplies){
  return moneyRound((product.recipe||[]).reduce((sum,r)=>{
    const supply=supplies.find(x=>x.id===r.supplyId);
    if(!supply)throw Error("Insumo no encontrado");
    return sum+positive(r.qty,"Cantidad")*positive(supply.unitCost,"Costo unitario",true);
  },0)+positive(product.extraCost||0,"Adicionales",true)+positive(product.labor||0,"Mano de obra",true));
}
export function productionPlan(product,supplies,qty){
  positive(qty,"Cantidad"); if(!Number.isInteger(qty))throw Error("Cantidad entera requerida");
  const needs=new Map();
  for(const r of product.recipe||[])needs.set(r.supplyId,(needs.get(r.supplyId)||0)+positive(r.qty,"Cantidad de receta")*qty);
  if(!needs.size)throw Error("Definí una receta primero");
  return [...needs].map(([id,required])=>{
    const s=supplies.find(x=>x.id===id);if(!s)throw Error("Insumo inexistente");
    return {id,required,available:s.available,missing:Math.max(0,required-s.available)};
  });
}
export const a6Template={name:"Cuadernito A6 de 50 hojas blancas",category:"Cuadernos",size:"A6",description:"Obra 90 g; tapa cartón gris forrada; contratapa gris; espiral transparente 7 mm",price:5000,promoQty:2,promoPrice:8500,estimatedCost:800,provisional:true,estimatedMaterials:[{name:"Cartón gris",qty:1,cost:95},{name:"Fotográfico adhesivo exterior A4",qty:0.5,cost:81.90},{name:"Fotográfico adhesivo interior A4",qty:0.25,cost:40.95},{name:"Papel obra A4 90 g",qty:12.5,cost:325},{name:"Espiral 7 mm",qty:0.5,cost:45.95}],recipe:[],planned:0,produced:0,available:0};
export function summarize({purchases=[],products=[],sales=[]}){
  const investment=purchases.filter(x=>x.kind!=="general").reduce((a,x)=>a+x.amount,0);
  const expenses=purchases.filter(x=>x.kind==="general").reduce((a,x)=>a+x.amount,0);
  const revenue=sales.filter(x=>!x.voided).reduce((a,x)=>a+x.total,0);
  return {investment,expenses,revenue,unrecovered:Math.max(0,investment+expenses-revenue),planned:products.reduce((a,x)=>a+x.planned,0),produced:products.reduce((a,x)=>a+x.produced,0),available:products.reduce((a,x)=>a+x.available,0)};
}
