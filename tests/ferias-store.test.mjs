import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
const source = await readFile(new URL("../docs/app/js/ferias/store.js",import.meta.url),"utf8");
const adapterUrl = new URL("./ferias-demo-adapter.mjs",import.meta.url).href;
const domainUrl = new URL("../docs/app/js/ferias/domain.mjs",import.meta.url).href;
const module = source.replace(/"https:[^"]+"/,JSON.stringify(adapterUrl)).replace('"./domain.mjs"',JSON.stringify(domainUrl));
const {fairStore} = await import("data:text/javascript;base64,"+Buffer.from(module).toString("base64"));

test("stock compartido, trazabilidad, adopción histórica y colecciones generales intactas", async () => {
  const general = {
    "insumos/papel":{nombre:"Papel",unidad:"hoja",cantidadPaquete:100,costoPaquete:1000,stock:82},
    "clientes/cliente":{nombre:"Cliente de prueba"},
    "pedidos/pedido":{total:1000},
    "pagos/pago":{importe:500},
    "productos/producto":{nombre:"Cuaderno"},
    "recetas/receta":{ingredientes:[]}
  };
  let state=JSON.stringify({...general,
    "ferias/a":{status:"active"},
    "ferias/b":{status:"active"},
    "ferias/a/products/legacy":{name:"Cuaderno",variant:"Zorrito",available:2,produced:2,planned:2},
    "ferias/a/batches/old":{productId:"legacy",qty:2,remaining:2,unitCost:900}
  });
  globalThis.localStorage={getItem:()=>state,setItem:(key,value)=>{state=value;}};
  const store=fairStore({});
  const product={name:"Cuaderno",variant:"Zorrito",price:5000,planned:5,promoQty:2,promoPrice:8500,
    recipe:[{supplyId:"papel",qty:10}],labor:200};
  const id=await store.saveProduct("a",null,product);
  await assert.rejects(store.saveProduct("b",null,{...product,name:"  Cuadérno ",variant:"zorrito"}),/Ya existe/);
  await store.produce("a",id,5,"production");
  await store.produce("a",id,5,"production");
  assert.equal((await store.list("b","products")).find(p=>p.id===id).available,5);
  assert.equal((await store.list("b","products")).find(p=>p.id===id).planned,0);
  await store.adoptStock("a","legacy",id,2,"adopt");
  assert.equal((await store.list("a","products")).find(p=>p.id==="legacy").available,0);
  await store.adjustStock("b",id,-1,0,"Dañado","adjustment");
  await store.addStock("a",id,1,550,"initial");
  const next=JSON.parse(state);
  next["insumos/papel"].costoPaquete=2000;
  state=JSON.stringify(next);
  const lines=[{productId:id,qty:2}];
  const payments=[{method:"transfer",amount:8500}];
  const sale=await store.sell("b",lines,0,payments,"sale");
  assert.equal(sale.cost,600);
  assert.equal((await store.sell("b",lines,0,payments,"sale")).cost,600);
  assert.equal((await store.list("a","sales")).length,0);
  await assert.rejects(store.reverseBatch("b","global-production"),/otra feria/);
  await store.voidSale("b","sale");
  await store.voidSale("b","sale");
  assert.equal((await store.list("a","products")).find(p=>p.id===id).available,7);
  await assert.rejects(store.productStatus("b",id,"archive"),/Retirá/);
  await store.adjustStock("b",id,-7,0,"Inventario de prueba","correction");
  await store.productStatus("b",id,"archive");
  assert.equal((await store.list("a","products")).find(p=>p.id===id).archived,true);
  await store.productStatus("a",id,"restore");
  await store.productStatus("b",id,"delete");
  assert.equal((await store.list("a","products")).some(p=>p.id===id),false);
  assert.equal((await store.list("b","sales"))[0].cost,600);
  const end=JSON.parse(state);
  assert.deepEqual(Object.fromEntries(Object.keys(general).map(k=>[k,end[k]])),{
    ...general,"insumos/papel":{...general["insumos/papel"],costoPaquete:2000}
  });
});
