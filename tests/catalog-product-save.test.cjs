const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync(require("node:path").join(__dirname,"../docs/app/js/app.js"),"utf8");
const form=source.slice(source.indexOf("function openProductForm("),source.indexOf("\nfunction renderSupplies("));
const orderTotal=source.match(/function orderTotal\(p\)\{[^\n]+\}/)[0];
function setup({recipe,existing=true,fail=false}={}){
  const product={id:"p1",nombre:"Agenda A5",precio:19000,costo:5000,metadata:"keep"};
  const order={id:"o1",items:[{productoId:"p1",precioUnitario:17000,subtotal:17000}],total:17000};
  const state={view:"productos",productos:existing?[product]:[],recetas:recipe?{p1:structuredClone(recipe)}:{},insumos:[{id:"paper",nombre:"Papel",costoUnitario:100}],pedidos:[order]};
  const nodes=new Map(), writes=[], notices=[];
  let closed=false, rendered=false;
  function node(id,root){if(root)id=root.key+":"+id;if(!nodes.has(id))nodes.set(id,{value:"",validity:{badInput:false},disabled:false,hidden:true,textContent:"",innerHTML:""});return nodes.get(id);}
  const ctx={state,db:{},$:node,$$:(selector,host)=>[...host.innerHTML.matchAll(/data-i="(\d+)"/g)].map(m=>({key:selector+m[1],dataset:{i:m[1]}})),esc:String,money:String,getSupplyUnitCost:i=>i?.costoUnitario||0,productosList:node("list"),
    setDrawer(a,b,body,footer){assert.match(footer,/id="productFormError"[^>]*role="alert"/);assert.doesNotMatch(body,/id="productFormError"/);for(const id of ["pName","pPrice","pCost"]){node("#"+id).value=body.match(new RegExp('id="'+id+'"[^>]*value="([^"]*)"'))[1];}},
    closeDrawer(){closed=true;},renderProducts(){rendered=true;},toast(...args){notices.push(args);},
    collection:(_,name)=>({name}),doc:(a,b,c)=>c?{path:b+"/"+c,id:c}:{path:a.name+"/new",id:"new"},
    serverTimestamp:()=>"timestamp",
    async updateDoc(ref,data){if(fail)throw Error("offline");writes.push({op:"update",path:ref.path,data:structuredClone(data)});},
    writeBatch(){const pending=[];return {update(ref,data){pending.push({op:"update",path:ref.path,data:structuredClone(data)});},set(ref,data,options){pending.push({op:"set",path:ref.path,data:structuredClone(data),options});},async commit(){if(fail)throw Error("offline");writes.push(...pending);}};},
    console:{error(){}}
  };
  vm.createContext(ctx);vm.runInContext(form+"\n"+orderTotal,ctx);
  ctx.openProductForm(existing?product:null);
  return {state,product,order,ctx,node,writes,notices,closed:()=>closed,rendered:()=>rendered,save:()=>node("#productSave").onclick(),price:x=>node("#pPrice").value=String(x)};
}
const invalidRecipe={id:"p1",items:[{insumoId:"",cantidad:0}],gastos:[],custom:"preservar"};
test("precio con receta histórica inválida: solo productos, receta y pedido intactos",async()=>{
  const t=setup({recipe:invalidRecipe});const oldOrder=structuredClone(t.order);
  t.price(22000);await t.save();
  assert.deepEqual(t.writes,[{op:"update",path:"productos/p1",data:{precio:22000,updatedAt:"timestamp"}}]);
  assert.deepEqual(t.state.recetas.p1,invalidRecipe);assert.deepEqual(t.order,oldOrder);
  assert.equal(t.ctx.orderTotal(t.order),17000);assert.equal(t.product.precio,22000);assert.ok(t.closed()&&t.rendered());
});
test("producto sin receta: cambio de precio no crea receta",async()=>{
  const t=setup();t.price(0);await t.save();assert.equal(t.writes.length,1);assert.equal(t.writes[0].data.precio,0);assert.deepEqual(t.state.recetas,{});
});
test("precio con receta válida y metadatos: no modifica receta ni costo",async()=>{
  const recipe={items:[{insumoId:"paper",cantidad:0.5}],gastos:[{nombre:"cinta",importe:10}],custom:42};const t=setup({recipe});t.price(21000);await t.save();assert.equal(t.writes.length,1);assert.equal(t.writes[0].data.costo,undefined);assert.deepEqual(t.state.recetas.p1,recipe);
});
test("material recién agregado sin insumo: error visible y cero escrituras",async()=>{
  const t=setup();t.node("#addRecipeItem").onclick();t.price(22000);await t.save();assert.equal(t.writes.length,0);assert.match(t.node("#productFormError").textContent,/Revisá los materiales/);assert.equal(t.node("#productFormError").hidden,false);assert.equal(t.closed(),false);
});
test("editar otros gastos no reemplaza materiales históricos",async()=>{
  const t=setup({recipe:invalidRecipe});t.node("#addExtraCost").onclick();await t.save();assert.equal(t.writes.length,2);assert.equal(t.writes[1].path,"recetas/p1");assert.equal(t.writes[1].data.items,undefined);assert.equal(t.writes[1].options.merge,true);assert.deepEqual(t.state.recetas.p1.items,invalidRecipe.items);assert.equal(t.state.recetas.p1.custom,"preservar");
});
test("producto nuevo: producto y receta en un batch",async()=>{
  const t=setup({existing:false});t.node("#pName").value="Nuevo";t.price(1000);await t.save();assert.deepEqual(t.writes.map(w=>w.path),["productos/new","recetas/new"]);assert.equal(t.state.productos[0].precio,1000);assert.ok(t.closed());
});
test("error de escritura: mensaje visible, botón recuperado y estado intacto",async()=>{
  const t=setup({recipe:invalidRecipe,fail:true});t.price(22000);await t.save();assert.equal(t.product.precio,19000);assert.equal(t.writes.length,0);assert.match(t.node("#productFormError").textContent,/No se pudo guardar/);assert.equal(t.node("#productFormError").hidden,false);assert.equal(t.node("#productSave").disabled,false);assert.equal(t.closed(),false);assert.equal(t.notices.at(-1)[1],"error");
});
test("precio negativo: no escribe",async()=>{
  const t=setup({recipe:invalidRecipe});t.price(-10);await t.save();assert.equal(t.writes.length,0);assert.match(t.node("#productFormError").textContent,/Revisá el precio/);
});
test("error atómico al editar receta: ningún cambio local ni remoto",async()=>{
  const t=setup({recipe:invalidRecipe,fail:true});t.node("#addExtraCost").onclick();t.price(22000);await t.save();assert.equal(t.writes.length,0);assert.equal(t.product.precio,19000);assert.deepEqual(t.state.recetas.p1,invalidRecipe);assert.equal(t.closed(),false);
});

test("material válido modificado: conserva metadatos y actualiza solo los materiales",async()=>{
  const recipe={items:[{insumoId:"paper",cantidad:1,extra:"keep"}],gastos:[{nombre:"cinta",importe:10}],custom:42};const t=setup({recipe});
  t.node(".recipe-qty",{key:".recipe-row0"}).oninput({target:{value:"0.5"}});
  await t.save();assert.equal(t.writes.length,2);assert.equal(t.writes[1].data.items[0].cantidad,0.5);assert.equal(t.writes[1].data.items[0].extra,"keep");assert.equal(t.writes[1].data.gastos,undefined);assert.equal(t.state.recetas.p1.custom,42);assert.deepEqual(t.state.recetas.p1.gastos,recipe.gastos);
});
