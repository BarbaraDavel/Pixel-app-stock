const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFile} = require("node:fs/promises");

const {chromium} = require("playwright");

test("demo móvil sin red: venta con promoción, vuelto, caja, sobrantes y cartelitos", async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, acceptDownloads:true});
    const errors = [], requests = [];
    page.on("pageerror", e => errors.push(e.message));
    const demo="http://localhost/ferias-demo-2.html";
    const html=await readFile("ferias-demo-2.html","utf8");
    await page.route(demo, route=>route.fulfill({contentType:"text/html",body:html}));
    page.on("request", r => {if(r.url()!==demo&&/^https?:/.test(r.url()))requests.push(r.url());});
    await page.context().setOffline(true);
    await page.goto(demo);
    await page.getByRole("button",{name:/Feria de primavera/}).click();
    await page.getByRole("heading",{name:"Registrar venta"}).waitFor();
    await page.getByRole("searchbox").fill("zorrito");
    await page.getByRole("button",{name:/Agregar Cuadernito/}).click();
    await page.getByRole("button",{name:/Agregar Cuadernito/}).click();
    await page.getByRole("searchbox").fill("bosque");
    await page.getByRole("button",{name:/Agregar Plancha/}).click();
    await page.getByRole("searchbox").press("Enter");
    assert.equal(await page.locator("[data-cart] input").count(),2);
    await page.locator("[data-total]").getByText(/10.500/).waitFor();
    await page.getByLabel("Efectivo recibido").fill("12000");
    await page.getByText(/Vuelto:.*1.500/).waitFor();
    await page.getByRole("button",{name:"Guardar venta"}).click();
    await page.getByText(/Venta guardada.*10.500/).waitFor();
    assert.equal(await page.getByRole("button",{name:"Guardar venta"}).isDisabled(),true);
    await page.getByRole("button",{name:"Balance",exact:true}).click();
    await page.getByText(/Ventas:.*10.500/).waitFor();
    await page.locator("details").filter({has:page.locator("li",{hasText:"Plancha de stickers"})}).locator("summary").click();
    await page.getByRole("button",{name:"Anular venta"}).waitFor();
    await page.getByText("Más herramientas",{exact:true}).click();
    await page.getByRole("button",{name:"Solicitudes",exact:true}).click();
    await page.getByLabel("Producto o temática").fill("Zorritos de invierno");
    await page.getByRole("button",{name:"Guardar",exact:true}).click();
    await page.getByText(/Zorritos de invierno.*1 consultas/).waitFor();
    await page.getByRole("button",{name:"Balance",exact:true}).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button",{name:/Exportar datos/}).click();
    assert.equal((await download).suggestedFilename(),"pixel-feria-demo-1.csv");
    await page.getByText("Más herramientas",{exact:true}).click();
    await page.getByRole("button",{name:"Cartelitos",exact:true}).click();
    const fox = page.getByRole("img",{name:"Pixel"}).first();
    await fox.waitFor();
    assert.ok(await fox.evaluate(img => img.complete && img.naturalWidth>0));
    await page.getByRole("button",{name:"Cambiar de feria"}).click();
    await page.getByRole("button",{name:/Feria de verano/}).click();
    await page.getByRole("heading",{name:"Feria de verano"}).waitFor();
    await page.getByRole("heading",{name:"Registrar venta"}).waitFor();
    await page.getByText(/10 disponibles/).waitFor();
    await page.getByText(/7 disponibles/).waitFor();
    await page.getByRole("button",{name:"Balance",exact:true}).click();
    await page.getByText("Todavía no hay ventas registradas.").waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth>innerWidth);
    assert.equal(overflow,false);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
  } finally {
    await browser.close();
  }
});
