import {readFile, writeFile} from "node:fs/promises";

const read = path => readFile(new URL("../"+path, import.meta.url), "utf8");
const [adapter, domain, store, view, css, fox] = await Promise.all([
  read("tests/ferias-demo-adapter.mjs"),
  read("docs/app/js/ferias/domain.mjs"),
  read("docs/app/js/ferias/store.js"),
  read("docs/app/js/ferias/view.js"),
  read("docs/app/assets/ferias.css"),
  readFile(new URL("../docs/app/assets/pixel-zorrito.png", import.meta.url))
]);
const inline = source => source.replace(/^import .+\n/gm, "").replace(/^export /gm, "");
const markup = `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'">
<title>Pixel · Ferias demo 2</title><style>
body{margin:0;background:#100d17;color:#fff8fc;font:16px system-ui,sans-serif}
.demo-header,main{width:min(74rem,calc(100% - 2rem));margin:auto}
.demo-header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.6rem;padding-block:1rem}
.demo-header h1{font-size:1rem;margin:0}.demo-header p{font-size:.83rem;color:#c8b8cf;margin:.25rem 0}
.demo-header button{font:inherit;font-size:.85rem;color:#fff8fc;background:#22192d;border:1px solid #493855;border-radius:.6rem;padding:.5rem .8rem;cursor:pointer}
main{padding-bottom:1.5rem}
${css}</style></head>
<body><header class="demo-header"><div><h1>Pixel · Ferias</h1>
<p>Demo con datos ficticios</p></div>
<button id="reset">Restablecer demo</button></header><main id="root"></main>
<script type="module">
${inline(adapter)}
${inline(domain)}
${inline(store)}
${inline(view).replace(/^const fox=.*$/m, 'const fox="data:image/png;base64,'+fox.toString("base64")+'";').replace(/^ const style=.*$/m,"").replace("root.replaceChildren(style,host)","root.replaceChildren(host)")}
const seed = {
  "ferias/demo-1": {name:"Feria de primavera",start:"2026-09-20",end:"2026-09-20",status:"active"},
  "ferias/demo-2": {name:"Feria de verano",start:"2026-12-21",end:"2026-12-21",status:"preparation"},
  "insumos/demo-papel": {nombre:"Papel obra A4",unidad:"hoja",cantidadPaquete:500,costoPaquete:8000},
  "insumos/demo-carton": {nombre:"Cartón gris",unidad:"plancha",cantidadPaquete:10,costoPaquete:5500}
};
if(localStorage.getItem(KEY)===null){
  localStorage.setItem(KEY,JSON.stringify(seed));
  const demo=fairStore({});
  const id=await demo.saveProduct("demo-1",null,{name:"Cuadernito A6",variant:"Zorrito",price:5000,planned:12,
    recipe:[{supplyId:"demo-papel",qty:13},{supplyId:"demo-carton",qty:.5}],labor:350,promoQty:2,promoPrice:8500});
  await demo.produce("demo-1",id,12,crypto.randomUUID());
  const stickers=await demo.saveProduct("demo-1",null,{name:"Plancha de stickers",variant:"Bosque",price:2000,planned:0});
  await demo.addStock("demo-1",stickers,8,400,crypto.randomUUID());
}
document.querySelector("#reset").onclick=async()=>{
  if(await confirmFair(document.querySelector(".pixel-ferias"),"Restablecer demo","Se borrarán los cambios de prueba guardados en este navegador.","Restablecer")){localStorage.removeItem(KEY);location.reload();}
};
await renderFerias({root:document.querySelector("#root"),db:{}});
</script></body></html>
`;
await writeFile(process.argv[2]??new URL("../ferias-demo-2.html",import.meta.url),markup);
