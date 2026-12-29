// Genera docs/borders.json: fronteras interiores del Reino Unido (Natural Earth 1:10m, admin-1) para el visor.
//   naciones  = límites entre Inglaterra, Escocia, Gales e Irlanda del Norte
//   regiones  = límites entre las regiones de Inglaterra (North West, South East, …)
//   condadosTrad = límites entre condados tradicionales (ver arriba; ~100 unidades)
//   condados  = límites entre condados, autoridades unitarias y distritos (232 unidades en todo el Reino Unido)
// Cada capa es una lista de líneas [[lon, lat], …] a 2 decimales (~1 km), simplificadas.
// Uso: npm install && node scripts/build-borders.mjs   (descarga ~40 MB de GitHub la primera vez)
import fs from "node:fs";
import { topology } from "topojson-server";
import { presimplify, simplify, quantile } from "topojson-simplify";
import { mesh } from "topojson-client";

const URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson";
const CACHE = "scripts/.cache-ne_10m_admin_1.geojson";
if (!fs.existsSync(CACHE)) {
  console.log("Descargando Natural Earth admin-1…");
  fs.writeFileSync(CACHE, Buffer.from(await (await fetch(URL)).arrayBuffer()));
}
const all = JSON.parse(fs.readFileSync(CACHE, "utf8"));
const features = all.features.filter(f => f.properties.adm0_a3 === "GBR").map(f => ({
  type: "Feature", geometry: f.geometry,
  properties: { name: f.properties.name, nation: f.properties.geonunit, region: f.properties.region, type: f.properties.type_en, woe: f.properties.woe_name },
}));
// Condado «tradicional» de cada unidad: los distritos metropolitanos y los barrios de Londres se agrupan en su condado
// (Greater Manchester, Tyne and Wear…), los distritos de Irlanda del Norte en sus 6 condados; el resto (condados y autoridades
// unitarias de Inglaterra, principal areas de Gales, council areas de Escocia) cuenta cada una como un condado.
const NI = { Antrim: ["Antrim", "Ballymena", "Ballymoney", "Carrickfergus", "Larne", "Lisburn", "Moyle", "Newtownabbey", "Belfast"],
  Armagh: ["Armagh", "Craigavon"], Down: ["Down", "Ards", "North Down", "Castlereagh", "Banbridge", "Newry and Mourne"],
  Londonderry: ["Derry", "Coleraine", "Limavady", "Magherafelt"], Tyrone: ["Strabane", "Omagh", "Dungannon", "Mid Ulster"], Fermanagh: ["Fermanagh"] };
const niCounty = n => Object.keys(NI).find(k => NI[k].includes(n));
for (const f of features) {
  const p = f.properties;
  p.county = p.nation === "Northern Ireland" ? (niCounty(p.name) ?? p.name)
    : p.type === "Metropolitan Borough" && p.name !== "Halton" ? p.woe
    : p.region === "Greater London" ? "Greater London" : p.name;
}
console.log(`${features.length} unidades del Reino Unido`);

let topo = topology({ uk: { type: "FeatureCollection", features } }, 1e6);
topo = presimplify(topo);
topo = simplify(topo, quantile(topo, 0.55)); // se quita ~55 % de los puntos de menor peso
const obj = topo.objects.uk, geoms = obj.geometries;
const r = n => Math.round(n * 100) / 100;
const lines = m => m.coordinates.map(l => l.map(([x, y]) => [r(x), r(y)]));

const nations = mesh(topo, obj, (a, b) => a !== b && a.properties.nation !== b.properties.nation);
const regions = mesh(topo, obj, (a, b) => a !== b && a.properties.nation === "England" && b.properties.nation === "England" && a.properties.region !== b.properties.region);
const counties = mesh(topo, obj, (a, b) => a !== b);
const trad = mesh(topo, obj, (a, b) => a !== b && a.properties.county !== b.properties.county);
const out = { naciones: lines(nations), regiones: lines(regions), condados: lines(counties), condadosTrad: lines(trad) };
fs.writeFileSync("docs/borders.json", JSON.stringify(out));
const pts = k => out[k].reduce((s, l) => s + l.length, 0);
console.log(`naciones ${out.naciones.length} líneas / ${pts("naciones")} puntos; regiones ${out.regiones.length} / ${pts("regiones")}; condados ${out.condados.length} / ${pts("condados")}; ${fs.statSync("docs/borders.json").size} bytes`);
