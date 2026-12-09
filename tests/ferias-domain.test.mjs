import test from "node:test";
import assert from "node:assert/strict";
import {a6Template,recipeCost,productionPlan,summarize,saleQuote,materialForecast} from "../docs/app/js/ferias/domain.mjs";
test("plantilla provisional sin stock inventado",()=>{assert.equal(a6Template.estimatedMaterials.reduce((a,x)=>a+Math.round(x.cost*100),0),58880);assert.equal(a6Template.available,0);assert.equal(a6Template.provisional,true);assert.equal(a6Template.promoPrice,8500)});
test("receta fraccionaria y faltantes acumulados",()=>{const p={recipe:[{supplyId:"a",qty:.5},{supplyId:"a",qty:.25}],extraCost:10};const s=[{id:"a",unitCost:100,available:1}];assert.equal(recipeCost(p,s),85);assert.deepEqual(productionPlan(p,s,2),[{id:"a",required:1.5,available:1,missing:.5}]);assert.throws(()=>productionPlan(p,s,1.5));});
test("inversión y gastos sin duplicación",()=>{assert.deepEqual(summarize({purchases:[{kind:"supply",amount:100},{kind:"general",amount:20}],sales:[{total:50},{total:100,voided:true}]}),{investment:100,expenses:20,revenue:50,unrecovered:70,planned:0,produced:0,available:0});});

test("promoción A6 y unidades restantes",()=>{const p={...a6Template,id:"a",available:5};assert.equal(saleQuote([{productId:"a",qty:3}],[p]).total,13500);assert.equal(saleQuote([{productId:"a",qty:2}],[p],500).total,8000);});
test("venta rechaza stock insuficiente y cantidades inválidas",()=>{const p={...a6Template,id:"a",available:2};for(const qty of [3,-1,1.5,NaN])assert.throws(()=>saleQuote([{productId:"a",qty}],[p]));assert.throws(()=>saleQuote([{productId:"a",qty:1}],[{...p,available:NaN}]));});
test("planificación acumula materiales compartidos",()=>{const p={name:"A",planned:3,produced:1,recipe:[{supplyId:"s",qty:0.5}]};const f=materialForecast([p,p],[{id:"s",name:"Papel",unit:"hoja",available:1,unitCost:100}]);assert.equal(f.materials[0].missing,1);assert.equal(f.materials[0].estimatedCost,100);});

test("la calculadora distingue ganancia por lote, margen y precio sugerido", async () => {
 const {profitability}=await import("../docs/app/js/ferias/domain.mjs");
 assert.deepEqual(profitability(300,500,4,40),{manufacturing:1200,profit:800,margin:40,suggested:500});
 assert.equal(profitability(300,0,1,0).margin,null);
 assert.throws(()=>profitability(300,500,4,100),/margen/);
});

test("el monto extra se cobra por separado de productos y descuentos",()=>{
 const product={...a6Template,id:"a",available:5};
 const quote=saleQuote([{productId:"a",qty:2}],[product],500,125.25);
 assert.equal(quote.subtotal,8500);
 assert.equal(quote.extra,125.25);
 assert.equal(quote.total,8125.25);
 assert.throws(()=>saleQuote([{productId:"a",qty:2}],[product],0,-1),/Monto extra/);
});
