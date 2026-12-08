import {fairStore} from "./store.js";
import {a6Template,recipeCost,productionPlan,summarize,materialForecast,saleQuote} from "./domain.mjs";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=v=>Number(v||0).toLocaleString("es-AR",{style:"currency",currency:"ARS"});
const today=()=>new Date().toLocaleDateString("en-CA");
const field=(name,label,type="text",value="",required=true)=>'<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+(type==="number"?' step="any" min="0"':'')+'></label>';
const button=(label,action)=>'<button type="button" class="btn ghost" data-action="'+action+'">'+esc(label)+'</button>';
export async function renderFerias({root,db}){
 const store=fairStore(db);let selected=null,tab="Resumen",busy=false;let saleProducts=[],saleOperation=null;
 const host=document.createElement("section");host.className="section pixel-ferias";root.replaceChildren(host);
 const alive=()=>host.isConnected;
 const fail=e=>{if(alive())host.querySelector("[role=alert]").textContent=e.message||"No se pudo completar la operación";};
 const form=(action,body)=>'<form data-form="'+action+'">'+body+'<button class="btn primary" type="submit">Guardar</button></form>';
 const shell=body=>{if(alive())host.innerHTML='<div class="section-body"><p role="alert" aria-live="polite"></p>'+body+'</div>';};
 async function draw(){
  if(!alive())return;
  shell("<p>Cargando ferias…</p>");
  try{
   const fairs=await store.listFairs();if(!alive())return;
   const f=fairs.find(x=>x.id===selected);
   if(!f){selected=null;shell('<h2>Ferias</h2><p>Inventario y caja independientes de Pixel.</p>'+fairs.map(x=>'<p><button class="btn ghost" data-fair="'+esc(x.id)+'">'+esc(x.name)+' · '+esc(x.start)+'</button></p>').join("")+form("fair",field("name","Nombre")+field("start","Inicio","date")+field("end","Fin","date")+field("location","Ubicación","text","",false)+field("notes","Observaciones","text","",false)));return;}
   const [supplies,products,purchases,batches,sales]=await Promise.all(["supplies","products","purchases","batches","sales"].map(k=>store.list(f.id,k)));
   if(!alive())return;
   const summary=summarize({products,purchases,sales});
   const tabs=["Resumen","Insumos","Productos","Producción","Stock","Compras","Planificación","Venta rápida","Caja"];
   let body='<h2>'+esc(f.name)+'</h2>'+button("Volver a ferias","back")+'<p>'+esc(f.start)+' — '+esc(f.end)+' · '+esc(f.status)+'</p><nav class="fair-tabs">'+tabs.map(t=>'<button type="button" class="btn '+(t===tab?"primary":"ghost")+'" data-tab="'+t+'">'+t+'</button>').join("")+'</nav>';
   const options=products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join("");
   if(tab==="Resumen")body+=form("editFair",field("name","Nombre","text",f.name)+field("start","Inicio","date",f.start)+field("end","Fin","date",f.end)+field("location","Ubicación","text",f.location,false)+field("notes","Observaciones","text",f.notes,false)+'<label>Estado<select name="status">'+[["preparation","En preparación"],["active","Activa"],["finished","Finalizada"]].map(([v,l])=>'<option value="'+v+'" '+(f.status===v?"selected":"")+">'+l+"</option>").join("")+"</select></label>")+'<div class="grid-cards">'+[["Inversión",money(summary.investment)],["Gastos",money(summary.expenses)],["Planificadas",summary.planned],["Fabricadas",summary.produced],["Disponibles",summary.available]].map(([k,v])=>'<div class="metric"><div class="label">'+k+'</div><div class="value">'+v+'</div></div>').join("")+'</div>';
   const hidden=(name,value)=>'<input type="hidden" name="'+name+'" value="'+esc(value)+'">';
   const supplyFields=s=>field("name","Material","text",s.name)+field("packagePrice","Precio paquete","number",s.packagePrice)+field("unitsPerPackage","Unidades por paquete","number",s.unitsPerPackage)+field("supplier","Proveedor","text",s.supplier,false)+field("notes","Notas","text",s.notes,false);
   if(tab==="Insumos")body+=supplies.map(s=>'<details><summary>'+esc(s.name)+' · '+esc(s.available)+' '+esc(s.unit)+' · '+money(s.unitCost)+'/unidad</summary>'+form("editSupply",hidden("key",s.id)+supplyFields(s))+form("supply",hidden("key",s.id)+hidden("unit",s.unit)+supplyFields(s)+field("packages","Paquetes nuevos","number","1")+field("date","Fecha","date",today()))+'</details>').join("")+form("supply",supplyFields({})+field("unit","Unidad")+field("packages","Paquetes","number","1")+field("date","Fecha","date",today()));
   const productFields=p=>field("name","Nombre","text",p.name)+field("variant","Variante o diseño","text",p.variant,false)+field("category","Categoría","text",p.category,false)+field("size","Tamaño","text",p.size,false)+field("description","Descripción","text",p.description,false)+field("price","Precio","number",p.price)+field("planned","Objetivo","number",p.planned??0)+field("extraCost","Adicionales por unidad","number",p.extraCost??0)+field("labor","Mano de obra","number",p.labor??0)+field("promoQty","Cantidad promoción (0 sin promo)","number",p.promoQty??0)+field("promoPrice","Precio promoción","number",p.promoPrice??0)+'<h3>Receta</h3>'+supplies.map(s=>field("recipe:"+s.id,s.name+" ("+s.unit+")","number",(p.recipe||[]).filter(r=>r.supplyId===s.id).reduce((a,r)=>a+r.qty,0))).join("");
   if(tab==="Productos")body+=products.map(p=>'<details><summary>'+esc(p.name)+' '+esc(p.variant)+' · '+money(p.price)+' · '+(p.provisional?"Costo provisional "+money(p.estimatedCost):p.recipe?.length?money(recipeCost(p,supplies)):"Reventa / sin receta")+'</summary>'+form("product",hidden("key",p.id)+productFields(p)+(p.provisional?'<label><input type="checkbox" name="confirmRecipe" value="yes"> Confirmo receta y costos reales</label>':'')+hidden("provisional",p.provisional?"yes":"no"))+'</details>').join("")+button("Agregar plantilla A6","a6")+form("product",productFields({}));
   if(tab==="Compras"){const resale=products.filter(p=>!p.provisional&&!p.recipe?.length);if(resale.length)body+=form("resale",'<label>Producto de reventa<select name="product">'+resale.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+' '+esc(p.variant)+'</option>').join("")+'</select></label>'+field("qty","Unidades","number")+field("amount","Importe total","number")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false)+field("method","Medio de pago","text","",false));}
   if(tab==="Producción")body+=products.map(p=>'<p>'+esc(p.name)+' · '+p.produced+'/'+p.planned+' <progress max="'+Math.max(1,p.planned)+'" value="'+p.produced+'"></progress></p>').join("")+(products.length?form("produce",'<label>Producto<select name="product">'+options+'</select></label>'+field("qty","Cantidad","number","1")):"<p>Agregá un producto primero.</p>");
   if(tab==="Stock")body+=products.map(p=>'<p>'+esc(p.name)+' · '+p.available+' disponibles</p>').join("");
   if(tab==="Compras")body+=purchases.map(p=>'<p>'+esc(p.date)+' · '+esc(p.concept)+' · '+money(p.amount)+'</p>').join("")+form("expense",field("concept","Concepto")+field("category","Categoría")+field("amount","Importe","number")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false)+field("method","Medio de pago","text","",false)+field("notes","Observaciones","text","",false));
   if(tab==="Producción")body+="<h3>Historial de lotes</h3>"+batches.map(b=>'<p>'+esc(products.find(p=>p.id===b.productId)?.name||b.productId)+' · '+b.qty+' unidades · '+money(b.unitCost)+'/unidad '+(b.voided?"Anulado":b.kind==="resale"?"Compra de reventa":'<button type="button" class="btn ghost" data-reverse="'+esc(b.id)+'">Revertir lote</button>')+"</p>").join("");
   if(tab==="Planificación"){const forecast=materialForecast(products,supplies);body+="<h3>Materiales para completar objetivos</h3>"+forecast.materials.map(m=>'<p><strong>'+esc(m.name)+'</strong> · Necesario: '+m.required+' '+esc(m.unit)+' · Disponible: '+m.available+' · Faltante: '+m.missing+' · Costo estimado: '+money(m.estimatedCost)+'</p>').join("")+'<p>Total estimado faltante: '+money(forecast.materials.reduce((a,m)=>a+m.estimatedCost,0))+'</p>'+forecast.pending.map(p=>'<p>'+esc(p.name)+' · '+p.qty+' pendientes de receta confirmada o compra</p>').join("");}
   if(tab==="Venta rápida"){
    saleProducts=products;
    body+='<h3>Nueva venta</h3><p>Solo se confirma al guardar en el servidor.</p>'+form("sale",'<label>Buscar producto<input data-sale-search placeholder="Nombre o variante"></label>'+products.filter(p=>p.available>0).map(p=>'<div data-sale-item="'+esc((p.name+" "+(p.variant||"")).toLowerCase())+'">'+field("qty:"+p.id,p.name+" "+(p.variant||"")+" · "+money(p.price)+" · Stock "+p.available,"number","0")+'</div>').join("")+field("discount","Descuento adicional","number","0")+'<label>Medio de pago<select name="method"><option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="other">Otro</option><option value="mixed">Combinado</option></select></label>'+field("cash","Parte en efectivo (pago combinado)","number","0")+field("received","Efectivo recibido (opcional)","number","0")+'<p data-quote aria-live="polite">Seleccioná productos.</p>');
    body+="<h3>Historial</h3>"+sales.map(s=>'<p>'+money(s.total)+' · '+esc(s.items.map(i=>i.name+" × "+i.qty).join(", "))+' · '+(s.voided?"Anulada":'<button type="button" class="btn ghost" data-void-sale="'+esc(s.id)+'">Anular venta</button>')+'</p>').join("");
   }
   if(tab==="Caja"){const valid=sales.filter(s=>!s.voided);const total=valid.reduce((a,s)=>a+s.total,0);const cost=valid.reduce((a,s)=>a+s.cost,0);body+="<h3>Caja de la feria</h3>"+[["Ventas",total],["Costo histórico vendido",cost],["Margen bruto",total-cost],["Compras",summary.investment],["Gastos",summary.expenses],["Flujo neto",total-summary.investment-summary.expenses],["Pendiente de recuperar",summary.unrecovered],...["cash","transfer","other"].map((m,i)=>[["Efectivo","Transferencia","Otros"][i],valid.flatMap(s=>s.payments).filter(p=>p.method===m).reduce((a,p)=>a+p.amount,0)])].map(([k,v])=>'<p>'+k+': <strong>'+money(v)+'</strong></p>').join("");}
   shell(body);
  }catch(e){fail(e);}
 }
 host.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b||busy)return;
  if(b.dataset.fair){selected=b.dataset.fair;tab="Resumen";return draw();}
  if(b.dataset.tab){tab=b.dataset.tab;return draw();}
  if(b.dataset.voidSale){if(!confirm("¿Anular venta y devolver stock?"))return;busy=true;try{await store.voidSale(selected,b.dataset.voidSale);await draw();}catch(e){fail(e);}finally{busy=false;}return;}
  if(b.dataset.reverse){if(!confirm("¿Revertir el lote y devolver sus materiales al stock de esta feria?"))return;busy=true;b.disabled=true;try{await store.reverseBatch(selected,b.dataset.reverse);await draw();}catch(e){fail(e);}finally{busy=false;b.disabled=false;}return;}
  if(b.dataset.action==="back"){selected=null;return draw();}
  if(b.dataset.action==="a6"){busy=true;b.disabled=true;try{await store.saveProduct(selected,null,a6Template);await draw();}catch(e){fail(e);}finally{busy=false;b.disabled=false;}}
 });
 function quoteForm(f){const d=Object.fromEntries(new FormData(f));return saleQuote(Object.keys(d).filter(k=>k.startsWith("qty:")&&Number(d[k])!==0).map(k=>({productId:k.slice(4),qty:Number(d[k])})),saleProducts,Number(d.discount||0));}
 host.addEventListener("input",e=>{const f=e.target.closest('form[data-form="sale"]');if(!f)return;if(e.target.hasAttribute("data-sale-search")){const q=e.target.value.toLowerCase();f.querySelectorAll("[data-sale-item]").forEach(x=>x.hidden=!x.dataset.saleItem.includes(q));}try{const q=quoteForm(f);const d=new FormData(f);const received=Number(d.get("received"));const cash=d.get("method")==="mixed"?Number(d.get("cash")):d.get("method")==="cash"?q.total:0;f.querySelector("[data-quote]").textContent="Total: "+money(q.total)+(received>0?" · Vuelto: "+money(Math.max(0,received-cash)):"");}catch(err){f.querySelector("[data-quote]").textContent=err.message;}});
 host.addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;const f=e.target;const submit=f.querySelector("button[type=submit]");submit.disabled=true;
  const d=Object.fromEntries(new FormData(f));const num=k=>Number(d[k]);const op=crypto.randomUUID();
  try{
   if(f.dataset.form==="sale"){const q=quoteForm(f);const cash=num("cash");if(d.method==="mixed"&&(cash<0||cash>q.total))throw Error("Importe combinado inválido");const payments=d.method==="mixed"?[{method:"cash",amount:cash},{method:"transfer",amount:Math.round((q.total-cash)*100)/100}]:[{method:d.method,amount:q.total}];const due=payments.filter(p=>p.method==="cash").reduce((a,p)=>a+p.amount,0);if(num("received")>0&&num("received")<due)throw Error("Efectivo recibido insuficiente");const signature=JSON.stringify([selected,q.items,q.discount,payments]);if(saleOperation&&saleOperation.signature!==signature)throw Error("Hay una venta sin confirmar. Reintentá con los mismos datos.");saleOperation??={signature,id:op};await store.sell(selected,q.items,q.discount,payments,saleOperation.id);saleOperation=null;}
   if(f.dataset.form==="fair")selected=await store.saveFair(null,{...d,status:"preparation"});
   if(f.dataset.form==="editFair")await store.saveFair(selected,d);
   if(f.dataset.form==="expense")await store.expense(selected,{...d,amount:num("amount")},op);
   if(f.dataset.form==="supply")await store.purchaseSupply(selected,d.key||null,{...d,packagePrice:num("packagePrice"),unitsPerPackage:num("unitsPerPackage"),packages:num("packages")},op);
   if(f.dataset.form==="editSupply")await store.editSupply(selected,d.key,{...d,packagePrice:num("packagePrice"),unitsPerPackage:num("unitsPerPackage")});
   if(f.dataset.form==="resale")await store.buyResale(selected,d.product,{...d,qty:num("qty"),amount:num("amount")},op);
   if(f.dataset.form==="product"){const recipe=Object.keys(d).filter(k=>k.startsWith("recipe:")&&num(k)>0).map(k=>({supplyId:k.slice(7),qty:num(k)}));const previous=d.key?(await store.list(selected,"products")).find(p=>p.id===d.key):{};if(d.confirmRecipe&&!recipe.length)throw Error("Definí una receta real primero");await store.saveProduct(selected,d.key||null,{...previous,name:d.name,variant:d.variant,category:d.category,size:d.size,description:d.description,price:num("price"),planned:num("planned"),extraCost:num("extraCost"),labor:num("labor"),promoQty:num("promoQty"),promoPrice:num("promoPrice"),provisional:d.provisional==="yes"&&!d.confirmRecipe,recipe});}
   if(f.dataset.form==="produce")await store.produce(selected,d.product,num("qty"),op);
   await draw();
  }catch(e){fail(e);}finally{busy=false;submit.disabled=false;}
 });
 await draw();
}
