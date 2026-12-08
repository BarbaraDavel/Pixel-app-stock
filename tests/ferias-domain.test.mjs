import test from "node:test";
import assert from "node:assert/strict";
import {a6Template,recipeCost,productionPlan,summarize} from "../docs/app/js/ferias/domain.mjs";
test("plantilla provisional sin stock inventado",()=>{assert.equal(a6Template.estimatedMaterials.reduce((a,x)=>a+Math.round(x.cost*100),0),58880);assert.equal(a6Template.available,0);assert.equal(a6Template.provisional,true);assert.equal(a6Template.promoPrice,8500)});
test("receta fraccionaria y faltantes acumulados",()=>{const p={recipe:[{supplyId:"a",qty:.5},{supplyId:"a",qty:.25}],extraCost:10};const s=[{id:"a",unitCost:100,available:1}];assert.equal(recipeCost(p,s),85);assert.deepEqual(productionPlan(p,s,2),[{id:"a",required:1.5,available:1,missing:.5}]);assert.throws(()=>productionPlan(p,s,1.5));});
test("inversión y gastos sin duplicación",()=>{assert.deepEqual(summarize({purchases:[{kind:"supply",amount:100},{kind:"general",amount:20}],sales:[{total:50},{total:100,voided:true}]}),{investment:100,expenses:20,revenue:50,unrecovered:70,planned:0,produced:0,available:0});});
