import {fairStore} from "./store.js";
import {a6Template,recipeCost,productionPlan,summarize} from "./domain.mjs";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=v=>Number(v||0).toLocaleString("es-AR",{style:"currency",currency:"ARS"});
const today=()=>new Date().toLocaleDateString("en-CA");
const field=(name,label,type="text",value="",required=true)=>'<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required':'')+(type==="number"?' step="any" min="0"':'')+'></label>';
const button=(label,action)=>'<button type="button" class="btn ghost" data-action="'+action+'">'+esc(label)+'</button>';
export async function renderFerias({root,db}){
 const store=fairStore(db);let selected=null,tab="Resumen",busy=false;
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
   const [supplies,products,purchases,batches]=await Promise.all(["supplies","products","purchases","batches"].map(k=>store.list(f.id,k)));
   if(!alive())return;
   const summary=summarize({products,purchases});
   const tabs=["Resumen","Insumos","Productos","Producción","Stock","Compras"];
   let body='<h2>'+esc(f.name)+'</h2>'+button("Volver a ferias","back")+'<p>'+esc(f.start)+' — '+esc(f.end)+' · '+esc(f.status)+'</p><nav class="fair-tabs">'+tabs.map(t=>'<button type="button" class="btn '+(t===tab?"primary":"ghost")+'" data-tab="'+t+'">'+t+'</button>').join("")+'</nav>';
   const options=products.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join("");
   if(tab==="Resumen")body+=form("editFair",field("name","Nombre","text",f.name)+field("start","Inicio","date",f.start)+field("end","Fin","date",f.end)+field("location","Ubicación","text",f.location,false)+field("notes","Observaciones","text",f.notes,false)+'<label>Estado<select name="status">'+[["preparation","En preparación"],["active","Activa"],["finished","Finalizada"]].map(([v,l])=>'<option value="'+v+'" '+(f.status===v?"selected":"")+">'+l+"</option>").join("")+"</select></label>")+'<div class="grid-cards">'+[["Inversión",money(summary.investment)],["Gastos",money(summary.expenses)],["Planificadas",summary.planned],["Fabricadas",summary.produced],["Disponibles",summary.available]].map(([k,v])=>'<div class="metric"><div class="label">'+k+'</div><div class="value">'+v+'</div></div>').join("")+'</div>';
   if(tab==="Insumos")body+=supplies.map(s=>'<p>'+esc(s.name)+' · '+esc(s.available)+' '+esc(s.unit)+' · '+money(s.unitCost)+'/unidad</p>').join("")+form("supply",field("name","Material")+field("unit","Unidad")+field("packagePrice","Precio paquete","number")+field("unitsPerPackage","Unidades por paquete","number")+field("packages","Paquetes","number","1")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false));
   if(tab==="Productos")body+=products.map(p=>'<p>'+esc(p.name)+' · '+money(p.price)+' · '+(p.provisional?"Costo provisional":money(recipeCost(p,supplies)))+'</p>').join("")+button("Agregar plantilla A6","a6")+form("product",field("name","Nombre")+field("price","Precio","number")+field("planned","Objetivo","number","0")+field("extraCost","Adicionales por unidad","number","0")+'<h3>Receta</h3>'+supplies.map(s=>field("recipe:"+s.id,s.name+" ("+s.unit+")","number","0")).join(""));
   if(tab==="Producción")body+=products.map(p=>'<p>'+esc(p.name)+' · '+p.produced+'/'+p.planned+' <progress max="'+Math.max(1,p.planned)+'" value="'+p.produced+'"></progress></p>').join("")+(products.length?form("produce",'<label>Producto<select name="product">'+options+'</select></label>'+field("qty","Cantidad","number","1")):"<p>Agregá un producto primero.</p>");
   if(tab==="Stock")body+=products.map(p=>'<p>'+esc(p.name)+' · '+p.available+' disponibles</p>').join("");
   if(tab==="Compras")body+=purchases.map(p=>'<p>'+esc(p.date)+' · '+esc(p.concept)+' · '+money(p.amount)+'</p>').join("")+form("expense",field("concept","Concepto")+field("category","Categoría")+field("amount","Importe","number")+field("date","Fecha","date",today())+field("supplier","Proveedor","text","",false)+field("method","Medio de pago","text","",false)+field("notes","Observaciones","text","",false));
   if(tab==="Producción")body+="<h3>Historial de lotes</h3>"+batches.map(b=>'<p>'+esc(products.find(p=>p.id===b.productId)?.name||b.productId)+' · '+b.qty+' unidades · '+money(b.unitCost)+'/unidad '+(b.voided?"Anulado":'<button type="button" class="btn ghost" data-reverse="'+esc(b.id)+'">Revertir lote</button>')+"</p>").join("");
   shell(body);
  }catch(e){fail(e);}
 }
 host.addEventListener("click",async e=>{
  const b=e.target.closest("button");if(!b||busy)return;
  if(b.dataset.fair){selected=b.dataset.fair;tab="Resumen";return draw();}
  if(b.dataset.tab){tab=b.dataset.tab;return draw();}
  if(b.dataset.reverse){if(!confirm("¿Revertir el lote y devolver sus materiales al stock de esta feria?"))return;busy=true;b.disabled=true;try{await store.reverseBatch(selected,b.dataset.reverse);await draw();}catch(e){fail(e);}finally{busy=false;b.disabled=false;}return;}
  if(b.dataset.action==="back"){selected=null;return draw();}
  if(b.dataset.action==="a6"){busy=true;b.disabled=true;try{await store.saveProduct(selected,null,a6Template);await draw();}catch(e){fail(e);}finally{busy=false;b.disabled=false;}}
 });
 host.addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;busy=true;const f=e.target;const submit=f.querySelector("button[type=submit]");submit.disabled=true;
  const d=Object.fromEntries(new FormData(f));const num=k=>Number(d[k]);const op=crypto.randomUUID();
  try{
   if(f.dataset.form==="fair")selected=await store.saveFair(null,{...d,status:"preparation"});
   if(f.dataset.form==="editFair")await store.saveFair(selected,d);
   if(f.dataset.form==="expense")await store.expense(selected,{...d,amount:num("amount")},op);
   if(f.dataset.form==="supply")await store.purchaseSupply(selected,null,{...d,packagePrice:num("packagePrice"),unitsPerPackage:num("unitsPerPackage"),packages:num("packages")},op);
   if(f.dataset.form==="product")await store.saveProduct(selected,null,{name:d.name,price:num("price"),planned:num("planned"),extraCost:num("extraCost"),recipe:Object.keys(d).filter(k=>k.startsWith("recipe:")&&num(k)>0).map(k=>({supplyId:k.slice(7),qty:num(k)}))});
   if(f.dataset.form==="produce")await store.produce(selected,d.product,num("qty"),op);
   await draw();
  }catch(e){fail(e);}finally{busy=false;submit.disabled=false;}
 });
 await draw();
}
