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
    return {id,required,available:positive(s.available,"Stock",true),missing:Math.max(0,required-s.available)};
  });
}
export const a6Template={name:"Cuadernito A6 de 50 hojas blancas",category:"Cuadernos",size:"A6",description:"Obra 90 g; tapa cartón gris forrada; contratapa gris; espiral transparente 7 mm",price:5000,promoQty:2,promoPrice:8500,estimatedCost:800,provisional:true,estimatedMaterials:[{name:"Cartón gris",qty:1,cost:95},{name:"Fotográfico adhesivo exterior A4",qty:0.5,cost:81.90},{name:"Fotográfico adhesivo interior A4",qty:0.25,cost:40.95},{name:"Papel obra A4 90 g",qty:12.5,cost:325},{name:"Espiral 7 mm",qty:0.5,cost:45.95}],recipe:[],planned:0,produced:0,available:0};
export function summarize({purchases=[],products=[],sales=[]}){
  const investment=purchases.filter(x=>x.kind!=="general").reduce((a,x)=>a+x.amount,0);
  const expenses=purchases.filter(x=>x.kind==="general").reduce((a,x)=>a+x.amount,0);
  const revenue=sales.filter(x=>!x.voided).reduce((a,x)=>a+x.total,0);
  return {investment,expenses,revenue,unrecovered:Math.max(0,investment+expenses-revenue),planned:products.reduce((a,x)=>a+x.planned,0),produced:products.reduce((a,x)=>a+x.produced,0),available:products.reduce((a,x)=>a+x.available,0)};
}

export function materialForecast(products,supplies){
 const totals=new Map(),pending=[];
 for(const p of products){
  const qty=Math.max(0,(p.planned||0)-(p.produced||0)-(p.purchased||0));
  if(!qty)continue;
  if(p.provisional||!p.recipe?.length||p.recipe.some(r=>!Number.isFinite(supplies.find(s=>s.id===r.supplyId)?.unitCost))){pending.push({name:p.name,qty});continue;}
  for(const n of productionPlan(p,supplies,qty))totals.set(n.id,(totals.get(n.id)||0)+n.required);
 }
 return {pending,materials:[...totals].map(([id,required])=>{const s=supplies.find(x=>x.id===id);const missing=Math.max(0,required-s.available);return {id,name:s.name,unit:s.unit,required,available:s.available,missing,estimatedCost:moneyRound(missing*s.unitCost)};})};
}
export function saleQuote(lines,products,discount=0,extra=0){
 positive(discount,"Descuento",true);positive(extra,"Monto extra",true);const grouped=new Map();
 for(const l of lines){positive(l.qty,"Cantidad");if(!Number.isInteger(l.qty))throw Error("Cantidad entera requerida");grouped.set(l.productId,(grouped.get(l.productId)||0)+l.qty);}
 if(!grouped.size)throw Error("Carrito vacío");
 const items=[...grouped].map(([productId,qty])=>{const p=products.find(x=>x.id===productId);if(!p||p.archived||p.deleted||!Number.isFinite(p.available)||p.available<qty)throw Error("Stock insuficiente");positive(p.price,"Precio",true);const promo=p.promoQty>=2&&p.promoPrice>0&&p.promoPrice<=p.price*p.promoQty;const packs=promo?Math.floor(qty/p.promoQty):0;return {productId,name:p.name,variant:p.variant||"",qty,price:p.price,packs,total:moneyRound(packs*(p.promoPrice||0)+(qty-packs*(p.promoQty||0))*p.price)};});
 const subtotal=moneyRound(items.reduce((a,x)=>a+x.total,0));if(discount>subtotal)throw Error("Descuento superior al total");return {items,subtotal,discount,extra:moneyRound(extra),total:moneyRound(subtotal-discount+moneyRound(extra))};
}

export const normalize = value => String(value??"").normalize("NFD").replace(/\p{M}/gu,"").trim().toLocaleLowerCase("es-AR").replace(/\s+/g," ");

export function profitability(cost,price,quantity,targetMargin){
 positive(cost,"Costo",true);
 positive(price,"Precio",true);
 positive(quantity,"Cantidad");
 positive(targetMargin,"Margen objetivo",true);
 if(!Number.isSafeInteger(quantity)||targetMargin>=100)throw Error("Ingresá una cantidad entera y un margen menor al 100 %");
 return {manufacturing:moneyRound(cost*quantity),profit:moneyRound((price-cost)*quantity),
  margin:price?(price-cost)/price*100:null,
  suggested:Math.ceil(cost/(1-targetMargin/100)*100)/100};
}
