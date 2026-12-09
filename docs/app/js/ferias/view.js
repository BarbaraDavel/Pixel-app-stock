import {fairStore} from "./store.js";
import {a6Template,recipeCost,productionPlan,summarize,materialForecast,saleQuote,normalize,profitability} from "./domain.mjs";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=v=>Number(v||0).toLocaleString("es-AR",{style:"currency",currency:"ARS"});
const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"America/Argentina/Buenos_Aires"});
const dateLabel=v=>String(v||"").split("-").reverse().join("/");
const timestampLabel=v=>v?.seconds?new Intl.DateTimeFormat("es-AR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Argentina/Buenos_Aires"}).format(new Date(v.seconds*1000)):"";
const fox=new URL("../../assets/pixel-zorrito.png",import.meta.url).href;
const label=p=>[p.name,p.variant].filter(Boolean).join(" · ");
const costFor=(p,supplies)=>p.recipe?.length?recipeCost(p,supplies):p.estimatedCost??null;
const safeCost=(p,supplies)=>{try{return costFor(p,supplies);}catch{return null;}};
const transfersForCatalog=rows=>rows.filter(t=>t.direction==="catalog").map(t=>'<p>'+esc(timestampLabel(t.createdAt))+' · '+esc(t.productName)+' · '+t.qty+' unidades · '+money(t.cost)+'</p>').join("");
const statusLabel=v=>({preparation:"En preparación",active:"En curso",finished:"Finalizada"}[v]||"Sin estado");
const field=(name,label,type="text",value="",required=true)=>'<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+(type==="number"?' step="any" min="0"':'')+'></label>';
const button=(label,action)=>'<button type="button" class="btn ghost" data-action="'+action+'">'+esc(label)+'</button>';
const paymentNames={cash:"Efectivo",transfer:"Transferencia",debit:"Débito",credit:"Crédito",other:"Otro"};
const receiptLines=sale=>'<ul class="fair-receipt-lines">'+sale.items.map(item=>'<li><span>'+item.qty+' × '+esc(label(item))+'</span><strong>'+money(item.total)+'</strong></li>').join("")+'</ul>';
const saleAdjustments=sale=>(sale.discount>0?'<p>Descuento adicional: '+money(sale.discount)+'</p>':'')+
 (sale.extra>0?'<p>Monto extra: '+money(sale.extra)+'</p>':'');
const paymentLines=sale=>(sale.payments??[]).filter(payment=>payment.amount>0||sale.total===0).map(payment=>'<li><span>'+esc(paymentNames[payment.method]??"Otro")+'</span><strong>'+money(payment.amount)+'</strong></li>').join("");
const recipeRow=(id,name,qty)=>'<div class="fair-recipe-row">'+field("recipe:"+id,name,"number",qty)+'<button type="button" class="btn ghost" data-remove-material>Quitar</button></div>';
const salePageSize=6;
const saveMessages={
 fair:"Feria abierta.",editFair:"Datos de la feria guardados.",request:"Solicitud registrada.",
 requestStatus:"Estado de la solicitud actualizado.",transfer:"Traslado registrado.",
 expense:"Gasto registrado.",resale:"Compra registrada.",product:"Producto guardado.",
 adopt:"Stock incorporado al catálogo.",initial:"Stock inicial registrado.",
 adjust:"Ajuste de stock registrado.",produce:"Producción registrada."
};
async function confirmFair(host,title,description,action){
 const dialog=document.createElement("dialog");
 dialog.className="fair-dialog";
 dialog.setAttribute("aria-label",title);
 dialog.innerHTML='<h3>'+esc(title)+'</h3><p>'+esc(description)+'</p><form method="dialog"><button class="btn ghost" value="cancel" autofocus>Cancelar</button><button class="btn primary" value="confirm">'+esc(action)+'</button></form>';
 host.append(dialog);
 const closed=new Promise(resolve=>dialog.addEventListener("close",()=>resolve(dialog.returnValue==="confirm"),{once:true}));
 dialog.showModal();
 const confirmed=await closed;
 dialog.remove();
 return confirmed;
}
const saleProductRow=p=>'<div data-sale-item><span><strong>'+esc(label(p))+'</strong><small>'+
 (p.available>0?p.available+' disponibles':'Agotado')+(p.promoQty>=2?' · '+p.promoQty+' por '+money(p.promoPrice):'')+
 '</small></span><div class="fair-product-action"><strong>'+money(p.price)+'</strong>'+
 (p.available>0?'<button type="button" class="btn ghost" data-add="'+esc(p.id)+'" aria-label="'+esc("Agregar "+label(p))+'">Agregar</button>':'')+'</div></div>';
export async function renderFerias({root,db}){
 const store=fairStore(db);let selected=null,tab="Vender",busy=false;let saleProducts=[],saleOperation=null;let receipt=null;let salePage=0,noticeTimer;
 const style=document.createElement("link");style.rel="stylesheet";style.href=new URL("../../assets/ferias.css",import.meta.url).href;
 const host=document.createElement("section");host.className="section pixel-ferias";root.replaceChildren(style,host);
 const alive=()=>host.isConnected;
 function notice(message,error=false){
  if(!alive())return;
  clearTimeout(noticeTimer);
  const toast=host.querySelector("[data-notice]");
  toast.dataset.kind=error?"error":"success";
  toast.querySelector("[role=status]").textContent=error?"":message;
  toast.querySelector("[role=alert]").textContent=error?message:"";
  toast.hidden=false;
  if(!error)noticeTimer=setTimeout(()=>{toast.hidden=true;},5500);
 }
 const fail=e=>notice(e.message||"No se pudo completar la operación",true);
 async function saveAction(task,message){
  busy=true;
  try{await task();await draw();notice(message);}catch(e){fail(e);}finally{busy=false;}
 }
 const form=(action,body)=>'<form data-form="'+action+'">'+body+'<button class="btn primary" type="submit">'+({produce:"Registrar producción",initial:"Cargar stock inicial",sale:"Guardar venta",fair:"Abrir feria",adjust:"Guardar ajuste"}[action]||"Guardar")+'</button></form>';
 const shell=body=>{if(alive())host.innerHTML='<div class="section-body">' +body+ '</div><div class="fair-notice" data-notice hidden><div role="status"></div><div role="alert"></div><button type="button" class="btn ghost" data-dismiss-notice aria-label="Cerrar aviso">×</button></div>';};
 async function draw(){
  if(!alive())return;
  shell("<p>Cargando ferias…</p>");
  try{
   const fairs=await store.listFairs();if(!alive())return;
   const f=fairs.find(x=>x.id===selected);
   if(!f){
    selected=null;
    const rows=[...fairs].sort((a,b)=>Number(a.status==="finished")-Number(b.status==="finished")||b.start.localeCompare(a.start));
    shell('<h2>Ferias</h2><div class="fair-picker">'+rows.map(x=>'<button type="button" class="btn ghost" data-fair="'+esc(x.id)+'" '+(x.status==="finished"?"data-finished":"")+'><strong>'+esc(x.name)+'</strong><span>'+esc(dateLabel(x.start))+' · '+esc(statusLabel(x.status))+'</span></button>').join("")+'</div><details '+(rows.length?"":"open")+'><summary>Nueva feria</summary>'+form("fair",field("name","Nombre")+field("start","Inicio","date",today())+field("end","Fin","date",today())+field("location","Ubicación","text","",false)+field("notes","Observaciones","text","",false))+'</details>');
    return;
   }
   const [supplies,allProducts,purchases,batches,sales,requests]=await Promise.all(["supplies","products","purchases","batches","sales","requests"].map(k=>store.list(f.id,k)));
   if(!alive())return;
   const products=allProducts.filter(p=>!p.archived);const summary=summarize({products:allProducts.map(p=>({...p,available:p.fairRemaining??p.available})),purchases,sales});
   const tools=[["Resumen","Datos de la feria"],["Productos","Catálogo"],["Stock","Stock"],["Compras","Compras y gastos"],["Costos y recetas","Costos y recetas"],["Producción","Producción"],["Planificación","Planificación"],["Solicitudes","Solicitudes"],["Cartelitos","Cartelitos"],["Comparar","Comparar ferias"],["Traslados","Traslados"]];
   const tabButton=(key,text=key)=>'<button type="button" class="btn '+(key===tab?"primary":"ghost")+'" data-tab="'+key+'" '+(key===tab?'aria-current="page"':'')+'>'+text+'</button>';
   let body='<div class="fair-heading"><div class="fair-identity"><img src="'+esc(fox)+'" alt="" width="64" height="64"><div><h2>'+esc(f.name)+'</h2><p>'+esc(dateLabel(f.start))+' · '+esc(statusLabel(f.status))+'</p></div></div>'+button("Cambiar de feria","back")+'</div>'+
    '<nav class="fair-tabs" aria-label="Feria">'+(f.status==="finished"?"":tabButton("Vender"))+tabButton("Balance")+
    '<details class="fair-tools" '+(tools.some(([key])=>key===tab)?"open":"")+'><summary>Más herramientas</summary><nav aria-label="Herramientas">'+tools.map(([key,text])=>tabButton(key,text)).join("")+'</nav></details></nav>';
   const options=products.map(p=>'<option value="'+esc(p.id)+'">'+esc(label(p))+'</option>').join("");
   if(tab==="Resumen")body+=form("editFair",field("name","Nombre","text",f.name)+field("start","Inicio","date",f.start)+field("end","Fin","date",f.end)+field("location","Ubicación","text",f.location,false)+field("notes","Observaciones","text",f.notes,false)+'<label>Estado<select name="status">'+[["preparation","En preparación"],["active","Activa"],["finished","Finalizada"]].map(([v,l])=>'<option value="'+v+'" '+(f.status===v?"selected":"")+'>'+l+"</option>").join("")+"</select></label>")+'<div class="grid-cards">'+[["Inversión",money(summary.investment)],["Gastos",money(summary.expenses)],["Planificadas",summary.planned],["Fabricadas",summary.produced],["Disponibles",summary.available]].map(([k,v])=>'<div class="metric"><div class="label">'+k+'</div><div class="value">'+v+'</div></div>').join("")+'</div>';
   const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
   const costOptions=products.map(p=>'<option value="'+esc(p.id)+'" data-cost="'+esc(safeCost(p,supplies))+'" data-price="'+p.price+'">'+esc(label(p))+'</option>').join("");
   if(tab==="Costos y recetas")body+='<h3>Calculadora de rentabilidad</h3><form data-calculator><label>Producto<select data-cost-product><option value="">Ingresar costo manual</option>'+costOptions+'</select></label>'+field("cost","Costo unitario","number")+field("price","Precio unitario","number")+field("qty","Cantidad a fabricar","number",1)+field("margin","Margen objetivo (%)","number",30)+'<output aria-live="polite"></output></form><h3>Insumos generales de Pixel</h3><p>Precios de referencia para calcular costos de fabricación.</p>'+supplies.map(s=>'<p>'+esc(s.name)+' · '+(Number.isFinite(s.unitCost)?money(s.unitCost):"Sin costo registrado")+' / '+esc(s.unit)+'</p>').join("");
   const productFields=p=>field("name","Nombre","text",p.name)+field("variant","Variante o diseño","text",p.variant,false)+field("category","Categoría","text",p.category,false)+field("size","Tamaño","text",p.size,false)+field("description","Descripción","text",p.description,false)+field("price","Precio","number",p.price)+field("planned","Objetivo para esta feria","number",p.planned??0)+field("extraCost","Adicionales por unidad","number",p.extraCost??0)+field("labor","Mano de obra","number",p.labor??0)+field("promoQty","Cantidad en promoción (0 sin promoción)","number",p.promoQty??0)+field("promoPrice","Precio de la promoción","number",p.promoPrice??0)+ '<details class="fair-recipe"><summary>Receta por unidad'+(p.recipe?.length?' · '+p.recipe.length+(p.recipe.length===1?' material':' materiales'):'')+'</summary>'+
    '<p class="fair-hint">Elegí los materiales que usás para fabricar una unidad. Si es un producto de reventa, podés dejar la receta vacía.</p>'+
    '<div class="fair-recipe-picker"><label>Material del catálogo<select data-material><option value="">Elegí un material</option>'+supplies.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name+(s.unit?" ("+s.unit+")":""))+'</option>').join("")+'</select></label>'+
    '<button type="button" class="btn ghost" data-add-material>Agregar material</button></div>'+
    '<div data-materials>'+[...new Set((p.recipe??[]).map(r=>r.supplyId))].map(id=>{
      const supply=supplies.find(s=>s.id===id);
      return recipeRow(id,supply?supply.name+(supply.unit?" ("+supply.unit+")":""):"Material que ya no figura en el catálogo",(p.recipe??[]).filter(r=>r.supplyId===id).reduce((sum,r)=>sum+r.qty,0));
    }).join("")+'</div></details>';
   const productAction=(p,action,text)=>'<button type="button" class="btn ghost" data-product="'+esc(p.id)+'" data-product-status="'+action+'">'+text+'</button>';
   if(tab==="Productos")body+='<h3>Catálogo permanente</h3>'+allProducts.map(p=>{
     const cost=safeCost(p,supplies);
     return '<details><summary>'+esc(label(p))+' · '+money(p.price)+(p.archived?' · Archivado':'')+(p.id.startsWith("global-")?'':' · Histórico de esta feria')+'</summary><p>'+(cost===null?'Costo pendiente':(p.provisional?'Costo provisional ':'Costo unitario ')+money(cost))+'</p>'+form("product",hidden("key",p.id)+productFields(p)+(p.provisional?'<label><input type="checkbox" name="confirmRecipe" value="yes"> Confirmo receta y costos reales</label>':'')+hidden("provisional",p.provisional?"yes":"no"))+(p.archived?productAction(p,"restore","Reactivar"):productAction(p,"archive","Archivar"))+(p.id.startsWith("global-")?productAction(p,"delete","Eliminar del catálogo"):"")+'</details>';
   }).join("")+button("Agregar plantilla A6","a6")+'<h3>Nuevo producto</h3>'+form("product",productFields({}));
   if(tab==="Compras"){const resale=products.filter(p=>!p.provisional&&!p.recipe?.length);if(resale.length)body+=form("resale",'<label>Producto de reventa<select name="product">'+resale.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' '+esc(p.variant)+'</option>').join("")+'</select></label>'+field("qty","Unidades","number")+field("amount","Importe total","number")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false)+field("method","Medio de pago","text","",false));}
   if(tab==="Producción"){
    body+='<h3>Producción de esta feria</h3><p class="fair-hint">Acá ves lo que registraste como fabricación para esta feria. El stock disponible también puede incluir unidades que ya tenías o compraste.</p>'+
     '<ul class="fair-production">'+products.map(p=>{
      const produced=p.produced??0,planned=p.planned??0;
      return '<li><strong>'+esc(label(p))+'</strong><span>'+(produced?produced+' fabricadas en esta feria':'Sin producción registrada')+
       ' · '+(planned?'Objetivo: '+planned:'Sin objetivo de fabricación')+
       ' · Stock disponible: '+p.available+'</span>'+
       (planned?'<progress aria-label="'+esc("Avance de producción de "+label(p))+'" max="'+planned+'" value="'+Math.min(produced,planned)+'"></progress>':'')+'</li>';
     }).join("")+'</ul>'+
     (products.length?form("produce",'<label>Producto<select name="product">'+options+'</select></label>'+field("qty","Cantidad fabricada","number","1")):"<p>Agregá un producto primero.</p>");
   }
   if(tab==="Stock"){
    body+='<h3>Stock de productos terminados</h3><p class="fair-hint">Las unidades del catálogo permanente quedan disponibles para las siguientes ferias.</p>'+products.map(p=>{
      const costField=field("cost","Cuánto te costó cada unidad ($)","number","")+
       '<p class="fair-hint">Usá lo que pagaste o gastaste al fabricar estas unidades. Por ejemplo, si 10 te costaron $ 5.000, ingresá $ 500. Ese valor queda registrado para calcular la ganancia cuando se vendan.</p>';
      return '<details><summary>'+esc(label(p))+' · '+p.available+' disponibles'+(p.id.startsWith("global-")?'':' en esta feria')+'</summary>'+
       '<details><summary>Cargar unidades que ya tenés</summary>'+form("initial",hidden("key",p.id)+field("qty","Unidades que tenés","number",1)+costField)+'</details>'+
       '<details><summary>Corregir la cantidad disponible</summary>'+form("adjust",hidden("key",p.id)+
        '<p class="fair-hint">Usá este ajuste si el conteo real es distinto del que ves en pantalla.</p><label>¿Qué necesitás hacer?<select name="direction"><option value="in">Sumar unidades al stock</option><option value="out">Restar unidades del stock</option></select></label>'+
        field("qty","Unidades a ajustar","number",1)+'<div data-adjust-cost>'+costField+'</div>'+field("reason","Motivo del ajuste").replace(' name="reason"',' name="reason" placeholder="Por ejemplo, corrección de conteo"'))+'</details></details>';
    }).join("");
    const adjustments=(await store.list(f.id,"transfers")).filter(x=>x.direction==="adjustment");
    body+='<h3>Ajustes registrados</h3>'+adjustments.map(m=>'<p>'+esc(timestampLabel(m.createdAt))+' · '+esc(m.productName)+' · '+(m.qty<0?'Se restaron ':'Se sumaron ')+Math.abs(m.qty)+' unidades · '+esc(m.reason)+' · '+money(m.cost)+'</p>').join("");
   }
   if(tab==="Compras")body+=purchases.map(p=>'<p>'+esc(dateLabel(p.date))+' · '+esc(p.concept)+' · '+money(p.amount)+'</p>').join("")+form("expense",field("concept","Concepto")+field("category","Categoría")+field("amount","Importe","number")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false)+field("method","Medio de pago","text","",false)+field("notes","Observaciones","text","",false));
   if(tab==="Producción")body+="<h3>Historial de lotes</h3>"+batches.map(b=>'<p>'+esc(b.productName||allProducts.find(p=>p.id===b.productId)?.name||b.productId)+' · '+b.qty+' unidades · '+money(b.unitCost)+'/unidad '+(b.voided?"Anulado":b.kind==="resale"?"Compra de reventa":b.kind==="adjustment"?"Ajuste de stock":b.kind==="transfer"?"Traslado":'<button type="button" class="btn ghost" data-reverse="'+esc(b.id)+'">'+(b.kind==="initial"?"Revertir carga inicial":"Revertir lote")+'</button>')+"</p>").join("");
   if(tab==="Planificación"){const forecast=materialForecast(products,supplies);body+="<h3>Materiales para completar objetivos</h3>"+forecast.materials.map(m=>'<p><strong>'+esc(m.name)+'</strong> · Necesario: '+m.required+' '+esc(m.unit)+' · Costo estimado: '+money(m.estimatedCost)+'</p>').join("")+'<p>Costo estimado de materiales: '+money(forecast.materials.reduce((a,m)=>a+m.estimatedCost,0))+'</p>'+forecast.pending.map(p=>'<p>'+esc(p.name)+' · '+p.qty+' pendientes de receta confirmada o compra</p>').join("");}
   if(tab==="Vender"&&receipt?.fairId===f.id){
    const {sale,received,change}=receipt;
    body+='<section class="fair-receipt" aria-labelledby="fair-receipt-title"><h3 id="fair-receipt-title" tabindex="-1">Venta guardada</h3><p>'+esc(f.name)+'</p>'+
     receiptLines(sale)+saleAdjustments(sale)+
     '<div class="fair-total"><span>Total cobrado</span><strong>'+money(sale.total)+'</strong></div>'+
     '<h4>Medios de pago</h4><ul class="fair-receipt-lines">'+paymentLines(sale)+
     (received!==null?'<li><span>Efectivo recibido</span><strong>'+money(received)+'</strong></li><li><span>Vuelto</span><strong>'+money(change)+'</strong></li>':'')+
     '</ul><div class="fair-receipt-actions"><button type="button" class="btn primary" data-action="new-sale">Nueva venta</button>'+tabButton("Balance","Ver balance")+'</div></section>';
   }
   if(tab==="Vender"&&receipt?.fairId!==f.id){
    saleProducts=products;
    body+='<h3>Registrar venta</h3>'+form("sale",
     '<div class="fair-catalog"><label>Buscar producto<input type="search" data-sale-search placeholder="Nombre o variante" autocomplete="off" enterkeyhint="search"></label>'+
     '<div class="fair-sale-results" data-sale-results></div><p class="fair-hint" data-sale-empty hidden></p>'+
     '<div class="fair-sale-pages" data-sale-pages hidden><button type="button" class="btn ghost" data-page="-1">Anterior</button>'+
     '<span data-sale-count aria-live="polite"></span><button type="button" class="btn ghost" data-page="1">Siguiente</button></div></div>'+
     '<div class="fair-order"><h4>Productos de esta venta</h4><div data-cart></div><p data-cart-empty>Agregá los productos que lleva el cliente.</p></div>'+
     '<div class="fair-checkout"><div class="fair-total"><span>Total a cobrar</span><output data-total aria-live="polite">—</output></div>'+
     '<label>¿Cómo paga?<select name="method"><option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="debit">Débito</option><option value="credit">Crédito</option><option value="other">Otro</option><option value="mixed">Efectivo y transferencia</option></select></label>'+
     '<div data-mixed hidden>'+field("cash","Parte en efectivo","number","0")+'</div><div data-received>'+field("received","Efectivo recibido","number","",false)+'</div>'+
     '<p data-quote aria-live="polite"></p><details><summary>Aplicar descuento</summary>'+field("discount","Descuento adicional","number","0")+'</details><details><summary>Sumar monto extra</summary>'+field("extra","Monto extra ($)","number","",false)+'</details></div>');
   }
   if(tab==="Solicitudes"){const reasons={soldout:"Agotado",notbrought:"No lo traje",custom:"Personalizado"};const states={pending:"Pendiente",planned:"Planificado",produced:"Producido",discarded:"Descartado"};body+='<h3>¿Qué te pidieron?</h3>'+form("request",field("name","Producto o temática")+'<label>Motivo<select name="reason">'+Object.entries(reasons).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join("")+'</select></label>'+field("notes","Notas","text","",false)+field("budget","Precio que pagaría","text","",false)+field("contact","Contacto opcional","text","",false))+requests.sort((a,b)=>b.count-a.count).map(r=>'<details><summary>'+esc(r.name)+' · '+r.count+' consultas · '+esc(states[r.status])+'</summary><p>'+esc(reasons[r.reason])+' · '+esc(r.notes)+'</p><p>'+esc(r.budget)+' '+esc(r.contact)+'</p><button type="button" class="btn ghost" data-request="'+esc(r.id)+'" data-request-action="increment">+1 consulta</button>'+form("requestStatus",hidden("key",r.id)+'<label>Estado<select name="status">'+Object.entries(states).map(([k,v])=>'<option value="'+k+'" '+(k===r.status?"selected":"")+'>'+v+'</option>').join("")+'</select></label>')+'</details>').join("");}
   if(tab==="Balance"){
    const valid=sales.filter(s=>!s.voided);
    const cost=valid.reduce((sum,s)=>sum+(s.cost||0),0);
    const stockValue=batches.filter(b=>!b.voided).reduce((sum,b)=>sum+b.remaining*b.unitCost,0);
    const amounts=rows=>rows.map(([key,value])=>'<p>'+key+': <strong>'+money(value)+'</strong></p>').join("");
    body+='<h3>Balance de la feria</h3><div class="fair-balance">'+amounts([
     ["Ventas",summary.revenue],["Gastos",summary.expenses],["Ganancia después de gastos",summary.revenue-cost-summary.expenses]
    ])+'</div><details><summary>Caja y detalle del balance</summary>'+amounts([
     ["Compras",summary.investment],["Costo vendido",cost],["Ganancia bruta",summary.revenue-cost],
     ["Flujo neto",summary.revenue-summary.investment-summary.expenses],["Pendiente de recuperar",summary.unrecovered],
     ["Valor actual de lotes originados en esta feria",stockValue],["Ticket promedio",valid.length?summary.revenue/valid.length:0],
     ...[["cash","Efectivo"],["transfer","Transferencia"],["debit","Débito"],["credit","Crédito"],["other","Otros"]].map(([method,name])=>[
       name,valid.flatMap(s=>s.payments).filter(p=>p.method===method).reduce((sum,p)=>sum+p.amount,0)
     ])
    ])+'<h4>Productos por unidades vendidas</h4>'+allProducts.filter(p=>p.sold>0).sort((a,b)=>b.sold-a.sold).map(p=>'<p>'+esc(label(p))+' · '+p.sold+'</p>').join("")+
     '<h4>Solicitudes más frecuentes</h4>'+[...requests].sort((a,b)=>b.count-a.count).map(r=>'<p>'+esc(r.name)+' · '+r.count+'</p>').join("")+'</details>';
   }
   if(tab==="Cartelitos")body+='<h3>Seleccioná los precios para imprimir</h3><p>Cartelitos de precios Pixel.</p>'+products.map(p=>'<label><input type="checkbox" data-sign="'+esc(p.id)+'" checked> '+esc(p.name)+' '+esc(p.variant)+'</label>').join("")+button("Imprimir selección","printSigns")+'<div data-sign-sheet>'+products.map(p=>'<article data-sign-card="'+esc(p.id)+'" style="background:#fff5e9;color:#785747;border:1px solid #d9bfa8;padding:20px;text-align:center;margin:8px"><img alt="Pixel" src="'+esc(fox)+'" style="width:70px;height:70px;object-fit:contain"><h3>'+esc(p.name)+' '+esc(p.variant)+'</h3><h2>'+money(p.price)+'</h2>'+(p.promoQty>=2?'<p>'+p.promoQty+' por '+money(p.promoPrice)+'</p>':'')+'<small>@pixel.stickerss</small></article>').join("")+'</div>';
   if(tab==="Comparar"){const rows=await Promise.all(fairs.map(async event=>{const [purchases,products,sales]=await Promise.all(["purchases","products","sales"].map(k=>store.list(event.id,k)));const m=summarize({purchases,products:products.map(p=>({...p,available:p.fairRemaining??p.available})),sales});const valid=sales.filter(s=>!s.voided);return {event,...m,cost:valid.reduce((a,s)=>a+s.cost,0),tickets:valid.length};}));if(!alive())return;body+="<h3>Historial y comparación</h3>"+rows.sort((a,b)=>b.event.start.localeCompare(a.event.start)).map(m=>'<details><summary>'+esc(m.event.name)+' · '+esc(dateLabel(m.event.start))+'</summary><p>Estado: '+esc(statusLabel(m.event.status))+'</p><p>Recaudación: '+money(m.revenue)+'</p><p>Compras: '+money(m.investment)+'</p><p>Gastos: '+money(m.expenses)+'</p><p>Resultado después de gastos: '+money(m.revenue-m.cost-m.expenses)+'</p><p>Ventas: '+m.tickets+' · Ticket promedio: '+money(m.tickets?m.revenue/m.tickets:0)+'</p><p>Fabricadas: '+m.produced+' · Unidades vigentes de sus lotes: '+m.available+'</p></details>').join("");}
   if(tab==="Balance"){
    body+='<h3>Ventas registradas</h3>'+(sales.length?[...sales].sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).map(s=>'<details><summary>'+money(s.total)+' · '+esc(timestampLabel(s.createdAt))+(s.voided?' · Anulada':'')+'</summary>'+receiptLines(s)+saleAdjustments(s)+'<ul class="fair-receipt-lines">'+paymentLines(s)+'</ul>'+(!s.voided&&f.status!=="finished"?'<button type="button" class="btn ghost" data-void-sale="'+esc(s.id)+'">Anular venta</button>':'')+'</details>').join(""):'<p>Todavía no hay ventas registradas.</p>')+button("Exportar datos CSV para Excel","exportBalance");
   }
   if(tab==="Traslados"){const targets=fairs.filter(x=>x.id!==f.id&&x.status!=="finished");const available=products.filter(p=>p.available>0&&!p.id.startsWith("global-"));const transfers=await store.list(f.id,"transfers");if(!alive())return;body+="<h3>Trasladar sobrantes</h3><p>Sin registrar una nueva compra. Se conserva el costo histórico.</p>"+(targets.length&&available.length?form("transfer",'<label>Producto<select name="product">'+available.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' '+esc(p.variant)+' · '+p.available+'</option>').join("")+'</select></label><label>Feria destino<select name="target">'+targets.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>').join("")+'</select></label>'+field("qty","Cantidad","number","1")):"<p>No hay stock o ferias de destino disponibles.</p>")+transfers.filter(t=>["in","out"].includes(t.direction)).map(t=>'<p>'+esc(t.direction==="in"?"Entrada":"Salida")+' · '+t.qty+' unidades · '+money(t.cost)+' · '+esc(fairs.find(x=>x.id===(t.direction==="in"?t.from:t.to))?.name||"Feria")+'</p>').join("");}
   if(tab==="Traslados"){
    const legacy=products.filter(p=>!p.id.startsWith("global-")&&p.available>0);
    const catalog=products.filter(p=>p.id.startsWith("global-"));
    body+='<h3>Incorporar sobrantes históricos al stock global</h3><p>Seleccioná un producto del catálogo con el mismo nombre y variante. Se conservan los lotes y sus costos.</p>'+
      legacy.map(p=>{
       const match=catalog.find(x=>normalize(x.name)===normalize(p.name)&&normalize(x.variant)===normalize(p.variant));
       return '<details><summary>'+esc(label(p))+' · '+p.available+' disponibles</summary>'+
        (match?form("adopt",hidden("source",p.id)+hidden("target",match.id)+field("qty","Unidades a incorporar","number",p.available)):
         '<p>Creá primero su ficha en el catálogo permanente.</p>')+'</details>';
      }).join("")+transfersForCatalog(await store.list(f.id,"transfers"));
   }
   shell(body);
   const saleForm=host.querySelector('form[data-form="sale"]');
   if(saleForm){salePage=0;renderSaleResults(saleForm);updateQuote(saleForm);}
  }catch(e){fail(e);}
 }
 host.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b||busy)return;
  if(b.hasAttribute("data-dismiss-notice")){b.closest("[data-notice]").hidden=true;return;}
  if(b.dataset.page){salePage+=Number(b.dataset.page);renderSaleResults(b.form);return;}
  if(b.dataset.productStatus){
   const action=b.dataset.productStatus;
   if(action!=="restore"){
    const deleting=action==="delete";
    if(!await confirmFair(host,deleting?"Eliminar producto":"Archivar producto",
      deleting?"El producto se quitará del catálogo de Ferias.":"El producto dejará de aparecer en la lista de venta.",deleting?"Eliminar":"Archivar"))return;
   }
   return saveAction(()=>store.productStatus(selected,b.dataset.product,action),
    {delete:"Producto eliminado.",archive:"Producto archivado.",restore:"Producto reactivado."}[action]);
  }
  if(b.dataset.action==="new-sale"){
   receipt=null;
   await draw();
   host.querySelector("[data-sale-search]")?.focus();
   return;
  }
  if(b.hasAttribute("data-add-material")){
   const form=b.closest("form"),select=form.querySelector("[data-material]");
   if(!select.value){select.focus();return;}
   const fieldName="recipe:"+select.value;
   const existing=form.elements.namedItem(fieldName);
   if(!existing)form.querySelector("[data-materials]").insertAdjacentHTML("beforeend",recipeRow(select.value,select.selectedOptions[0].textContent,1));
   form.elements.namedItem(fieldName).select();
   select.value="";
   return;
  }
  if(b.hasAttribute("data-remove-material")){const row=b.closest(".fair-recipe-row");row.closest("form").querySelector("[data-material]").focus();row.remove();return;}
  if(b.dataset.add){
   const f=b.closest("form");
   const cart=f.querySelector("[data-cart]");
   const product=saleProducts.find(p=>p.id===b.dataset.add);
   const input=f.elements.namedItem("qty:"+product.id);
   if(input)input.value=Math.min(product.available,Number(input.value)+1);
   else cart.insertAdjacentHTML("beforeend",'<div class="fair-cart-row"><strong>'+esc(label(product))+'</strong><div class="fair-cart-controls"><input type="number" name="qty:'+esc(product.id)+'" aria-label="'+esc("Cantidad de "+label(product))+'" value="1" min="1" max="'+product.available+'" step="1" required><span data-line-total></span><button class="btn ghost" type="button" data-remove aria-label="'+esc("Quitar "+label(product))+'">Quitar</button></div></div>');
   updateQuote(f);
   return;
  }
  if(b.hasAttribute("data-remove")){const f=b.closest("form");b.closest(".fair-cart-row").remove();updateQuote(f);return;}
  if(b.dataset.fair){receipt=null;selected=b.dataset.fair;tab=b.dataset.finished!==undefined?"Balance":"Vender";return draw();}
  if(b.dataset.tab){if(tab===b.dataset.tab||!(await canLeaveSale()))return;tab=b.dataset.tab;return draw();}
  if(b.dataset.request)return saveAction(()=>store.updateRequest(selected,b.dataset.request,b.dataset.requestAction),"Consulta sumada.");
  if(b.dataset.voidSale){
   if(!await confirmFair(host,"Anular venta","Las unidades volverán al stock y se descontará la venta del balance.","Anular venta"))return;
   return saveAction(()=>store.voidSale(selected,b.dataset.voidSale),"Venta anulada. El stock fue repuesto.");
  }
  if(b.dataset.reverse){
   if(!await confirmFair(host,"Revertir lote","Las unidades de este lote se retirarán del stock disponible.","Revertir lote"))return;
   return saveAction(()=>store.reverseBatch(selected,b.dataset.reverse),"Lote revertido.");
  }
  if(b.dataset.action==="printSigns"){const cards=[...host.querySelectorAll("[data-sign-card]")].filter(c=>[...host.querySelectorAll("[data-sign]")].some(x=>x.checked&&x.dataset.sign===c.dataset.signCard));if(!cards.length){fail(Error("Seleccioná al menos un cartelito"));return;}const w=window.open("","_blank");if(!w){fail(Error("Permití ventanas emergentes para imprimir"));return;}w.document.write('<!doctype html><html lang="es"><head><title>Pixel - Cartelitos</title><style>@page{size:A4;margin:12mm}body{display:grid;grid-template-columns:1fr 1fr;gap:8mm;font-family:system-ui}article{break-inside:avoid;print-color-adjust:exact}</style></head><body>'+cards.map(c=>c.outerHTML).join("")+'</body></html>');w.document.close();await Promise.all([...w.document.images].map(img=>img.decode().catch(()=>{})));w.focus();w.print();return;}
  if(b.dataset.action==="exportBalance"){busy=true;try{const [products,purchases,sales,batches,requests]=await Promise.all(["products","purchases","sales","batches","requests"].map(k=>store.list(selected,k)));const cell=v=>{let x=String(v??"");if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"';};const rows=[["Tipo","ID","Nombre o concepto","Cantidad","Importe ARS","Costo ARS","Estado","Monto extra ARS"],...products.map(p=>["Producto",p.id,p.name+" "+(p.variant||""),p.available,p.price,"","Disponible"]),...purchases.map(p=>["Compra/gasto",p.id,p.concept,p.qty,p.amount,"",p.kind]),...sales.map(s=>["Venta",s.id,s.items.map(i=>i.name).join(", "),s.items.reduce((a,i)=>a+i.qty,0),s.total,s.cost,s.voided?"Anulada":"Confirmada",s.extra??0]),...batches.map(b=>["Lote",b.id,b.productId,b.remaining,"",b.unitCost,b.voided?"Anulado":"Vigente"]),...requests.map(r=>["Solicitud",r.id,r.name,r.count,"","",r.status])];const url=URL.createObjectURL(new Blob(["\uFEFF"+rows.map(r=>Array.from({length:rows[0].length},(_,i)=>cell(r[i])).join(";")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const link=document.createElement("a");link.href=url;link.download="pixel-feria-"+selected+".csv";link.click();notice("Exportación preparada.");setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){fail(e);}finally{busy=false;}return;}
  if(b.dataset.action==="back"&&(await canLeaveSale())){selected=null;return draw();}
  if(b.dataset.action==="a6"){busy=true;b.disabled=true;try{if((await store.list(selected,"products")).some(p=>!p.archived&&p.name===a6Template.name))throw Error("La plantilla A6 ya está cargada");await store.saveProduct(selected,null,a6Template);await draw();notice("Plantilla agregada.");}catch(e){fail(e);}finally{busy=false;b.disabled=false;}}
 });
 function canLeaveSale(){
  return !host.querySelector("[data-cart] .fair-cart-row")||confirmFair(host,"Salir de la venta","El carrito de esta venta se vaciará.","Salir de la venta");
 }
 function renderSaleResults(form){
  const query=normalize(form.querySelector("[data-sale-search]").value);
  const matches=saleProducts.filter(p=>normalize(label(p)).includes(query));
  const start=salePage*salePageSize;
  const results=form.querySelector("[data-sale-results]");
  results.innerHTML=matches.slice(start,start+salePageSize).map(saleProductRow).join("");
  results.scrollTop=0;
  const empty=form.querySelector("[data-sale-empty]");
  empty.hidden=matches.length>0;
  empty.textContent=saleProducts.length?"No se encontraron productos.":"Todavía no hay productos cargados.";
  const pages=form.querySelector("[data-sale-pages]");
  pages.hidden=matches.length<=salePageSize;
  pages.querySelector("[data-sale-count]").textContent=(start+1)+"–"+Math.min(start+salePageSize,matches.length)+" de "+matches.length;
  pages.querySelector('[data-page="-1"]').disabled=salePage===0;
  pages.querySelector('[data-page="1"]').disabled=start+salePageSize>=matches.length;
 }
 function quoteForm(f){const d=Object.fromEntries(new FormData(f));return saleQuote(Object.keys(d).filter(k=>k.startsWith("qty:")&&Number(d[k])!==0).map(k=>({productId:k.slice(4),qty:Number(d[k])})),saleProducts,Number(d.discount||0),Number(d.extra||0));}
 function updateQuote(f){
  const data=new FormData(f);
  const method=data.get("method");
  f.querySelector("[data-mixed]").hidden=method!=="mixed";
  f.querySelector("[data-received]").hidden=!["mixed","cash"].includes(method);
  const output=f.querySelector("[data-quote]");
  const total=f.querySelector("[data-total]");
  const submit=f.querySelector('button[type="submit"]');
  const empty=!f.querySelector(".fair-cart-row");
  f.querySelector("[data-cart-empty]").hidden=!empty;
  submit.disabled=true;
  total.textContent="—";
  output.textContent="";
  if(empty)return;
  try{
   const q=quoteForm(f);
   const cash=method==="mixed"?Number(data.get("cash")):method==="cash"?q.total:0;
   const received=Number(data.get("received"));
   total.textContent=money(q.total);
   for(const item of q.items)f.elements.namedItem("qty:"+item.productId).closest(".fair-cart-row").querySelector("[data-line-total]").textContent=money(item.total);
   const amounts=[];
   if(q.items.some(i=>i.packs))amounts.push("Promoción aplicada");
   if(q.extra>0)amounts.push("Monto extra: "+money(q.extra));
   if(method==="mixed"&&cash<=q.total)amounts.push("Por transferencia: "+money(q.total-cash));
   if(received>0&&cash>0)amounts.push(received<cash?"Falta: "+money(cash-received):"Vuelto: "+money(received-cash));
   output.textContent=amounts.join(" · ");
   submit.disabled=busy||(method==="mixed"&&cash>q.total)||(cash>0&&received>0&&received<cash);
  }catch(err){output.textContent=err.message;}
 }
 host.addEventListener("change",e=>{
  if(e.target.matches('[data-form="adjust"] select[name="direction"]')){
   const area=e.target.form.querySelector("[data-adjust-cost]");
   area.hidden=e.target.value==="out";
   area.querySelector("input").disabled=area.hidden;
  }
  if(e.target.hasAttribute("data-cost-product")){
   const option=e.target.selectedOptions[0],f=e.target.form;
   f.elements.cost.value=option.dataset.cost??"";
   f.elements.price.value=option.dataset.price??"";
   f.dispatchEvent(new Event("input",{bubbles:true}));
  }
 });
 host.addEventListener("input",e=>{
  const calc=e.target.closest("[data-calculator]");
  if(calc){
   const d=new FormData(calc),out=calc.querySelector("output");
   try{
    if(!d.get("cost")||!d.get("price")){out.textContent="Ingresá costo y precio para calcular.";return;}
    const p=profitability(...["cost","price","qty","margin"].map(k=>Number(d.get(k))));
    out.textContent="Fabricación: "+money(p.manufacturing)+" · Ganancia: "+money(p.profit)+
     " · Margen: "+(p.margin===null?"—":p.margin.toLocaleString("es-AR",{maximumFractionDigits:2})+" %")+
     " · Precio unitario sugerido: "+money(p.suggested);
   }catch(err){out.textContent=err.message;}
  }
  const f=e.target.closest('form[data-form="sale"]');if(!f)return;
  if(e.target.hasAttribute("data-sale-search")){salePage=0;renderSaleResults(f);}
  updateQuote(f);
 });
 host.addEventListener("keydown",e=>{
  if(e.key==="Enter"&&e.target.hasAttribute("data-sale-search"))e.preventDefault();
 });
 host.addEventListener("submit",async e=>{
  if(!e.target.dataset.form)return;
  e.preventDefault();if(busy)return;busy=true;const f=e.target;const submit=f.querySelector("button[type=submit]");submit.disabled=true;
  const d=Object.fromEntries(new FormData(f));const num=k=>Number(d[k]);const op=crypto.randomUUID();

  try{
   if(f.dataset.form==="sale"){const q=quoteForm(f);const cash=num("cash");if(d.method==="mixed"&&(cash<0||cash>q.total))throw Error("Importe combinado inválido");const payments=d.method==="mixed"?[{method:"cash",amount:cash},{method:"transfer",amount:Math.round((q.total-cash)*100)/100}]:[{method:d.method,amount:q.total}];const due=payments.filter(p=>p.method==="cash").reduce((a,p)=>a+p.amount,0);if(due>0&&num("received")>0&&num("received")<due)throw Error("Efectivo recibido insuficiente");const signature=JSON.stringify([selected,q.items,q.discount,q.extra,payments]);if(saleOperation&&saleOperation.signature!==signature)throw Error("Hay una venta sin confirmar. Reintentá con los mismos datos.");saleOperation??={signature,id:op};const sale=await store.sell(selected,q.items,q.discount,payments,saleOperation.id,q.extra);saleOperation=null;
    const received=due>0&&num("received")>0?num("received"):null;
    receipt={fairId:selected,sale,received,change:received===null?null:received-due};
    await draw();
    host.querySelector("#fair-receipt-title")?.focus();
    return;}
   if(f.dataset.form==="request")await store.saveRequest(selected,op,d);
   if(f.dataset.form==="requestStatus")await store.updateRequest(selected,d.key,d.status);
   if(f.dataset.form==="transfer"){if(!await confirmFair(host,"Trasladar stock","Las unidades se pasarán a la feria elegida.","Trasladar"))return;await store.transferStock(selected,d.target,d.product,num("qty"),op);}
   if(f.dataset.form==="fair"){selected=await store.saveFair(null,{...d,status:"active"});tab="Vender";}
   if(f.dataset.form==="editFair"){await store.saveFair(selected,d);if(d.status==="finished")tab="Balance";}
   if(f.dataset.form==="expense")await store.expense(selected,{...d,amount:num("amount")},op);
   if(f.dataset.form==="resale")await store.buyResale(selected,d.product,{...d,qty:num("qty"),amount:num("amount")},op);
   if(f.dataset.form==="product"){const recipe=Object.keys(d).filter(k=>k.startsWith("recipe:")&&num(k)>0).map(k=>({supplyId:k.slice(7),qty:num(k)}));const previous=d.key?(await store.list(selected,"products")).find(p=>p.id===d.key):{};if(d.confirmRecipe&&!recipe.length)throw Error("Definí una receta real primero");await store.saveProduct(selected,d.key||null,{...previous,name:d.name,variant:d.variant,category:d.category,size:d.size,description:d.description,price:num("price"),planned:num("planned"),extraCost:num("extraCost"),labor:num("labor"),promoQty:num("promoQty"),promoPrice:num("promoPrice"),provisional:d.provisional==="yes"&&!d.confirmRecipe,recipe});}
   if(f.dataset.form==="adopt")await store.adoptStock(selected,d.source,d.target,num("qty"),op);
   if(f.dataset.form==="initial")await store.addStock(selected,d.key,num("qty"),num("cost"),op);
   if(f.dataset.form==="adjust"){if(d.direction==="in"&&!d.cost)throw Error("Ingresá cuánto te costó cada unidad que estás sumando");await store.adjustStock(selected,d.key,num("qty")*(d.direction==="out"?-1:1),num("cost"),d.reason,op);}
   if(f.dataset.form==="produce")await store.produce(selected,d.product,num("qty"),op);
   await draw();notice(saveMessages[f.dataset.form]);
  }catch(e){fail(e);}finally{busy=false;if(f.isConnected&&f.dataset.form==="sale")updateQuote(f);else submit.disabled=false;}
 });
 await draw();
}
