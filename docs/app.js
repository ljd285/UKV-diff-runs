import h5wasm from "./vendor/h5wasm/hdf5_hl.js";
import { makeLaea, makeLaeaInverse, makeConvergence } from "./laea.js";
import { GROUPS, VARIABLES, DEFAULT_VARIABLE, validLeads, leadExists, MAX_LEAD, ARROWS, WIND_DIR_REFERENCE } from "./variables.js";
import { REGION_GROUPS, REGIONS, DEFAULT_REGION } from "./regions.js";
import { SEQUENTIAL, DIVERGING } from "./palettes.js";
import { smoothField, contourLevels, buildContours } from "./contours.js";

const BASE = "https://met-office-atmospheric-model-data.s3-eu-west-2.amazonaws.com/uk-deterministic-2km";
const AVAILABLE_AFTER_H = 4.5; // el ciclo completo se termina de subir ~4 h 15 min después de su hora
const HOUR = 3600e3;
const DEFAULT_LEAD = 9; // primer fotograma al abrir: +9 h = 12Z con la salida 03Z y 00Z con la 15Z
const RAD = Math.PI / 180;
const HL = window.UKV_LANG === "en" ? ["H", "L"] : ["A", "B"]; // alta / baja de presión
const EN = window.UKV_LANG === "en"; // idioma (lo fija i18n.js; en inglés ese script traduce los textos al mostrarlos)
const LANDSEA_FILE = "landsea_mask"; // 1 = tierra, 0 = mar; igual en todas las salidas, como el relieve
const NAME = { a: "Última salida", b: "Salida anterior", diff: "Diferencia" };

// Ciudades de referencia (solo punto, sin nombre).
const CITIES = [
  [-0.13, 51.51], [-1.90, 52.48], [-2.24, 53.48], [-1.55, 53.80], [-1.61, 54.98], [-3.19, 55.95],
  [-4.25, 55.86], [-2.10, 57.15], [-4.22, 57.48], [-5.93, 54.60], [-3.18, 51.48], [-2.59, 51.45],
  [-4.14, 50.37], [1.30, 52.63], [-1.40, 50.90], [-2.99, 53.41], [-1.47, 53.38], [-5.54, 50.12],
  [-1.15, 60.16], [-6.37, 58.21], [-3.00, 58.99], [-6.26, 53.35], [-3.53, 50.72], [-0.34, 53.74],
];

const $ = id => document.getElementById(id);
const pad = (n, w = 2) => String(n).padStart(w, "0");
// Número con signo explícito; un valor que se redondea a cero no lleva signo (evita "-0.0").
const fixed = (v, dec) => { const t = v.toFixed(dec); return Number(t) === 0 ? t.replace("-", "") : t; }; // sin «-0.0»
const signed = (v, dec) => { const t = v.toFixed(dec); return Number(t) === 0 ? t.replace("-", "") : v > 0 ? `+${t}` : t; };
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

// ---------- Colores (rampa continua por tramos) ----------
// Los mapas (paletas, costa, ciudades, flechas, isolíneas) se dibujan igual en todos los temas: el tema oscuro solo cambia el fondo de la página y de los paneles.
const dark = () => false;
function lut(stops) {
  const out = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255 * (stops.length - 1), k = Math.min(Math.floor(t), stops.length - 2), f = t - k;
    const a = hex(stops[k]), b = hex(stops[k + 1]);
    for (let c = 0; c < 3; c++) out[i * 4 + c] = a[c] + (b[c] - a[c]) * f;
    out[i * 4 + 3] = 255;
  }
  return out;
}
// Paleta por nombre (docs/palettes.js), en su versión clara u oscura según el tema.
const lutCache = new Map();
function paletteLUT(name) {
  const key = name + (dark() ? ":d" : ":l");
  if (!lutCache.has(key)) {
    let stops;
    if (SEQUENTIAL[name]) stops = dark() ? (SEQUENTIAL[name].dark ?? SEQUENTIAL[name].stops) : SEQUENTIAL[name].stops;
    else if (DIVERGING[name]) stops = dark() ? DIVERGING[name].dark : DIVERGING[name].light;
    else throw new Error(`Paleta desconocida: ${name}`);
    lutCache.set(key, lut(stops));
  }
  return lutCache.get(key);
}
// Valor → posición en la paleta (0..1). Con `center`, el centro de la paleta cae en ese valor aunque no sea el punto medio.
const normalize = (v, lo, hi, center) => center == null
  ? (v - lo) / (hi - lo)
  : v < center ? 0.5 * (v - lo) / (center - lo) : 0.5 + 0.5 * (v - center) / (hi - center);
const lutIndex = (v, lo, hi, center) => Math.min(255, Math.max(0, Math.round(normalize(v, lo, hi, center) * 255))) * 4;
// Flechas: color + halo para que se lean sobre cualquier fondo.
const arrowStyle = () => (state.layers?.kind === "composite" ? state.cfg.style !== "light" : dark())
  ? { A: "#f4f6f8", B: "#ffb454", halo: "rgba(0,0,0,0.75)" }
  : { A: "#111418", B: "#c2410c", halo: "rgba(255,255,255,0.85)" };

// ---------- Datos ----------
await h5wasm.ready;
const { FS } = await h5wasm.ready;
// Caché de campos (Float32, ~4 MB cada uno). Con límite: sin él, recorrer alcances de un acumulado de 12 h llenaría la memoria.
const cache = new Map(), CACHE_MAX = 60;
const cacheGet = key => { const v = cache.get(key); if (v) { cache.delete(key); cache.set(key, v); } return v; }; // el más usado, al final
function cacheSet(key, v) {
  cache.delete(key); cache.set(key, v);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value); // se descarta el menos usado
}
let fileSeq = 0;

function cycleName(t) {
  const d = new Date(t);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}00Z`;
}
const urlFor = (cycleT, lead, file) =>
  `${BASE}/${cycleName(cycleT)}/${cycleName(cycleT + lead * HOUR)}-PT${pad(lead, 4)}H00M-${file}.nc`;

async function loadField(cycleT, lead, file) {
  const url = urlFor(cycleT, lead, file);
  if (cache.has(url)) return cacheGet(url);
  let res = await fetch(url);
  if (res.status === 404) { // un 404 puntual se reintenta una vez antes de darlo por no disponible
    await new Promise(r => setTimeout(r, 800));
    res = await fetch(url);
  }
  if (res.status === 404 || res.status === 403) {
    throw new Error(`No disponible: ${url.split("/").slice(-2).join("/")} (la salida aún no está subida o ese alcance no existe).`);
  }
  if (!res.ok) throw new Error(`Error ${res.status} descargando ${url}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const path = `/f${++fileSeq}.nc`;
  FS.writeFile(path, buf);
  const f = new h5wasm.File(path, "r");
  try {
    const name = f.keys().find(k => {
      const d = f.get(k);
      return d && d.shape && d.shape.length === 2 && d.shape[0] > 500 && !k.endsWith("_bnds");
    });
    const v = f.get(name);
    const [ny, nx] = v.shape;
    const xs = f.get("projection_x_coordinate").value, ys = f.get("projection_y_coordinate").value;
    const field = {
      data: Float32Array.from(v.value), nx, ny,
      x0: xs[0], dx: xs[1] - xs[0], y0: ys[0], dy: ys[1] - ys[0],
    };
    cacheSet(url, field);
    return field;
  } finally {
    f.close();
    FS.unlink(path);
  }
}

// Acumulado de `accum.hours` horas que termina en `lead`: suma los ficheros que cubren (lead − N, lead].
// Hasta +54 h cada fichero es la hora anterior; desde +57 h, las 3 h anteriores (solo existen en múltiplos de 3 desde +54 h).
async function loadAccum(cycleT, lead, cfg) {
  const { hours, hourly, block, op = "sum" } = cfg.accum, key = `acc:${cycleName(cycleT)}:${lead}:${hours}:${hourly}:${op}`;
  if (cache.has(key)) return { main: cacheGet(key) };
  const parts = [];
  for (let h = lead - hours + 1; h <= lead; h++) {
    if (!block || h <= 54) parts.push(loadField(cycleT, h, hourly));
    else if ((h - 54) % 3 === 0) parts.push(loadField(cycleT, h, block));
  }
  const fields = await Promise.all(parts);
  const sum = Float32Array.from(fields[0].data); // suma, máximo o mínimo de los ficheros del periodo
  for (const f of fields.slice(1)) {
    for (let i = 0; i < sum.length; i++) {
      const v = f.data[i];
      sum[i] = op === "max" ? Math.max(sum[i], v) : op === "min" ? Math.min(sum[i], v) : sum[i] + v;
    }
  }
  const out = { ...fields[0], data: sum };
  cacheSet(key, out);
  return { main: out };
}

// Una salida de una variable: {main} o, para el viento, {dir, speed}.
async function loadSet(cycleT, lead, cfg) {
  if (cfg.accum) return loadAccum(cycleT, lead, cfg);
  // fileByLead: el nombre del fichero cambia con el alcance (PT01H hasta +54 h, PT03H desde +57 h)
  const files = cfg.files ?? { main: cfg.fileByLead ? (lead <= 54 ? cfg.fileByLead.hourly : cfg.fileByLead.block) : cfg.file };
  const nameOf = f => typeof f === "object" ? (lead < (f.from ?? 0) ? null : lead <= 54 ? f.hourly : f.block) : f; // null: ese campo no existe en este alcance
  const entries = await Promise.all(Object.entries(files).map(async ([k, f]) => [k, nameOf(f) == null ? null : await loadField(cycleT, lead, nameOf(f))]));
  return Object.fromEntries(entries);
}

// ---------- Cálculo de capas ----------
// Devuelve, en la unidad mostrada: a (campo de la última salida) y, si hay salida anterior (SB), b y diff (diferencia).
// Para el viento añade dirección/velocidad crudas, de las que salen las flechas.
const FLASH_MIN = 0.02; // destellos por km² y hora a partir de los cuales se marca una celda
function compute(cfg, SA, SB, orog) {
  const kind = cfg.kind ?? "scalar";
  const grid = (SA.main ?? SA.speed ?? SA.low ?? SA.rain ?? SA.cb ?? SA.t);
  const n = grid.nx * grid.ny;
  const diff = SB ? new Float32Array(n) : null;

  if (kind === "composite" && cfg.comp === "snowlevel") { // lluvia y nieve (mm/h), cota de nieve (m s. n. m.) y suelo bajo 0 °C de bulbo húmedo
    const rain = new Float32Array(n), snow = new Float32Array(n), a = new Float32Array(n), cota = new Float32Array(n), agl = SA.cota.data, depth = new Float32Array(n);
    for (let i = 0; i < n; i++) { depth[i] = SA.sd.data[i] * 1000; rain[i] = SA.rain.data[i] * 3.6e6; snow[i] = SA.snow.data[i] * 3.6e6; a[i] = rain[i] + snow[i]; cota[i] = agl[i] + (orog ? orog[i] : 0); }
    return { kind, comp: "snowlevel", grid, a, b: null, diff: null, rain, snow, cota, agl, depth, fv: cota };
  }
  if (kind === "composite" && cfg.comp === "frost") { // temperatura a 1,5 m (°C), nubosidad total (0–1) y viento a 10 m (mph) → favorabilidad radiativa
    const temp = new Float32Array(n), cloud = new Float32Array(n), spd = new Float32Array(n), rad = new Float32Array(n);
    for (let i = 0; i < n; i++) { temp[i] = SA.t.data[i] - 273.15; cloud[i] = SA.cloud.data[i]; spd[i] = SA.speed.data[i] * 2.23694; rad[i] = radFactor(cloud[i], spd[i]); }
    return { kind, comp: "frost", grid, a: temp, b: null, diff: null, fv: temp, temp, cloud, spd, rad };
  }
  if (kind === "composite" && cfg.comp === "ceiling") { // techo de nubes (pies sobre el suelo; 99999 = sin techo) y visibilidad (m)
    const ceil = new Float32Array(n), vis = new Float32Array(n), cb = SA.cb.data, vs = SA.vis.data;
    for (let i = 0; i < n; i++) { const c = cb[i]; ceil[i] = Number.isFinite(c) ? c * 3.28084 : CEIL_NONE; vis[i] = vs[i]; }
    return { kind, comp: "ceiling", grid, a: ceil, b: null, diff: null, fv: ceil, ceil, vis };
  }
  if (kind === "composite" && cfg.comp === "storms") { // CAPE (J/kg), lluvia y granizo (mm/h) y rayos (destellos por km² y hora)
    const rain = new Float32Array(n), hail = new Float32Array(n), flash = new Float32Array(n), cells = [];
    for (let i = 0; i < n; i++) {
      rain[i] = SA.rain.data[i] * 3.6e6; hail[i] = SA.hail.data[i] * 3.6e6;
      if (SA.light) { flash[i] = SA.light.data[i] * 1e6; if (flash[i] >= FLASH_MIN) cells.push(i); }
    }
    return { kind, comp: "storms", grid, a: SA.cape.data, b: null, diff: null, fv: SA.cape.data, cape: SA.cape.data, rain, hail, flash, flashCells: cells, noFlash: !SA.light };
  }
  if (kind === "composite" && cfg.comp === "windgust") { // racha máxima (mph), viento medio (flechas) y presión (hPa)
    const gust = new Float32Array(n), spd = new Float32Array(n), pm = new Float32Array(n);
    for (let i = 0; i < n; i++) { gust[i] = SA.gust.data[i] * 2.23694; spd[i] = SA.speed.data[i] * 2.23694; pm[i] = SA.pm.data[i] * 0.01; }
    return { kind, comp: "windgust", grid, a: gust, b: null, diff: null, fv: gust, gust, spd, pm, wind: true, rawA: SA.speed.data, rawB: null, dirA: SA.dir.data, dirB: null };
  }
  if (kind === "composite") { // nubes bajas/medias/altas, lluvia y nieve (mm/h de agua equivalente) y presión (hPa): ver compositeImage
    const rain = new Float32Array(n), snow = new Float32Array(n), a = new Float32Array(n), pm = new Float32Array(n);
    for (let i = 0; i < n; i++) { rain[i] = SA.rain.data[i] * 3.6e6; snow[i] = SA.snow.data[i] * 3.6e6; a[i] = rain[i] + snow[i]; pm[i] = SA.pm.data[i] * 0.01; }
    return { kind, comp: "cloudrain", grid, a, b: null, diff: null, rain, snow, pm, low: SA.low.data, mid: SA.mid.data, high: SA.high.data };
  }
  if (kind === "scalar") {
    const a = new Float32Array(n), b = SB ? new Float32Array(n) : null;
    // addTerrain: el fichero da la altura sobre el suelo; se suma el relieve para mostrarla sobre el nivel del mar
    const t = cfg.addTerrain && orog ? orog : null;
    for (let i = 0; i < n; i++) {
      a[i] = SA.main.data[i] * cfg.factor + cfg.offset + (t ? t[i] : 0);
      if (SB) {
        b[i] = SB.main.data[i] * cfg.factor + cfg.offset + (t ? t[i] : 0);
        diff[i] = (SA.main.data[i] - SB.main.data[i]) * cfg.factor;
      }
    }
    return { kind, grid, a, b, diff };
  }

  // Viento: dirección = de dónde sopla (grados, sentido horario desde el norte). Velocidades crudas en m/s.
  const sA = SA.speed.data, dA = SA.dir.data, sB = SB?.speed.data, dB = SB?.dir.data;
  const vf = cfg.viewFactor ?? 1, a = new Float32Array(n), b = SB ? new Float32Array(n) : null;
  for (let i = 0; i < n; i++) {
    a[i] = sA[i] * vf;
    if (!SB) continue;
    b[i] = sB[i] * vf;
    if (kind === "wdiff") {
      diff[i] = Math.min(sA[i], sB[i]) < cfg.minSpeed ? NaN : ((dA[i] - dB[i] + 540) % 360) - 180; // circular, (−180, 180]
    } else {
      const uA = -sA[i] * Math.sin(dA[i] * RAD), vA = -sA[i] * Math.cos(dA[i] * RAD);
      const uB = -sB[i] * Math.sin(dB[i] * RAD), vB = -sB[i] * Math.cos(dB[i] * RAD);
      diff[i] = Math.hypot(uA - uB, vA - vB) * cfg.factor; // invariante frente al giro de ejes
    }
  }
  return { kind, grid, a, b, diff, dirA: dA, dirB: dB ?? null, rawA: sA, rawB: sB ?? null, wind: true };
}

// Media por bloques de `step` celdas del viento (componentes este/norte verdaderas), girada a ejes de la malla
// si la dirección va respecto al norte verdadero. Devuelve flechas {px, py, u, v, s, m} en píxeles de la imagen.
const convergence = makeConvergence();
function arrowField(grid, speed, dir, step) {
  const { nx, ny, x0, dx, y0, dy } = grid;
  const out = [];
  for (let bj = 0; bj + step <= ny; bj += step) {
    for (let bi = 0; bi + step <= nx; bi += step) {
      let su = 0, sv = 0, ss = 0;
      for (let j = bj; j < bj + step; j++) {
        for (let i = bi; i < bi + step; i++) {
          const k = j * nx + i, s = speed[k], th = dir[k] * RAD;
          su -= s * Math.sin(th); sv -= s * Math.cos(th); ss += s;
        }
      }
      const cnt = step * step, ci = bi + step / 2, cj = bj + step / 2;
      let u = su / cnt, v = sv / cnt;
      if (WIND_DIR_REFERENCE === "north") {
        const g = convergence(x0 + ci * dx, y0 + cj * dy);
        [u, v] = [u * Math.cos(g) + v * Math.sin(g), -u * Math.sin(g) + v * Math.cos(g)];
      }
      out.push({ px: ci + 0.5, py: ny - cj - 0.5, u, v, s: ss / cnt, m: Math.hypot(u, v) });
    }
  }
  return out;
}

// ---------- Estado / UI ----------
const state = {
  cfg: null, layers: null, meta: null, token: 0,
  region: DEFAULT_REGION, shown: { a: true, b: false, diff: false },
  images: {}, arrowCache: new Map(), contourCache: {}, contours: false,
  borders: "none", gridpts: false, view: null, // zoom libre: {sx, sy, sw, sh} en píxeles de la malla (null = la zona elegida)
  marks: "none", scope: "view", marksCache: {}, scopeMaskCache: null, // valores sobre el mapa y ámbito de estadísticas/marcas
  filter: { op: "none", v1: NaN, v2: NaN }, // filtro de valores: se muestran solo las celdas que cumplen
  elev: { min: NaN, max: NaN },             // filtro de altitud del terreno: [min, max) en metros
  surface: "all",                           // filtro de superficie: "all" | "land" | "sea"
  orog: null, land: null, cellMask: null,               // altura del terreno (m) y máscara 0/1 del filtro de altitud
  // Modo «dos variables»: el segundo mapa tiene su propio contexto (variable, datos, filtro de valores, cachés).
  // `withCtx` lo intercambia con los campos de `state` mientras se dibuja, así el resto del código no cambia.
  pm: null, // presión para las altas y bajas: {cfg, layers, cache}
  ovKey: "same", ov: null, // isolíneas de otra variable (ovKey) y sus datos ({cfg, layers, contourCache})
  mosaic: 0, tiles: [], // mosaico (solo compuestos): 0 = no; 1–3 = qué mosaico de 6 recuadros; tiles = contextos de los recuadros 2 a 6
  dual: false, savedShown: null,
  sec: { cfg: null, layers: null, meta: null, filter: { op: "none", v1: NaN, v2: NaN }, images: {}, arrowCache: new Map(),
         contourCache: {}, marksCache: {}, shown: { a: true, b: false, diff: false } },
};
const newCtx = () => ({ cfg: null, layers: null, meta: null, filter: { op: "none", v1: NaN, v2: NaN }, images: {}, arrowCache: new Map(),
  contourCache: {}, marksCache: {}, shown: { a: true, b: false, diff: false } });
state.tiles = Array.from({ length: 5 }, newCtx);
const MOSAIC_N = 6, MOSAIC_STEP = 3, MOSAIC_SPAN = MOSAIC_N * MOSAIC_STEP; // 6 recuadros cada 3 h; el mosaico siguiente empieza 3 h después del último (+18 h)
const mosaicOn = () => state.mosaic > 0 && VARIABLES[$("variable").value].kind === "composite" && !state.dual;
const mosaicLeads = (start, n = state.mosaic) => Array.from({ length: MOSAIC_N }, (_, i) => start + MOSAIC_SPAN * (n - 1) + MOSAIC_STEP * i);
const CTX_KEYS = ["cfg", "layers", "meta", "filter", "images", "arrowCache", "contourCache", "marksCache", "shown"];
function withCtx(ctx, fn) {
  if (!ctx) return fn();
  const saved = CTX_KEYS.map(k => state[k]);
  CTX_KEYS.forEach(k => { state[k] = ctx[k]; });
  try { return fn(); } finally { CTX_KEYS.forEach((k, i) => { ctx[k] = state[k]; state[k] = saved[i]; }); }
}
let panels = [];

function defaultCycle() {
  const now = Date.now();
  const day = Math.floor(now / 86400e3) * 86400e3;
  for (let d = 0; d <= 3; d++) for (const h of [15, 3]) {
    const t = day - d * 86400e3 + h * HOUR;
    if (t + AVAILABLE_AFTER_H * HOUR <= now) return t;
  }
}

// La salida anterior solo se descarga (y condiciona los alcances) si se muestra ella o la diferencia.
const isStatic = () => !!VARIABLES[$("variable").value].static && (!state.dual || !!VARIABLES[$("variable2").value].static); // p. ej. el relieve: no cambia con la salida
const noCompare = () => isStatic() || !!VARIABLES[$("variable").value].single; // relieve y mapas compuestos: solo la última salida
const needsB = () => !state.dual && !noCompare() && (state.shown.b || state.shown.diff);
const syncControls = () => {
  const st = isStatic();
  $("offset").disabled = !needsB();
  $("lead").disabled = $("prev").disabled = $("next").disabled = st;
  for (const b of $("panels").querySelectorAll("button")) b.disabled = (st || noCompare()) && b.dataset.k !== "a"; // sin comparación
  $("panels").closest("label").hidden = state.dual; // con dos variables solo se ve la última salida de cada una
  $("var2row").hidden = $("filterRow2").hidden = !state.dual;
  const canMosaic = VARIABLES[$("variable").value].kind === "composite" && !state.dual;
  $("mosaicsw").querySelectorAll("button").forEach(b => { b.disabled = !canMosaic && b.dataset.s !== "0"; b.setAttribute("aria-pressed", Number(b.dataset.s) === (canMosaic ? state.mosaic : 0)); });
  $("mosaicexp").hidden = $("mapgen").hidden = !canMosaic;
  if (canMosaic) genInfo();
  $("varlabel").textContent = state.dual ? "Variable del mapa 1" : "Variable";
  $("fltlabel").textContent = state.dual ? "Filtro de valores del mapa 1" : "Filtro de valores";
};
const panelName = kind => state.cfg?.static ? "Terreno del modelo" : NAME[kind];

let leads = []; // alcances válidos de la última salida para la variable y el desfase elegidos

// Variable de las isolíneas cuando no es la del mapa (null si se usan las de la propia variable o no hay isolíneas).
function overlayCfg() {
  if (!state.contours || state.ovKey === "same" || (!state.dual && VARIABLES[$("variable").value].static)) return null;
  return VARIABLES[state.ovKey];
}

// Presión para las altas y bajas (modo «Altas y bajas de presión» de los valores sobre el mapa); no se ofrece con el relieve como único mapa.
const pressureCfg = () => state.marks === "highlow" && (state.dual || !VARIABLES[$("variable").value].static) ? VARIABLES.pmsl : null;

function refreshLeads(wanted) {
  const off = needsB() ? Number($("offset").value) : 0, ch = new Date(runTime()).getUTCHours(), step = Number($("frames").value);
  // solo los alcances en que existen todas las variables en juego (mapas e isolíneas de otra variable); la estática, como el relieve, no limita
  const ov = overlayCfg();
  const pc = pressureCfg();
  const cfgs = [VARIABLES[$("variable").value], ...(state.dual ? [VARIABLES[$("variable2").value]] : []), ...(ov ? [ov] : []), ...(pc ? [pc] : [])];
  const varying = cfgs.filter(c => !c.static);
  leads = varying.length ? varying.map(c => validLeads(c, off, ch, step)).reduce((a, b) => a.filter(h => b.includes(h))) : [0];
  if (mosaicOn()) { const cf = VARIABLES[$("variable").value]; leads = leads.filter(h => mosaicLeads(h).every(l => l <= MAX_LEAD && leadExists(cf, l))); } // todos los recuadros deben existir
  wanted ??= DEFAULT_LEAD;
  $("lead").max = Math.max(0, leads.length - 1);
  let best = 0; // conserva el alcance pedido o el más cercano que exista
  leads.forEach((h, i) => { if (Math.abs(h - wanted) < Math.abs(leads[best] - wanted)) best = i; });
  $("lead").value = best;
}
const currentLead = () => leads[Number($("lead").value)];

function runTime() {
  const [y, m, d] = $("date").value.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + Number($("run").value) * HOUR;
}

function readControls() {
  const tA = runTime();
  const lead = currentLead(), off = Number($("offset").value), key = $("variable").value;
  return { key, cfg: VARIABLES[key], tA, lead, tB: tA - off * HOUR, leadB: lead + off, off };
}
// Fechas en español, siempre en UTC ("Z"): "21Z Sábado 10 de octubre", y su forma corta "21Z sáb 10 oct" para los títulos.
const WEEKDAYS = EN ? ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] : ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MONTHS = EN ? ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] : ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const hourText = t => `${pad(new Date(t).getUTCHours())}Z`;
const dayText = t => { const d = new Date(t); return EN ? `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` : `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} de ${MONTHS[d.getUTCMonth()]}`; };
const stampText = t => `${hourText(t)} ${dayText(t)}`;
const shortStamp = t => { const d = new Date(t), wd = WEEKDAYS[d.getUTCDay()].slice(0, 3), mo = MONTHS[d.getUTCMonth()].slice(0, 3); return EN ? `${hourText(t)} ${wd} ${d.getUTCDate()} ${mo}` : `${hourText(t)} ${wd.toLowerCase()} ${d.getUTCDate()} ${mo}`; };
// Pronóstico: "+30h 21Z Sábado 10 de octubre" (alcance y hora/fecha de validez de una salida iniciada en `tInit`).
const fcText = (tInit, lead) => `+${lead}h ${stampText(tInit + lead * HOUR)}`;
const sameDay = (t1, t2) => new Date(t1).toUTCString().slice(0, 16) === new Date(t2).toUTCString().slice(0, 16);

// Solo errores: mientras carga no se muestra texto (cambiaba la altura de la página y desplazaba el mapa).
function setStatus(msg = "") { const s = $("status"); s.textContent = msg; s.className = "info" + (msg ? " err" : ""); }

// Descarga (alcance 0 de la salida elegida) lo que aún no se tenga; un fallo no impide ver la variable.
async function loadStatics(tA, skipOrog) {
  const get = file => loadField(tA, 0, file).then(f => f.data).catch(() => null);
  const [orog, land] = await Promise.all([!state.orog && !skipOrog ? get(VARIABLES.orog.file) : null, !state.land ? get(LANDSEA_FILE) : null]);
  return { orog, land };
}

// Texto de validez de la variable `cfg` (o del acumulado / máximo del periodo) para el alcance `c.lead`.
function infoText(cfg, c) {
  if (cfg.static) return "Relieve del modelo UKV 2 km · no varía con la salida ni con el alcance";
  if (cfg.accum) { // misma fecha: "de 06Z a 12Z del Sábado 10 de octubre"; si no, las dos con su fecha
    const t0 = c.tA + (c.lead - cfg.accum.hours) * HOUR, t1 = c.tA + c.lead * HOUR;
    return `${cfg.accum.title ?? "Acumulado de"} <b>${cfg.accum.hours} h</b> · ` + (sameDay(t0, t1)
      ? (EN ? `${hourText(t0)} to <b>${hourText(t1)}</b> on ${dayText(t1)} (valid)` : `de ${hourText(t0)} a <b>${hourText(t1)}</b> del ${dayText(t1)} (validez)`)
      : (EN ? `${stampText(t0)} to <b>${stampText(t1)}</b> (valid)` : `de ${stampText(t0)} a <b>${stampText(t1)}</b> (validez)`));
  }
  return `Validez <b>${stampText(c.tA + c.lead * HOUR)}</b>` + (cfg.fileByLead ? ` · máximo de ${c.lead <= 54 ? "la hora previa" : "las 3 h previas"}` : "");
}
const metaFor = (cfg, c) => cfg.static ? { a: { run: "UKV 2 km", fc: "" } } : { a: { run: `salida ${shortStamp(c.tA)}`, fc: fcText(c.tA, c.lead) } };

async function update() {
  const c = readControls();
  const token = ++state.token;
  if (c.lead === undefined) { setStatus("No hay alcances comunes para ese desfase y esos fotogramas."); return; }
  if (mosaicOn()) return updateMosaic(c, token);
  $("mosaicHead").hidden = $("mosaicLegend").hidden = true;
  const dual = state.dual, cfg2 = dual ? VARIABLES[$("variable2").value] : null;
  $("leadLabel").textContent = isStatic() ? "no aplica" : fcText(c.tA, c.lead);
  $("info").innerHTML = dual
    ? `<b>${c.cfg.label}</b>: ${infoText(c.cfg, c)}<br><b>${cfg2.label}</b>: ${infoText(cfg2, c)}`
    : infoText(c.cfg, c);
  setStatus();
  $("maps").classList.add("loading");
  try {
    const needB = needsB();
    // El relieve y la máscara tierra/mar son iguales en todas las salidas: se descargan una vez por sesión
    // (para los filtros de altitud y superficie y para el tooltip).
    const staticP = loadStatics(c.tA, c.cfg.static);
    const leadOf = cfg => cfg.static ? 0 : c.lead; // el relieve se lee siempre del alcance 0
    const ovc = overlayCfg(), pmc = pressureCfg();
    const [SA, SB, st, S2, OA, OB, PA, PB] = await Promise.all([loadSet(c.tA, leadOf(c.cfg), c.cfg), needB ? loadSet(c.tB, c.leadB, c.cfg) : null, staticP,
      dual ? loadSet(c.tA, leadOf(cfg2), cfg2) : null,
      ovc ? loadSet(c.tA, leadOf(ovc), ovc) : null, ovc && needB ? loadSet(c.tB, c.leadB, ovc) : null,
      pmc ? loadSet(c.tA, c.lead, pmc) : null, pmc && needB ? loadSet(c.tB, c.leadB, pmc) : null]);
    if (token !== state.token) return;
    if (!state.orog) state.orog = c.cfg.static ? SA.main.data : st.orog; // si es la variable "relieve", ya está en SA
    if (!state.orog && dual && cfg2.static) state.orog = S2.main.data;
    if (!state.land) state.land = st.land;
    rebuildCellMask();
    syncElevUI();
    state.cfg = c.cfg;
    state.layers = compute(c.cfg, SA, SB, state.orog);
    state.meta = c.cfg.static
      ? { a: { run: "UKV 2 km", fc: "" } }
      : { a: { run: `salida ${shortStamp(c.tA)}`, fc: fcText(c.tA, c.lead) },
          b: needB ? { run: `salida ${shortStamp(c.tB)}`, fc: fcText(c.tB, c.leadB) } : null,
          diff: { run: "última − anterior", fc: `validez ${stampText(c.tA + c.lead * HOUR)}` } };
    state.images = {}; state.arrowCache.clear(); state.contourCache = {}; state.marksCache = {}; state.scopeMaskCache = null;
    state.pm = pmc ? { cfg: pmc, layers: compute(pmc, PA, PB, null), cache: {} } : null; // para las altas y bajas
    state.ov = ovc ? { cfg: ovc, layers: compute(ovc, OA, OB, state.orog), contourCache: {} } : null; // isolíneas de otra variable
    if (dual) { // contexto del segundo mapa: se reinician sus cachés (el filtro de valores se conserva)
      Object.assign(state.sec, { cfg: cfg2, layers: compute(cfg2, S2, null, state.orog), meta: metaFor(cfg2, c),
        images: {}, arrowCache: new Map(), contourCache: {}, marksCache: {}, shown: { a: true, b: false, diff: false } });
    }
    drawAll();
    drawStats(c.cfg, state.layers);
    drawArrowKey();
  } catch (e) {
    if (token !== state.token) return;
    state.layers = null; state.sec.layers = null;
    for (const p of panels) p.canvas.getContext("2d").clearRect(0, 0, p.canvas.width, p.canvas.height);
    $("stats").innerHTML = ""; $("arrowkey").innerHTML = "";
    setStatus(e.message);
  } finally {
    if (token === state.token) $("maps").classList.remove("loading");
  }
}

// ---------- Mosaico: 6 recuadros cada 3 h ----------
// Mosaico 1 = alcance del deslizador y los 5 siguientes (cada 3 h); el 2 empieza 3 h después de que acabe el 1 (+18 h), y el 3, igual (+36 h).
// Cada recuadro tiene su propio contexto (como el segundo mapa del modo de dos variables); el primero usa el principal.
const tileLabel = t => { const d = new Date(t), wd = WEEKDAYS[d.getUTCDay()].slice(0, 3), mo = MONTHS[d.getUTCMonth()].slice(0, 3); return `${pad(d.getUTCHours())}Z ${wd} ${d.getUTCDate()} ${EN ? mo : mo.toLowerCase()}`; }; // «06Z Tue 6 Jan»
async function updateMosaic(c, token) {
  const tl = mosaicLeads(c.lead), cfg = c.cfg;
  $("leadLabel").textContent = `Mosaico ${state.mosaic}/3 · +${tl[0]}h → +${tl[MOSAIC_N - 1]}h (cada 3 h)`;
  $("info").innerHTML = `Mosaico <b>${state.mosaic}</b> de 3: de <b>${stampText(c.tA + tl[0] * HOUR)}</b> a <b>${stampText(c.tA + tl[MOSAIC_N - 1] * HOUR)}</b>, un recuadro cada 3 h`;
  setStatus();
  $("maps").classList.add("loading");
  try {
    const staticP = loadStatics(c.tA, false), sets = new Array(MOSAIC_N), queue = [...sets.keys()];
    let done = 0;
    const worker = async () => { while (queue.length) { const i = queue.shift(); sets[i] = await loadSet(c.tA, tl[i], cfg); setProgress(`Descargando el mosaico: ${++done}/${MOSAIC_N} recuadros…`); } };
    const [st] = await Promise.all([staticP, worker(), worker()]);
    if (token !== state.token) return;
    if (!state.orog) state.orog = st.orog;
    if (!state.land) state.land = st.land;
    rebuildCellMask(); syncElevUI();
    const fill = (ctx, i) => {
      const t = c.tA + tl[i] * HOUR, meta = { a: { run: `salida ${shortStamp(c.tA)}`, fc: fcText(c.tA, tl[i]), tileLabel: tileLabel(t) } };
      const layers = compute(cfg, sets[i], null, state.orog);
      if (ctx) Object.assign(ctx, { cfg, layers, meta, filter: state.filter, images: {}, arrowCache: new Map(), contourCache: {}, marksCache: {}, shown: { a: true, b: false, diff: false } });
      else { state.cfg = cfg; state.layers = layers; state.meta = meta; state.images = {}; state.arrowCache.clear(); state.contourCache = {}; state.marksCache = {}; }
    };
    fill(null, 0); state.tiles.forEach((ctx, i) => fill(ctx, i + 1));
    state.scopeMaskCache = null; state.pm = null; state.ov = null;
    setStatus();
    drawAll();
    drawStats(cfg, state.layers);
    drawArrowKey();
    drawMosaicHeader(c, tl);
  } catch (e) {
    if (token !== state.token) return;
    state.layers = null; for (const t of state.tiles) t.layers = null;
    for (const p of panels) p.canvas.getContext("2d").clearRect(0, 0, p.canvas.width, p.canvas.height);
    $("stats").innerHTML = ""; $("arrowkey").innerHTML = "";
    setStatus(e.message);
  } finally {
    if (token === state.token) $("maps").classList.remove("loading");
  }
}
// Título y leyenda comunes del mosaico (encima y debajo de los 6 recuadros)
function drawMosaicHeader(c, tl) {
  const cfg = c.cfg, head = $("mosaicHead"), lg = $("mosaicLegend");
  head.hidden = lg.hidden = false;
  head.innerHTML = `<b class="vt">${cfg.label}</b> <span class="kd">Mosaico ${state.mosaic}/3</span><br><span class="run">UKV 2 km · salida ${shortStamp(c.tA)} · ${fcText(c.tA, tl[0])} → ${fcText(c.tA, tl[MOSAIC_N - 1])}</span>`;
  lg.innerHTML = ""; compositeLegend(lg, cfg);
}
function setProgress(msg) { const s = $("status"); s.textContent = msg; s.className = "info prog"; }

// ---------- Paneles ----------
function buildPanels() {
  // dos variables: dos mapas de la última salida (el segundo con su propio contexto); si no, los que se hayan elegido
  const specs = mosaicOn() ? [{ kind: "a", ctx: null }, ...state.tiles.map(ctx => ({ kind: "a", ctx }))] // mosaico: 6 recuadros
    : state.dual ? [{ kind: "a", ctx: null }, { kind: "a", ctx: state.sec }]
    : ["a", "b", "diff"].filter(k => state.shown[k]).map(kind => ({ kind, ctx: null }));
  const maps = $("maps");
  maps.style.setProperty("--cols", mosaicOn() ? 3 : specs.length);
  maps.classList.toggle("mosaic", mosaicOn());
  maps.classList.toggle("multi", specs.length > 1); // con varios mapas, el título reserva dos líneas para que queden alineados
  maps.innerHTML = "";
  panels = specs.map(({ kind, ctx }) => {
    const fig = document.createElement("figure");
    fig.className = "map";
    fig.innerHTML = '<figcaption></figcaption><div class="cv"><canvas></canvas><i class="xh" hidden></i>' +
      '<div class="zoomctl"><button data-z="in" title="Acercar (+)">＋</button><button data-z="out" title="Alejar (−)">－</button><button data-z="reset" title="Volver a la zona elegida (0)">⤢</button></div></div><div class="legend"></div>';
    maps.append(fig);
    const canvas = fig.querySelector("canvas");
    attachMapEvents(canvas, kind, ctx);
    fig.querySelector(".zoomctl").addEventListener("click", e => {
      const z = e.target.closest("button")?.dataset.z;
      if (z === "in") zoomAt(1.6, 0.5, 0.5); else if (z === "out") zoomAt(1 / 1.6, 0.5, 0.5); else if (z === "reset") resetView();
    });
    return { kind, ctx, canvas, xh: fig.querySelector(".xh"), caption: fig.querySelector("figcaption"), legend: fig.querySelector(".legend") };
  });
}

// ---------- Zoom libre ----------
// Se acerca con Ctrl + rueda (o el pellizco del panel táctil), doble clic, los botones ＋ － o las teclas + −; se arrastra para mover
// y ⤢ / 0 vuelve a la zona elegida. Con dedos: un dedo mueve (con zoom) o muestra valores, dos dedos acercan y mueven. Todos los mapas comparten el zoom.
const MIN_VIEW_CELLS = 10; // el zoom máximo deja unas 10 celdas (20 km) de ancho
function clampView(v, g) {
  const ar = v.sw / v.sh;
  let sw = Math.min(Math.max(v.sw, MIN_VIEW_CELLS), g.nx), sh = sw / ar;
  if (sh > g.ny) { sh = g.ny; sw = sh * ar; }
  return { sx: Math.min(Math.max(v.sx, 0), g.nx - sw), sy: Math.min(Math.max(v.sy, 0), g.ny - sh), sw, sh };
}
let viewTimer;
function afterView() {
  state.marksCache = {}; state.scopeMaskCache = null;
  if (!state.layers) return;
  drawAll();
  clearTimeout(viewTimer); viewTimer = setTimeout(() => { drawStats(state.cfg, state.layers); }, 160); // las estadísticas, al terminar el gesto
}
function setView(v) { state.view = v ? clampView(v, state.layers.grid) : null; afterView(); }
function zoomAt(factor, fx, fy, base) {
  const c = base ?? getCrop(state.layers.grid), nw = c.sw / factor, nh = c.sh / factor;
  setView({ sx: c.sx + fx * c.sw - fx * nw, sy: c.sy + fy * c.sh - fy * nh, sw: nw, sh: nh });
}
const resetView = () => { if (state.view) { state.view = null; afterView(); } else renderActive(); };

function attachMapEvents(canvas, kind, ctx) {
  const ptrs = new Map(); // dedos / ratón activos sobre este mapa
  let gesture = null;
  const frac = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r]; };
  canvas.addEventListener("pointerdown", e => {
    if (!state.layers || (e.pointerType === "mouse" && e.button !== 0)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    const crop = getCrop(state.layers.grid);
    if (ptrs.size === 1) gesture = { type: "drag", x: e.clientX, y: e.clientY, crop, moved: false };
    else if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; gesture = { type: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, crop }; }
    onMove(e, canvas, kind, ctx); // un toque o clic muestra también los valores
  });
  canvas.addEventListener("pointermove", e => {
    if (!state.layers) return;
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = canvas.getBoundingClientRect();
    if (gesture?.type === "pinch" && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const c = gesture.crop, f = d / gesture.d0, nw = c.sw / f, nh = c.sh / f;
      const fx = (gesture.mx - r.left) / r.width, fy = (gesture.my - r.top) / r.height; // el punto bajo los dedos se mantiene bajo los dedos
      setView({ sx: c.sx + fx * c.sw - ((mx - r.left) / r.width) * nw, sy: c.sy + fy * c.sh - ((my - r.top) / r.height) * nh, sw: nw, sh: nh });
      hideTip(); return;
    }
    if (gesture?.type === "drag" && ptrs.size === 1) {
      const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
      // con el dedo solo se mueve el mapa si ya tiene zoom (si no, el dedo muestra los valores y la página se desplaza en vertical)
      if ((e.pointerType !== "touch" || state.view) && (gesture.moved || Math.hypot(dx, dy) > 5)) {
        gesture.moved = true; canvas.classList.add("grabbing");
        const c = gesture.crop;
        setView({ sx: c.sx - dx / r.width * c.sw, sy: c.sy - dy / r.height * c.sh, sw: c.sw, sh: c.sh });
        hideTip(); return;
      }
    }
    onMove(e, canvas, kind, ctx);
  });
  const end = e => { ptrs.delete(e.pointerId); canvas.classList.remove("grabbing"); if (ptrs.size === 0) gesture = null; else if (ptrs.size === 1) { const [p] = [...ptrs.values()]; gesture = { type: "drag", x: p.x, y: p.y, crop: getCrop(state.layers.grid), moved: true }; } };
  canvas.addEventListener("pointerup", end); canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") hideTip(); }); // con el dedo, el cuadro queda hasta el siguiente toque fuera
  canvas.addEventListener("dblclick", e => { if (!state.layers) return; const [fx, fy] = frac(e); zoomAt(2, fx, fy); });
  canvas.addEventListener("wheel", e => { // Ctrl + rueda (también el pellizco del panel táctil); sin Ctrl la página se desplaza
    if (!state.layers || !e.ctrlKey) return;
    e.preventDefault();
    const [fx, fy] = frac(e); zoomAt(Math.exp(-e.deltaY * 0.005), fx, fy);
  }, { passive: false });
}

// Imagen (a resolución de malla) de cada mapa; se recorta y escala al dibujar, así el zoom no recalcula nada.
function getImage(kind) {
  if (state.images[kind]) return state.images[kind];
  const { cfg, layers } = state;
  if (layers.kind === "composite") return (state.images[kind] = { canvas: compositeImage(layers) });
  const { nx, ny } = layers.grid, pal = cfg.palette ?? { map: "azul", diff: "azul-rojo" };
  let vals, lo, hi, table, center = null;
  if (kind === "diff") {
    vals = layers.diff; table = paletteLUT(pal.diff); // para "vector" el módulo no tiene signo: paleta secuencial
    [lo, hi] = layers.kind === "vector" ? [0, cfg.diffScale] : [-cfg.diffScale, cfg.diffScale];
  } else {
    vals = kind === "a" ? layers.a : layers.b;
    [lo, hi] = cfg.range; table = paletteLUT(pal.map); center = cfg.center ?? null;
  }
  const img = new ImageData(nx, ny), px = img.data;
  const m = filterMatcher(), em = state.cellMask, mv = cfg.minValue ?? null, xv = cfg.maxValue ?? null; // filtro: en la diferencia basta con que cumpla alguna de las dos salidas
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r; // la malla va de sur a norte
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, v = vals[k];
      if (!Number.isFinite(v)) continue; // p. ej. viento flojo en la diferencia de dirección
      if (em && !em[k]) continue;
      // por debajo del mínimo no se pinta; en la diferencia, solo si lo está en las dos salidas
      if (mv != null && (kind === "diff" ? layers.a[k] < mv && layers.b[k] < mv : v < mv)) continue;
      // por encima del máximo (p. ej. visibilidad > 20 km) tampoco; en la diferencia, solo si lo está en las dos salidas
      if (xv != null && (kind === "diff" ? layers.a[k] > xv && layers.b[k] > xv : v > xv)) continue;
      if (m && !(kind === "diff" ? m(layers.a[k]) || m(layers.b[k]) : m(v))) continue;
      const o = (r * nx + i) * 4;
      const t = lutIndex(v, lo, hi, center);
      px[o] = table[t]; px[o + 1] = table[t + 1]; px[o + 2] = table[t + 2]; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas");
  off.width = nx; off.height = ny;
  off.getContext("2d").putImageData(img, 0, 0);
  return (state.images[kind] = { canvas: off, lo, hi, table, center });
}

const laea = makeLaea();
const toImagePx = (g, lon, lat) => {
  const [x, y] = laea(lon, lat);
  return [(x - g.x0) / g.dx + 0.5, g.ny - 1 - (y - g.y0) / g.dy + 0.5];
};

// Recorte (en píxeles de la imagen) de la zona elegida.
function getCrop(g, regionId = state.region, useView = true) {
  if (useView && regionId === state.region && state.view) return { ...state.view }; // zoom libre
  const reg = REGIONS[regionId];
  if (!reg.box) return { sx: 0, sy: 0, sw: g.nx, sh: g.ny };
  const [w, s, e, n] = reg.box;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k <= 12; k++) { // se muestrean los bordes: la caja en lon/lat no es un rectángulo en la malla
    const t = k / 12, lon = w + (e - w) * t, lat = s + (n - s) * t;
    for (const [lo, la] of [[lon, s], [lon, n], [w, lat], [e, lat]]) {
      const [px, py] = toImagePx(g, lo, la);
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
  }
  const padX = (x1 - x0) * 0.02, padY = (y1 - y0) * 0.02;
  x0 = Math.max(0, x0 - padX); x1 = Math.min(g.nx, x1 + padX);
  y0 = Math.max(0, y0 - padY); y1 = Math.min(g.ny, y1 + padY);
  return { sx: x0, sy: y0, sw: x1 - x0, sh: y1 - y0 };
}

// ---------- Filtro de valores ----------
// Devuelve una función (valor en la unidad mostrada) → ¿cumple?, o null si no hay filtro activo.
function filterMatcher() {
  const { op, v1, v2 } = state.filter;
  if (op === "lt" && Number.isFinite(v1)) return v => v < v1;
  if (op === "gt" && Number.isFinite(v1)) return v => v > v1;
  if (op === "between" && Number.isFinite(v1) && Number.isFinite(v2)) {
    const lo = Math.min(v1, v2), hi = Math.max(v1, v2);
    return v => v >= lo && v <= hi;
  }
  return null;
}
const num = v => String(v).replace(".", ",");
function filterText() {
  if (!filterMatcher() || !state.cfg) return null;
  const { op, v1, v2 } = state.filter, u = state.cfg.viewUnit ?? state.cfg.unit;
  return op === "lt" ? `< ${num(v1)} ${u}` : op === "gt" ? `> ${num(v1)} ${u}` : `${num(Math.min(v1, v2))}–${num(Math.max(v1, v2))} ${u}`;
}

// ---------- Filtros de terreno: altitud y superficie (tierra / mar) ----------
function elevText() {
  const { min, max } = state.elev, a = Number.isFinite(min), b = Number.isFinite(max), parts = [];
  if (state.surface !== "all") parts.push(state.surface === "land" ? (EN ? "land" : "tierra") : (EN ? "sea" : "mar"));
  if (a || b) parts.push(a && b ? `terreno ${min}–${max} m` : a ? `terreno ≥ ${min} m` : `terreno < ${max} m`);
  return parts.length ? parts.join(" · ") : null;
}
// Máscara 0/1 por celda: altura del terreno en [min, max) y/o solo tierra / solo mar. Null si no hay ningún filtro activo.
// Un filtro cuyos datos aún no se han cargado se ignora (se rehace al terminar la carga).
function rebuildCellMask() {
  const { min, max } = state.elev, surf = state.surface;
  const useElev = !!state.orog && (Number.isFinite(min) || Number.isFinite(max));
  const useSurf = !!state.land && surf !== "all";
  if (!useElev && !useSurf) { state.cellMask = null; return; }
  const lo = Number.isFinite(min) ? min : -Infinity, hi = Number.isFinite(max) ? max : Infinity;
  const m = new Uint8Array((state.orog ?? state.land).length);
  for (let k = 0; k < m.length; k++) {
    let ok = true;
    if (useElev) { const h = state.orog[k]; ok = h >= lo && h < hi; }
    if (ok && useSurf) ok = (state.land[k] >= 0.5) === (surf === "land");
    m[k] = ok ? 1 : 0;
  }
  state.cellMask = m;
}

// La costa se carga antes de dibujar nada, para que drawPanel sea síncrono (sin carreras al redimensionar).
const coast = await (await fetch("coast.json")).json();
const borders = await (await fetch("borders.json")).json(); // fronteras interiores (scripts/build-borders.mjs): naciones, regiones de Inglaterra, condados
const ukRings = await (await fetch("uk.json")).json(); // contorno del Reino Unido (scripts/build-uk.mjs) para el ámbito «Solo Reino Unido»

function drawAll() {
  for (const p of panels) withCtx(p.ctx, () => drawPanel(p));
  renderActive();
}

// ---------- Resumen de lo activo ----------
// Etiquetas con los ajustes que no están por defecto (visibles aunque el panel esté plegado): cada una se quita con un clic,
// y «Restablecer» quita todas. Los números de las secciones del panel cuentan las etiquetas de cada una.
// Estado de la vista en la URL (solo lo que no es por defecto, más fecha, salida y alcance): se puede copiar y compartir.
function syncUrl() {
  const q = new URLSearchParams(), f = w => { const x = filterOf(w); return describeFilter(w) ? [x.op, x.v1, ...(x.op === "between" ? [x.v2] : [])].join(":") : null; };
  q.set("d", $("date").value); q.set("r", $("run").value); q.set("v", $("variable").value);
  if (state.dual) { q.set("m", "2"); q.set("v2", $("variable2").value); }
  const l = currentLead(); if (l !== undefined && !isStatic()) q.set("l", l);
  if ($("frames").value !== "1") q.set("f", $("frames").value);
  if (needsB() && $("offset").value !== "12") q.set("o", $("offset").value);
  if (!state.dual) { const p = (state.shown.a ? "a" : "") + (state.shown.b ? "b" : "") + (state.shown.diff ? "d" : ""); if (p !== "a") q.set("p", p); }
  if (state.region !== DEFAULT_REGION) q.set("z", state.region);
  if (mosaicOn()) q.set("ms", state.mosaic);
  if (state.view) q.set("zb", [state.view.sx, state.view.sy, state.view.sw, state.view.sh].map(v => Math.round(v * 10) / 10).join(","));
  if (state.gridpts) q.set("gp", "1");
  if (state.borders !== "none") q.set("fr", state.borders);
  if (state.contours) { q.set("c", "1"); if (state.ovKey !== "same") q.set("ov", state.ovKey); }
  if (state.marks !== "none") q.set("mk", state.marks);
  if (state.scope !== "view") q.set("sc", state.scope);
  if (f(0)) q.set("fl", f(0));
  if (state.dual && f(1)) q.set("fl2", f(1));
  if (state.surface !== "all") q.set("su", state.surface);
  const { min, max } = state.elev;
  if (Number.isFinite(min) || Number.isFinite(max)) q.set("el", `${Number.isFinite(min) ? min : ""}:${Number.isFinite(max) ? max : ""}`);
  try { history.replaceState(null, "", "#" + q.toString()); } catch { /* sin historial (p. ej. iframe) */ }
}

let activeList = [];
const SEC_TITLES = { vistas: "Favoritos", datos: "Datos", vista: "Vista", filtros: "Filtros" };
function describeFilter(w) {
  const f = filterOf(w), cfg = cfgOf(w), u = cfg.viewUnit ?? cfg.unit;
  if (f.op === "lt" && Number.isFinite(f.v1)) return `< ${num(f.v1)} ${u}`;
  if (f.op === "gt" && Number.isFinite(f.v1)) return `> ${num(f.v1)} ${u}`;
  if (f.op === "between" && Number.isFinite(f.v1) && Number.isFinite(f.v2)) return `${num(Math.min(f.v1, f.v2))}–${num(Math.max(f.v1, f.v2))} ${u}`;
  return null;
}
function activeItems() {
  const it = [], add = (sec, text, reset) => it.push({ sec, text, reset });
  const fire = (id, value) => { const el = $(id); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  const optText = id => $(id).selectedOptions[0].textContent.toLowerCase();
  if ($("frames").value !== "1") add("datos", `fotogramas: ${optText("frames")}`, () => fire("frames", "1"));
  if (needsB() && $("offset").value !== "12") add("datos", `comparar con: ${optText("offset")}`, () => fire("offset", "12"));
  if (!state.dual && (state.shown.b || state.shown.diff)) {
    const names = ["última salida", state.shown.b && "salida anterior", state.shown.diff && "diferencia"].filter(Boolean);
    add("vista", `mapas: ${names.join(" + ")}`, () => { for (const k of ["b", "diff"]) if (state.shown[k]) document.querySelector(`#panels button[data-k="${k}"]`).click(); });
  }
  if (mosaicOn()) add("vista", `mosaico ${state.mosaic}/3`, () => document.querySelector('#mosaicsw button[data-s="0"]').click());
  if (state.view) add("vista", "zoom libre", () => resetView());
  if (state.gridpts) add("vista", "puntos de rejilla", () => document.querySelector('#gridptsw button[data-g="0"]').click());
  if (state.region !== DEFAULT_REGION) add("vista", `zona: ${REGIONS[state.region].label}`, () => fire("region", DEFAULT_REGION));
  if (state.borders !== "none") add("vista", `fronteras: ${optText("borders")}`, () => fire("borders", "none"));
  if (state.contours) add("vista", state.ovKey === "same" ? "isolíneas" : `isolíneas de ${VARIABLES[state.ovKey].label.toLowerCase()}`, () => document.querySelector('#contoursw button[data-c="0"]').click());
  if (state.marks !== "none") add("vista", `valores: ${optText("marks")}`, () => fire("marks", "none"));
  if (state.scope !== "view") add("vista", `ámbito: ${SCOPES[state.scope].toLowerCase()}`, () => fire("scope", "view"));
  for (const w of state.dual ? [0, 1] : [0]) {
    const t = describeFilter(w);
    if (t) add("filtros", `${state.dual ? `mapa ${w + 1}: ` : ""}${cfgOf(w).comp === "frost" ? "temperatura" : cfgOf(w).comp === "ceiling" ? "techo" : cfgOf(w).comp === "windgust" ? "racha" : cfgOf(w).comp === "snowlevel" ? "cota" : cfgOf(w).comp === "storms" ? "CAPE" : "valor"} ${t}`, () => { setFilterOf(w, { op: "none", v1: NaN, v2: NaN }); syncFilterUI(w); applyFilter(); });
  }
  if (state.surface !== "all") add("filtros", state.surface === "land" ? "solo tierra" : "solo mar", () => { state.surface = "all"; applyElev(); });
  const { min, max } = state.elev, a = Number.isFinite(min), b = Number.isFinite(max);
  if (a || b) add("filtros", a && b ? `terreno ${min}–${max} m` : a ? `terreno ≥ ${min} m` : `terreno < ${max} m`, () => { state.elev = { min: NaN, max: NaN }; applyElev(); });
  return it;
}
let urlTimer;
function renderActive() {
  $("maps").classList.toggle("zoomed", !!state.view); // con zoom, un dedo mueve el mapa en vez de desplazar la página
  clearTimeout(urlTimer); urlTimer = setTimeout(syncUrl, 200); // sin saturar el historial mientras se arrastra o se acerca
  activeList = activeItems();
  const box = $("active");
  box.hidden = activeList.length === 0;
  box.innerHTML = activeList.length
    ? `<span>Activo:</span>` + activeList.map((x, i) => `<button class="chip" data-i="${i}" title="Quitar este ajuste">${x.text}</button>`).join("") +
      (activeList.length > 1 ? `<button class="reset" data-reset>Restablecer todo</button>` : "")
    : "";
  for (const d of document.querySelectorAll("#controls details.sec")) {
    const n = activeList.filter(x => x.sec === d.dataset.sec).length, badge = d.querySelector(".badge");
    badge.hidden = n === 0; badge.textContent = n;
    badge.title = n ? (EN ? `${n} active setting${n > 1 ? "s" : ""} in ${SEC_TITLES[d.dataset.sec]}` : `${n} ajuste${n > 1 ? "s" : ""} activo${n > 1 ? "s" : ""} en ${SEC_TITLES[d.dataset.sec]}`) : "";
  }
}

function drawPanel(p) {
  const L = state.layers;
  if (!L || (p.kind !== "a" && !L.b)) return; // la salida anterior aún se está descargando
  const img = getImage(p.kind), crop = getCrop(L.grid), cfg = state.cfg;
  const cssW = p.exportCssW ?? (p.canvas.clientWidth || 320), dpr = p.exportDpr ?? Math.min(window.devicePixelRatio || 1, 2); // al exportar: tamaño fijo y más resolución
  const W = Math.round(cssW * dpr), H = Math.round(W * crop.sh / crop.sw);
  p.canvas.style.aspectRatio = `${crop.sw} / ${crop.sh}`;
  $("maps").style.setProperty("--ar", crop.sw / crop.sh); // el CSS limita el ancho para que el mapa no pase de --mapH de alto
  if (p.canvas.width !== W || p.canvas.height !== H) { p.canvas.width = W; p.canvas.height = H; }
  const ctx = p.canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(img.canvas, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, W, H);
  const f = W / crop.sw; // píxeles del lienzo por píxel de imagen
  const to = (lon, lat) => { const [px, py] = toImagePx(L.grid, lon, lat); return [(px - crop.sx) * f, (py - crop.sy) * f]; };

  const ink = dark() ? "230,233,237" : "27,31,36", ring = dark() ? "#1a1a19" : "#ffffff";
  ctx.lineJoin = "round";
  // Costa y fronteras marcadas: trazo oscuro y grueso sobre un halo claro, para que destaquen sobre cualquier color del mapa
  const coastPath = new Path2D();
  for (const line of coast) line.forEach(([lon, lat], k) => { const [x, y] = to(lon, lat); k ? coastPath.lineTo(x, y) : coastPath.moveTo(x, y); });
  const lightC = L.kind === "composite" && cfg.style === "light";
  // compuesto oscuro: costas y fronteras amarillas con halo oscuro; compuesto claro: azul pizarra con halo blanco
  const lineCol = L.kind === "composite" ? (lightC ? "42,53,68" : "242,226,46") : ink, haloCol = L.kind === "composite" ? (lightC ? "255,255,255" : "0,0,0") : "255,255,255";
  ctx.strokeStyle = `rgba(${haloCol},0.55)`; ctx.lineWidth = 3.6 * dpr; ctx.stroke(coastPath);
  ctx.strokeStyle = `rgba(${lineCol},0.95)`; ctx.lineWidth = 1.7 * dpr; ctx.stroke(coastPath);
  if (state.borders !== "none") { // fronteras interiores, de más fina y tenue (condados) a más gruesa (naciones)
    const layer = (lines, width, alpha, dash, color) => {
      const path = new Path2D();
      for (const line of lines) line.forEach(([lon, lat], k) => { const [x, y] = to(lon, lat); k ? path.lineTo(x, y) : path.moveTo(x, y); });
      ctx.setLineDash(dash.map(d => d * dpr)); ctx.strokeStyle = `rgba(${haloCol},${alpha * 0.55})`; ctx.lineWidth = (width + 1.6) * dpr; ctx.stroke(path);
      ctx.strokeStyle = `rgba(${color ?? lineCol},${alpha})`; ctx.lineWidth = width * dpr; ctx.stroke(path); ctx.setLineDash([]);
    };
    if (state.borders === "counties") layer(borders.condados, 0.8, 0.5, []);
    if (state.borders === "county") layer(borders.condadosTrad, 1.4, 0.9, [], "230,0,126"); // condados: magenta, que resalta sobre las isolíneas oscuras del terreno
    if (state.borders === "regions" || state.borders === "counties") layer(borders.regiones, 1.2, 0.7, [5, 3]);
    layer(borders.naciones, 1.9, 0.9, []);
  }
  if (L.wind) {
    const st = arrowStyle();
    if (p.kind !== "a" && L.rawB) drawArrows(ctx, "B", st.B, 1.8, crop, f, dpr, cssW);
    if (p.kind !== "b") drawArrows(ctx, "A", st.A, 1.6, crop, f, dpr, cssW);
  }
  if (L.comp === "storms") drawLightning(ctx, crop, f, dpr, cfg.style === "light");
  const gridNote = state.gridpts ? drawGridPoints(ctx, crop, f, dpr, cssW, ring, ink) : null;
  const cs = contourSource(), comp = cs?.comp, lightComp = comp && cfg.style === "light";
  const contourNote = (state.contours || comp) && cs ? drawContours(ctx, p, crop, f, dpr, comp ? (cs.edge ? (lightComp ? "29,39,51" : "255,255,255") : (lightComp ? "8,76,140" : "140,215,255")) : ink, comp ? (lightComp ? "#ffffff" : "#000000") : ring, cs) : null;
  const marksNote = state.marks === "highlow" ? drawHighLow(ctx, p, crop, f, dpr, ink, ring)
    : state.marks !== "none" ? drawMarks(ctx, p, crop, f, dpr, cssW, ink, ring) : null;
  // Ciudades: en los mosaicos exportados no se dibujan y en el mosaico en pantalla los puntos son más pequeños
  const cityK = mosaicOn() ? 0.55 : 1;
  if (!p.noCities) for (const [lon, lat] of CITIES) {
    const [x, y] = to(lon, lat);
    if (x < 0 || y < 0 || x > W || y > H) continue;
    ctx.beginPath(); ctx.arc(x, y, 5.5 * cityK * dpr, 0, 7); ctx.fillStyle = ring; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 3.5 * cityK * dpr, 0, 7); ctx.fillStyle = `rgb(${ink})`; ctx.fill();
  }

  // Mosaico: solo una etiqueta mínima en cada recuadro («06Z Mar»); el título y la leyenda son comunes
  if (mosaicOn() && state.meta?.a?.tileLabel) {
    const txt = state.meta.a.tileLabel, fs = 15 * dpr;
    ctx.font = `600 ${fs}px system-ui, sans-serif`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    const tw = ctx.measureText(txt).width, pad = 7 * dpr;
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, tw + 2 * pad, fs + 2 * pad); ctx.fillStyle = "#fff"; ctx.fillText(txt, pad, (fs + 2 * pad) / 2 + 1);
    p.caption.innerHTML = ""; p.legend.innerHTML = "";
    return;
  }
  // Título y leyenda
  const meta = state.meta[p.kind] ?? { run: "", fc: "" };
  const ft = filterText(), et = elevText();
  const flt = [ft && `${p.kind === "diff" ? "valor en alguna salida" : cfg.comp === "frost" ? "temperatura" : cfg.comp === "ceiling" ? "techo" : cfg.comp === "windgust" ? "racha" : cfg.comp === "snowlevel" ? "cota" : cfg.comp === "storms" ? "CAPE" : "valor"} ${ft}`, et].filter(Boolean).join(" · ");
  // línea 1: salida (o "última − anterior"); línea 2: alcance y fecha del pronóstico; línea 3 (reservada): filtros
  // nombre de la variable en grande (y, con una sola variable, qué mapa es: última salida, anterior, diferencia); modelo y salida; alcance y fecha
  const kindTxt = state.dual || cfg.static ? "" : panelName(p.kind), runTxt = meta.run.startsWith("UKV") ? meta.run : `UKV 2 km · ${meta.run}`;
  p.caption.innerHTML = `<span class="cap-t"><span class="vt">${cfg.label}</span>${kindTxt ? `<span class="kd">${kindTxt}</span>` : ""}</span>` +
    `<span class="run">${runTxt}</span><span class="fc">${meta.fc || "&nbsp;"}</span>` +
    // línea reservada aunque no haya filtro: así activarlo o quitarlo no desplaza los mapas
    `<span class="flt">${flt ? `${state.cfg.kind === "composite" ? "resaltado" : "solo"}: ${flt}` : ""}</span>`;
  drawLegend(p, cfg, L, img);
  for (const t of [gridNote, contourNote, marksNote]) if (t) { const n = document.createElement("span"); n.className = "note"; n.textContent = t; p.legend.append(n); }
}

// ---------- Mapa compuesto: nubes, lluvia y nieve ----------
// Fondo oscuro: mar negro y tierra un poco más clara; nubes en grises (bajas claras, medias, altas oscuras; las bajas tapan a las medias y estas a las altas);
// lluvia (tipo radar, escala logarítmica 0,1–16 mm/h, hasta rojo oscuro) y nieve (rosas hasta violeta, 0,1–8 mm/h) más opacas cuanto más intensas,
// con un contorno oscuro (lluvia) o blanco (nieve) para que se vean sobre las nubes y no se confundan entre sí.
const RAIN_STOPS = ["#6fb7e8", "#3f7fe0", "#2e9e4f", "#9ed23a", "#f2e22e", "#f2902f", "#d8261d", "#8b1010"], RAIN_RANGE = [0.1, 16];
const SNOW_STOPS = ["#ffe3ee", "#ffb3cf", "#ff6aa2", "#d6247b", "#7a1a8c", "#3d1580"], SNOW_RANGE = [0.1, 8];
let compLuts;
function compositeImage(L) { return L.comp === "frost" ? frostImage(L) : L.comp === "ceiling" ? ceilingImage(L) : L.comp === "storms" ? stormsImage(L) : L.comp === "snowlevel" ? snowLevelImage(L) : L.comp === "windgust" ? windGustImage(L) : cloudRainImage(L); }
// Suelo (tierra/mar, con algo de relieve en tierra) común a los compuestos nuevos; devuelve [r,g,b] de la celda k.
function baseColor(light) {
  const land = state.land, orog = state.orog;
  const sea = light ? [216, 227, 238] : [8, 14, 24], lo = light ? [241, 236, 224] : [40, 42, 46], hi = light ? [205, 194, 172] : [96, 98, 102];
  return k => {
    if (!land || land[k] < 0.5) return sea;
    const t = orog ? Math.min(1, Math.max(0, orog[k] / 800)) : 0;
    return [lo[0] + (hi[0] - lo[0]) * t, lo[1] + (hi[1] - lo[1]) * t, lo[2] + (hi[2] - lo[2]) * t];
  };
}
const SNOWCOVER = { dark: [222, 236, 252], light: [86, 138, 214] }, DEPTH_MIN = 1, DEPTH_MAX = 100; // nieve en el suelo (mm de agua equivalente)
const SNOWTINT = { dark: [150, 205, 255], light: [120, 175, 230] };
function snowLevelImage(L) {
  compLuts ??= { rain: lut(RAIN_STOPS), snow: lut(SNOW_STOPS) };
  const { nx, ny } = L.grid, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, land = state.land, light = state.cfg?.style === "light";
  const base = baseColor(light), tint = SNOWTINT[light ? "light" : "dark"], fm = filterMatcher();
  const lutIdx = (v, [lo, hi]) => Math.round(255 * Math.log(Math.min(hi, Math.max(lo, v)) / lo) / Math.log(hi / lo)) * 4;
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const [br, bg, bb] = base(k); let R = br, G = bg, B = bb;
      if (land && land[k] >= 0.5 && L.agl[k] <= 0) { const a = 0.38; R = R * (1 - a) + tint[0] * a; G = G * (1 - a) + tint[1] * a; B = B * (1 - a) + tint[2] * a; } // suelo bajo 0 °C de bulbo húmedo
      const dv = L.depth[k];
      if (dv >= DEPTH_MIN && (!land || land[k] >= 0.5)) { const t = Math.min(1, Math.log(dv / DEPTH_MIN) / Math.log(DEPTH_MAX / DEPTH_MIN)), a = 0.22 + 0.6 * t, c = SNOWCOVER[light ? "light" : "dark"]; R = R * (1 - a) + c[0] * a; G = G * (1 - a) + c[1] * a; B = B * (1 - a) + c[2] * a; } // nieve acumulada en el suelo
      for (const [v, lutArr, range] of [[L.rain[k], compLuts.rain, RAIN_RANGE], [L.snow[k], compLuts.snow, SNOW_RANGE]]) {
        if (!(v >= 0.1)) continue;
        const t = lutIdx(v, range), al = Math.min(0.97, Math.max(0.6, 0.6 + v / 3));
        R = R * (1 - al) + lutArr[t] * al; G = G * (1 - al) + lutArr[t + 1] * al; B = B * (1 - al) + lutArr[t + 2] * al;
      }
      if (fm && !fm(L.fv[k])) { const d = DIM; R = R * (1 - d) + br * d; G = G * (1 - d) + bg * d; B = B * (1 - d) + bb * d; } // el filtro atenúa lo que no cumple
      const o = (r * nx + i) * 4; px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas"); off.width = nx; off.height = ny; off.getContext("2d").putImageData(img, 0, 0);
  return off;
}
// Helada por radiación: cielo despejado y viento flojo. 1 = condiciones plenamente radiativas, 0 = nubes o viento lo impiden.
const radFactor = (cloud, mph) => Math.min(1, Math.max(0, (0.65 - cloud) / 0.4)) * Math.min(1, Math.max(0, (13 - mph) / 7.5));
const FROST_STOPS = ["#e8f4ff", "#a9d6f5", "#62a8e8", "#3a6fd8", "#5b3fc4", "#8a1fa3", "#c2185b"], FROST_RANGE = [-12, 4], FROST_RAD = 0.5; // °C; rad ≥ FROST_RAD cuenta como helada radiativa
function frostImage(L) {
  compLuts ??= { rain: lut(RAIN_STOPS), snow: lut(SNOW_STOPS) };
  compLuts.frost ??= lut(FROST_STOPS);
  const { nx, ny } = L.grid, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, light = state.cfg?.style === "light", base = baseColor(light), fm = filterMatcher(), [lo, hi] = FROST_RANGE;
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const [br, bg, bb] = base(k); let R = br, G = bg, B = bb; const t = L.temp[k];
      if (t < hi) {
        // el color es la temperatura (más frío = más oscuro/violeta); la opacidad, lo radiativo que es (cielo despejado y calma)
        const q = Math.round(255 * Math.min(1, (hi - t) / (hi - lo))) * 4, al = 0.4 + 0.52 * L.rad[k], c = compLuts.frost;
        R = R * (1 - al) + c[q] * al; G = G * (1 - al) + c[q + 1] * al; B = B * (1 - al) + c[q + 2] * al;
      }
      if (fm && !fm(L.fv[k])) { const d = DIM; R = R * (1 - d) + br * d; G = G * (1 - d) + bg * d; B = B * (1 - d) + bb * d; }
      const o = (r * nx + i) * 4; px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas"); off.width = nx; off.height = ny; off.getContext("2d").putImageData(img, 0, 0);
  return off;
}
const CEIL_NONE = 99999; // pies: sin nubes de 2,5 octas o más
const CEIL_CATS = [[200, [216, 27, 96], "< 200 ft"], [500, [229, 57, 53], "200–500 ft"], [1000, [251, 140, 0], "500–1000 ft"], [2500, [66, 133, 244], "1000–2500 ft"]]; // categorías de techo (pies sobre el suelo)
const FOG_CATS = [[200, 0.92, "< 200 m"], [1000, 0.7, "200–1000 m"], [5000, 0.28, "1–5 km"]]; // visibilidad (m) y opacidad del velo de niebla
function ceilingImage(L) {
  const { nx, ny } = L.grid, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, light = state.cfg?.style === "light", base = baseColor(light), fm = filterMatcher();
  const fog = light ? [92, 54, 140] : [236, 240, 250];
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const [br, bg, bb] = base(k); let R = br, G = bg, B = bb;
      const c = L.ceil[k];
      for (const [lim, col] of CEIL_CATS) if (c < lim) { const al = 0.82; R = R * (1 - al) + col[0] * al; G = G * (1 - al) + col[1] * al; B = B * (1 - al) + col[2] * al; break; }
      if (fm && !fm(L.fv[k])) { const d = DIM; R = R * (1 - d) + br * d; G = G * (1 - d) + bg * d; B = B * (1 - d) + bb * d; } // el filtro atenúa el techo que no cumple
      const v = L.vis[k];
      for (const [lim, al] of FOG_CATS) if (v < lim) { R = R * (1 - al) + fog[0] * al; G = G * (1 - al) + fog[1] * al; B = B * (1 - al) + fog[2] * al; break; }
      const o = (r * nx + i) * 4; px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas"); off.width = nx; off.height = ny; off.getContext("2d").putImageData(img, 0, 0);
  return off;
}
const CAPE_STOPS = ["#fff3a8", "#ffd54a", "#ff9f1c", "#f2541b", "#d1144a", "#8e24aa", "#4a148c"], CAPE_RANGE = [100, 2500], STORM_RAIN_MIN = 1, HAIL_MIN = 0.2;
const capeT = v => Math.sqrt(Math.min(1, Math.max(0, (v - CAPE_RANGE[0]) / (CAPE_RANGE[1] - CAPE_RANGE[0])))); // escala de raíz cuadrada: separa mejor los valores bajos
function stormsImage(L) {
  compLuts ??= { rain: lut(RAIN_STOPS), snow: lut(SNOW_STOPS) };
  compLuts.cape ??= lut(CAPE_STOPS);
  const { nx, ny } = L.grid, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, light = state.cfg?.style === "light", base = baseColor(light), fm = filterMatcher();
  const rl = Math.log(16 / STORM_RAIN_MIN);
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const [br, bg, bb] = base(k); let R = br, G = bg, B = bb; const cv = L.cape[k];
      if (cv >= CAPE_RANGE[0]) {
        const t = capeT(cv), q = Math.round(255 * t) * 4, al = 0.3 + 0.55 * t;
        R = R * (1 - al) + compLuts.cape[q] * al; G = G * (1 - al) + compLuts.cape[q + 1] * al; B = B * (1 - al) + compLuts.cape[q + 2] * al;
      }
      if (fm && !fm(L.fv[k])) { const d = DIM; R = R * (1 - d) + br * d; G = G * (1 - d) + bg * d; B = B * (1 - d) + bb * d; } // el filtro atenúa el CAPE que no cumple
      const rv = L.rain[k];
      if (rv >= STORM_RAIN_MIN) {
        const q = Math.round(255 * Math.log(Math.min(16, rv) / STORM_RAIN_MIN) / rl) * 4, al = 0.78;
        R = R * (1 - al) + compLuts.rain[q] * al; G = G * (1 - al) + compLuts.rain[q + 1] * al; B = B * (1 - al) + compLuts.rain[q + 2] * al;
      }
      if (L.hail[k] >= HAIL_MIN) { const al = 0.9, h = light ? [20, 150, 190] : [200, 250, 255]; R = R * (1 - al) + h[0] * al; G = G * (1 - al) + h[1] * al; B = B * (1 - al) + h[2] * al; }
      const o = (r * nx + i) * 4; px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas"); off.width = nx; off.height = ny; off.getContext("2d").putImageData(img, 0, 0);
  return off;
}
// Rayos: un símbolo de rayo en cada celda con destellos en la hora previa (tamaño según la zona visible y la densidad de destellos).
function drawLightning(ctx, crop, f, dpr, light) {
  const L = state.layers, g = L.grid, em = state.cellMask, W = crop.sw * f, H = crop.sh * f;
  ctx.lineJoin = "round";
  for (const k of L.flashCells) {
    if (em && !em[k]) continue;
    const i = k % g.nx, j = (k / g.nx) | 0, x = (i + 0.5 - crop.sx) * f, y = (g.ny - 1 - j + 0.5 - crop.sy) * f;
    if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
    const s = Math.min(14, Math.max(8, f / dpr * 1.3)) * dpr * (1 + Math.min(0.6, L.flash[k] / 3));
    ctx.beginPath(); // rayo: polígono en zigzag centrado en (x, y)
    ctx.moveTo(x + 0.15 * s, y - s); ctx.lineTo(x - 0.45 * s, y + 0.1 * s); ctx.lineTo(x - 0.02 * s, y + 0.1 * s); ctx.lineTo(x - 0.2 * s, y + s); ctx.lineTo(x + 0.5 * s, y - 0.2 * s); ctx.lineTo(x + 0.05 * s, y - 0.2 * s); ctx.closePath();
    ctx.lineWidth = 1.6 * dpr; ctx.strokeStyle = light ? "#ffffff" : "#000000"; ctx.stroke();
    ctx.fillStyle = light ? "#111418" : "#ffffff"; ctx.fill();
  }
}
const DIM = 0.8; // cuánto se atenúa (hacia el fondo) una celda que no cumple el filtro de valores
const GUST_STOPS = ["#ffe9a8", "#ffcf5c", "#f59e3a", "#e4572e", "#c42a4f", "#8a1f7a", "#4a1a80"], GUST_RANGE = [15, 80];
function windGustImage(L) {
  compLuts ??= { rain: lut(RAIN_STOPS), snow: lut(SNOW_STOPS) };
  compLuts.gust ??= lut(GUST_STOPS);
  const { nx, ny } = L.grid, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, light = state.cfg?.style === "light", base = baseColor(light), [glo, ghi] = GUST_RANGE, fm = filterMatcher();
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const [br, bg, bb] = base(k); let R = br, G = bg, B = bb; const v = L.gust[k];
      if (v >= glo) {
        const t = Math.round(255 * Math.min(1, (v - glo) / (ghi - glo))) * 4, al = Math.min(0.92, 0.45 + (v - glo) / 60);
        R = R * (1 - al) + compLuts.gust[t] * al; G = G * (1 - al) + compLuts.gust[t + 1] * al; B = B * (1 - al) + compLuts.gust[t + 2] * al;
      }
      if (fm && !fm(L.fv[k])) { const d = DIM; R = R * (1 - d) + br * d; G = G * (1 - d) + bg * d; B = B * (1 - d) + bb * d; }
      const o = (r * nx + i) * 4; px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  const off = document.createElement("canvas"); off.width = nx; off.height = ny; off.getContext("2d").putImageData(img, 0, 0);
  return off;
}
function cloudRainImage(L) {
  compLuts ??= { rain: lut(RAIN_STOPS), snow: lut(SNOW_STOPS) };
  const { nx, ny } = L.grid, n = nx * ny, img = new ImageData(nx, ny), px = img.data, em = state.cellMask, land = state.land;
  const lutIdx = (v, [lo, hi]) => Math.round(255 * Math.log(Math.min(hi, Math.max(lo, v)) / lo) / Math.log(hi / lo)) * 4;
  const cl = a => Math.pow(Math.min(1, Math.max(0, a)), 1.35); // realza lo espeso
  const light = state.cfg?.style === "light";
  // oscuro: mar negro, tierra gris muy oscuro, nubes en grises (altas oscuras, bajas claras); claro: mar azul grisáceo, tierra crema, nubes en grises que oscurecen con el espesor
  const baseSea = light ? [216, 227, 238] : [0, 0, 0], baseLand = light ? [241, 236, 224] : [33, 33, 33];
  const cloudLayers = light ? [[L.high, [124, 130, 139], 0.75], [L.mid, [138, 144, 153], 0.7], [L.low, [163, 169, 177], 0.6]]
    : [[L.high, [61, 61, 61], 1], [L.mid, [90, 90, 90], 1], [L.low, [117, 117, 117], 1]];
  const overlay = (k, v, lutArr, range, ring) => { // devuelve [r,g,b,alpha] de la precipitación en la celda, o null
    if (!(v >= 0.1)) return null;
    const t = lutIdx(v, range), al = Math.min(0.97, Math.max(0.6, 0.6 + v / 3));
    return [lutArr[t], lutArr[t + 1], lutArr[t + 2], al];
  };
  const wet = (arr, i) => arr[i] >= 0.1;
  for (let r = 0; r < ny; r++) {
    const j = ny - 1 - r;
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (em && !em[k]) continue;
      const bc = land ? (land[k] >= 0.5 ? baseLand : baseSea) : baseSea; // tierra algo distinta del mar
      let R = bc[0], G = bc[1], B = bc[2];
      for (const [fld, tone, al] of cloudLayers) { const a = cl(fld[k]) * al; R = R * (1 - a) + tone[0] * a; G = G * (1 - a) + tone[1] * a; B = B * (1 - a) + tone[2] * a; }
      const o = (r * nx + i) * 4;
      const rainV = L.rain[k], snowV = L.snow[k];
      for (const [v, lutArr, range] of [[rainV, compLuts.rain, RAIN_RANGE], [snowV, compLuts.snow, SNOW_RANGE]]) {
        const c = overlay(k, v, lutArr, range);
        if (c) { R = R * (1 - c[3]) + c[0] * c[3]; G = G * (1 - c[3]) + c[1] * c[3]; B = B * (1 - c[3]) + c[2] * c[3]; }
        else if (v < 0.1) continue;
      }
      px[o] = R; px[o + 1] = G; px[o + 2] = B; px[o + 3] = 255;
    }
  }
  // contorno de la precipitación: una celda por fuera (oscuro para la lluvia, blanco para la nieve)
  const ringPass = (arr, col) => {
    for (let r = 1; r < ny - 1; r++) for (let i = 1; i < nx - 1; i++) {
      const k = (ny - 1 - r) * nx + i;
      if (wet(arr, k)) continue;
      if (wet(arr, k + 1) || wet(arr, k - 1) || wet(arr, k + nx) || wet(arr, k - nx)) {
        const o = (r * nx + i) * 4; if (px[o + 3] === 0) continue;
        for (let c = 0; c < 3; c++) px[o + c] = px[o + c] * 0.3 + col[c] * 0.7;
      }
    }
  };
  ringPass(L.rain, light ? [42, 53, 68] : [5, 8, 12]); ringPass(L.snow, [255, 255, 255]);
  const off = document.createElement("canvas"); off.width = nx; off.height = ny;
  off.getContext("2d").putImageData(img, 0, 0);
  return off;
}

// Valores de las isobaras en los bordes izquierdo e inferior de la vista (como en un mapa sinóptico).
function drawEdgeLabels(ctx, cd, g, crop, f, dpr, light) {
  const data = cd.data; if (!data) return;
  const W = crop.sw * f, H = crop.sh * f;
  ctx.font = `700 ${11 * dpr}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const put = (txt, x, y, rot) => {
    ctx.save(); ctx.translate(x, y); if (rot) ctx.rotate(-Math.PI / 2);
    ctx.lineWidth = 3.4 * dpr; ctx.strokeStyle = light ? "rgba(255,255,255,0.9)" : "rgba(0,0,0,0.85)"; ctx.strokeText(txt, 0, 0); ctx.fillStyle = light ? "#1d2733" : "#fff"; ctx.fillText(txt, 0, 0); ctx.restore();
  };
  const last = []; const near = (v) => last.some(q => Math.abs(q - v) < 26 * dpr);
  const iL = Math.min(g.nx - 1, Math.max(0, Math.round(crop.sx + 1.5)));
  for (let r = Math.floor(crop.sy); r < crop.sy + crop.sh - 1; r++) { // borde izquierdo: cruces entre filas consecutivas
    if (r < 0 || r + 1 >= g.ny) continue;
    const v0 = data[(g.ny - 1 - r) * g.nx + iL], v1 = data[(g.ny - 2 - r) * g.nx + iL];
    for (const lev of cd.levels) if ((v0 - lev) * (v1 - lev) < 0) {
      const y = (r + (lev - v0) / (v1 - v0) + 0.5 - crop.sy) * f, x = (iL + 0.5 - crop.sx) * f;
      if (y < 0.05 * H || y > 0.95 * H || near(y)) continue; last.push(y); put(String(lev), x + 9 * dpr, y, true);
    }
  }
  last.length = 0;
  const rB = Math.min(g.ny - 1, Math.max(0, Math.round(crop.sy + crop.sh - 2.5))), jB = g.ny - 1 - rB;
  for (let i = Math.floor(crop.sx); i < crop.sx + crop.sw - 1; i++) { // borde inferior
    if (i < 0 || i + 1 >= g.nx) continue;
    const v0 = data[jB * g.nx + i], v1 = data[jB * g.nx + i + 1];
    for (const lev of cd.levels) if ((v0 - lev) * (v1 - lev) < 0) {
      const x = (i + (lev - v0) / (v1 - v0) + 0.5 - crop.sx) * f, y = (rB + 0.5 - crop.sy) * f;
      if (x < 0.06 * W || x > 0.96 * W || near(x)) continue; last.push(x); put(String(lev), x, y - 9 * dpr, false);
    }
  }
}

// De dónde salen las isolíneas: de otra variable (state.ov) o de la propia del mapa; null si no tiene equidistancia definida.
const SNOWLEVEL_CFG = { ...VARIABLES.snowline, contour: { step: 200, major: 2, smooth: 8, minSegs: 80, range: [200, 2000] }, minValue: undefined, maxValue: undefined };
function contourSource() {
  if (state.layers?.kind === "composite") {
    const L = state.layers;
    if (L.comp === "storms" || L.comp === "ceiling" || L.comp === "frost") return null; // sin isolíneas propias
    if (L.comp === "snowlevel") return { cfg: SNOWLEVEL_CFG, layers: { grid: L.grid, a: L.cota, b: L.cota }, cache: state.contourCache, overlay: false, comp: true, note: "Cota de nieve (0 °C de bulbo húmedo) cada 200 m" }; // líneas de la cota, propias del compuesto
    return { cfg: VARIABLES.pmsl, layers: { grid: L.grid, a: L.pm, b: L.pm }, cache: state.contourCache, overlay: false, comp: true, edge: true }; // isobaras propias del compuesto
  }
  if (state.ov && overlayCfg()) return state.ov.cfg.contour ? { cfg: state.ov.cfg, layers: state.ov.layers, cache: state.ov.contourCache, overlay: true } : null;
  return state.cfg.contour ? { cfg: state.cfg, layers: state.layers, cache: state.contourCache, overlay: false } : null;
}

// Isolíneas del campo de la salida mostrada (en la diferencia, las de la última salida). Se calculan una vez por campo
// (suavizadas y a resolución de malla) y al dibujar solo se filtran por zona, altitud/superficie y valor.
function contourData(src, cs) {
  const { cfg, layers: L, cache } = cs;
  if (cache[src]) return cache[src];
  const g = L.grid, { step } = cfg.contour;
  const [rlo, rhi] = cfg.contour.range ?? cfg.range; // por defecto, el rango de color
  const lo = Math.max(rlo, cfg.minValue ?? -Infinity), hi = Math.min(rhi, cfg.maxValue ?? Infinity);
  const levels = contourLevels(lo, hi, step);
  let data = L[src] ?? L.a;
  if (!cfg.static) for (let n = 0; n < (cfg.contour.smooth ?? 1); n++) data = smoothField(data, g.nx, g.ny);
  return (cache[src] = { levels, segs: buildContours(data, g.nx, g.ny, levels, cfg.contour.minSegs), vals: L[src] ?? L.a, data });
}

function drawContours(ctx, p, crop, f, dpr, ink, ring, cs) {
  const L = state.layers, g = L.grid, { cfg, overlay } = cs, { step, major } = cfg.contour;
  const src = p.kind === "b" ? "b" : "a", cd = contourData(src, cs);
  const m = cs.comp ? null : filterMatcher(), em = state.cellMask;
  // el filtro de valores es el del mapa: las isolíneas (también las de otra variable) solo donde el mapa se pinta por el filtro
  const mine = p.kind === "b" ? L.b : L.a, other = p.kind === "diff" ? L.b : null;
  const ok = k => (!em || em[k] === 1) && (!m || m(mine[k]) || (other && m(other[k])));
  const X = i => (i + 0.5 - crop.sx) * f, Y = j => (g.ny - 1 - j + 0.5 - crop.sy) * f;
  const W = crop.sw * f, H = crop.sh * f, vd = cfg.viewDecimals ?? cfg.decimals, labels = [], majors = [];
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const [lev, a] of cd.segs) {
    const isMajor = Math.abs(Math.round(lev / step) % major) === 0;
    const path = new Path2D();
    for (let q = 0; q < a.length; q += 5) {
      if (!ok(a[q + 4])) continue;
      const x1 = X(a[q]), y1 = Y(a[q + 1]), x2 = X(a[q + 2]), y2 = Y(a[q + 3]);
      if ((x1 < 0 && x2 < 0) || (y1 < 0 && y2 < 0) || (x1 > W && x2 > W) || (y1 > H && y2 > H)) continue;
      path.moveTo(x1, y1); path.lineTo(x2, y2);
      if (isMajor && !cs.edge && x1 > 24 * dpr && x1 < W - 24 * dpr && y1 > 12 * dpr && y1 < H - 12 * dpr) majors.push([lev, (x1 + x2) / 2, (y1 + y2) / 2]);
    }
    ctx.strokeStyle = ring; ctx.globalAlpha = 0.45; ctx.lineWidth = (isMajor ? 3.4 : 2.4) * dpr; ctx.stroke(path);
    ctx.globalAlpha = 0.9; ctx.strokeStyle = `rgb(${ink})`; ctx.lineWidth = (isMajor ? 1.8 : 0.9) * dpr; ctx.stroke(path);
  }
  ctx.globalAlpha = 1;
  // etiquetas de las líneas principales: separadas al menos ~150 px de pantalla entre sí
  const gap = 150 * dpr;
  ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (let q = 0; q < majors.length; q++) {
    const [lev, x, y] = majors[q];
    if (labels.some(l => Math.hypot(l[0] - x, l[1] - y) < gap)) continue;
    labels.push([x, y]);
    const txt = String(Number(lev.toFixed(vd)));
    ctx.lineWidth = 3.2 * dpr; ctx.strokeStyle = ring; ctx.strokeText(txt, x, y);
    ctx.fillStyle = `rgb(${ink})`; ctx.fillText(txt, x, y);
  }
  if (cs.edge) { drawEdgeLabels(ctx, cd, g, crop, f, dpr, state.cfg.style === "light"); return `Isobaras cada ${step} hPa`; }
  if (cs.note) return cs.note;
  return `Isolíneas${overlay ? ` de ${cfg.label}` : ""} cada ${step} ${cfg.viewUnit ?? cfg.unit}${p.kind === "diff" ? " (de la última salida)" : ""}`;
}

// ---------- Ámbito (estadísticas y marcas) ----------
const SCOPES = { view: "Zona visible", uk: "Reino Unido e Irlanda", ukonly: "Solo Reino Unido (fronteras)", grid: "Dominio completo del modelo" };
const viewKey = () => state.view ? [state.view.sx, state.view.sy, state.view.sw, state.view.sh].map(v => Math.round(v * 10) / 10).join(",") : "";
const scopeLabel = () => state.scope === "view" ? `zona visible (${state.view ? "zoom libre" : REGIONS[state.region].label})` : SCOPES[state.scope];
// Máscara 0/1 de las celdas del ámbito (null = todo el dominio) y su nº de celdas.
// El contorno del Reino Unido se rasteriza sobre la malla (un lienzo del tamaño de la malla): una celda es del UK si el contorno cubre más de la mitad.
function ukOutlineMask(g) {
  const cv = document.createElement("canvas"); cv.width = g.nx; cv.height = g.ny;
  const ctx = cv.getContext("2d", { willReadFrequently: true }), path = new Path2D();
  for (const ring of ukRings) {
    ring.forEach(([lon, lat], k) => { const [x, y] = toImagePx(g, lon, lat); k ? path.lineTo(x, y) : path.moveTo(x, y); });
    path.closePath();
  }
  ctx.fillStyle = "#000"; ctx.fill(path);
  const px = ctx.getImageData(0, 0, g.nx, g.ny).data, mask = new Uint8Array(g.nx * g.ny);
  let count = 0;
  for (let r = 0; r < g.ny; r++) for (let i = 0; i < g.nx; i++) {
    if (px[(r * g.nx + i) * 4 + 3] >= 128) { mask[(g.ny - 1 - r) * g.nx + i] = 1; count++; }
  }
  return { mask, count };
}

function scopeMask() {
  const g = state.layers.grid, regionId = state.scope === "view" ? state.region : state.scope === "uk" ? "uk" : "grid";
  const zoomed = state.scope === "view" && !!state.view;
  const key = (state.scope === "ukonly" ? "ukonly" : regionId) + "|" + g.nx + (zoomed ? "|" + viewKey() : "");
  if (state.scopeMaskCache?.key === key) return state.scopeMaskCache;
  if (state.scope === "ukonly") return (state.scopeMaskCache = { key, ...ukOutlineMask(g) });
  let mask = null, count = g.nx * g.ny;
  if (REGIONS[regionId].box || zoomed) {
    const c = getCrop(g, regionId, state.scope === "view");
    mask = new Uint8Array(g.nx * g.ny); count = 0;
    for (let j = 0; j < g.ny; j++) {
      const y = g.ny - 1 - j + 0.5;
      if (y < c.sy || y >= c.sy + c.sh) continue;
      for (let i = 0; i < g.nx; i++) { const x = i + 0.5; if (x >= c.sx && x < c.sx + c.sw) { mask[j * g.nx + i] = 1; count++; } }
    }
  }
  return (state.scopeMaskCache = { key, mask, count });
}
const inverseLaea = makeLaeaInverse();
function cellLonLat(g, k) {
  const [lon, lat] = inverseLaea(g.x0 + (k % g.nx) * g.dx, g.y0 + Math.floor(k / g.nx) * g.dy);
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : (EN ? "W" : "O")}`;
}

// ¿Se pinta (y cuenta para las marcas) la celda k del mapa `kind`? Misma regla que el dibujo, más el ámbito.
function markOk(kind, L, cfg, sc, m, em) {
  const vals = kind === "a" ? L.a : kind === "b" ? L.b : L.diff, mv = cfg.minValue ?? null, xv = cfg.maxValue ?? null;
  return k => {
    const v = vals[k];
    if (!Number.isFinite(v) || (sc && !sc[k]) || (em && !em[k])) return false;
    if (kind === "diff") {
      if (mv != null && L.a[k] < mv && L.b[k] < mv) return false;
      if (xv != null && L.a[k] > xv && L.b[k] > xv) return false;
      return !m || m(L.a[k]) || m(L.b[k]);
    }
    if ((mv != null && v < mv) || (xv != null && v > xv)) return false;
    return !m || m(v);
  };
}

// Los n mayores (dir 1) o menores (dir −1) valores, separados al menos `R` celdas entre sí.
function findPeaks(vals, ok, g, n, dir, R) {
  const cand = [];
  for (let k = 0; k < vals.length; k++) if (ok(k)) cand.push(k);
  const ex = new Uint8Array(vals.length), out = [];
  for (let q = 0; q < n; q++) {
    let best = -1, bv = -Infinity;
    for (const k of cand) { if (!ex[k] && vals[k] * dir > bv) { bv = vals[k] * dir; best = k; } }
    if (best < 0) break;
    out.push({ k: best, v: vals[best], dir });
    const bi = best % g.nx, bj = Math.floor(best / g.nx);
    for (let j = Math.max(0, bj - R); j <= Math.min(g.ny - 1, bj + R); j++) for (let i = Math.max(0, bi - R); i <= Math.min(g.nx - 1, bi + R); i++) ex[j * g.nx + i] = 1;
  }
  return out;
}

// Marcas de valores sobre el mapa: máximo y mínimo, picos del filtro o rejilla de números.
function drawMarks(ctx, p, crop, f, dpr, cssW, ink, ring) {
  const L = state.layers, g = L.grid, cfg = state.cfg, kind = p.kind;
  const vals = kind === "a" ? L.a : kind === "b" ? L.b : L.diff;
  const m = filterMatcher(), em = state.cellMask, { mask: sc } = scopeMask(), ok = markOk(kind, L, cfg, sc, m, em);
  const X = i => (i + 0.5 - crop.sx) * f, Y = j => (g.ny - 1 - j + 0.5 - crop.sy) * f, W = crop.sw * f, H = crop.sh * f;
  const vd = kind === "diff" ? cfg.decimals + 1 : (cfg.viewDecimals ?? cfg.decimals), unit = kind === "diff" ? cfg.unit : (cfg.viewUnit ?? cfg.unit);
  const fmt = v => kind === "diff" ? signed(v, vd) : fixed(v, vd);
  ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const text = (t, x, y, align, size = 11) => {
    ctx.font = `600 ${size * dpr}px system-ui, sans-serif`; ctx.textAlign = align;
    ctx.lineWidth = 3.2 * dpr; ctx.strokeStyle = ring; ctx.strokeText(t, x, y);
    ctx.fillStyle = `rgb(${ink})`; ctx.fillText(t, x, y);
  };
  if (state.marks === "grid") {
    const step = Math.max(1, Math.round((kind === "diff" ? 60 : 46) / (cssW / crop.sw))); // la diferencia lleva signo y un decimal más: más espacio
    let drawn = 0;
    for (let r = Math.ceil(crop.sy / step) * step; r < crop.sy + crop.sh && drawn < 2500; r += step) {
      for (let i = Math.ceil(crop.sx / step) * step; i < crop.sx + crop.sw; i += step) {
        const j = g.ny - 1 - r, k = j * g.nx + i;
        if (j < 0 || i >= g.nx || !ok(k)) continue;
        text(fmt(vals[k]), X(i), Y(j), "center", 10); drawn++;
      }
    }
    return `Valores de la malla cada ~${Math.round(step * 2)} km`;
  }
  // máximo y mínimo (1 de cada) o picos (8 con el filtro «mayor que» / «menor que», 5 de cada con otro): se calculan una vez
  const ft = state.filter.op, extremes = state.marks === "extremes";
  const key = [kind, state.marks, state.scope, state.scope === "view" ? state.region + viewKey() : "", filterText(), elevText(), state.surface].join("|");
  if (!state.marksCache[key]) {
    const n = extremes ? 1 : ft === "gt" || ft === "lt" ? 8 : 5, R = extremes ? 0 : 25, peaks = [];
    if (extremes || ft !== "lt") peaks.push(...findPeaks(vals, ok, g, n, 1, R));
    if (extremes || ft !== "gt") peaks.push(...findPeaks(vals, ok, g, n, -1, R));
    state.marksCache[key] = peaks;
  }
  for (const pk of state.marksCache[key]) {
    const x = X(pk.k % g.nx), y = Y(Math.floor(pk.k / g.nx));
    if (x < 0 || y < 0 || x > W || y > H) continue;
    ctx.beginPath(); ctx.arc(x, y, 6 * dpr, 0, 7); ctx.fillStyle = ring; ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 4 * dpr, 0, 7); ctx.fillStyle = pk.dir > 0 ? "#d7301f" : "#2166ac"; ctx.fill();
    const right = x < W - 70 * dpr;
    text(`${pk.dir > 0 ? "▲" : "▼"} ${fmt(pk.v)}${extremes ? " " + unit : ""}`, x + (right ? 9 : -9) * dpr, y - 9 * dpr, right ? "left" : "right");
  }
  return extremes ? `Máximo y mínimo del ámbito: ${scopeLabel()}` : `Picos separados ≥ 50 km (ámbito: ${scopeLabel()})`;
}

// ---------- Altas y bajas de presión ----------
// Extremos locales de la presión a nivel del mar: el campo se suaviza y un punto es una alta (baja) si es el máximo (mínimo) de su
// entorno de ~180 km y lo supera en al menos 2 hPa; entre dos extremos del mismo tipo más cerca que ese radio se queda el más fuerte.
function findHighLow(vals, g) {
  let data = vals;
  for (let n = 0; n < 4; n++) data = smoothField(data, g.nx, g.ny);
  const step = 6, R = 90, Rc = R / step, edge = 30, minAmp = 2; // en celdas de 2 km; minAmp en hPa
  const ncx = Math.floor((g.nx - 2 * edge) / step), ncy = Math.floor((g.ny - 2 * edge) / step), C = new Float32Array(ncx * ncy);
  for (let cj = 0; cj < ncy; cj++) for (let ci = 0; ci < ncx; ci++) C[cj * ncx + ci] = data[(edge + cj * step) * g.nx + edge + ci * step];
  const found = [];
  for (let cj = 0; cj < ncy; cj++) {
    for (let ci = 0; ci < ncx; ci++) {
      const v = C[cj * ncx + ci];
      if (!Number.isFinite(v)) continue;
      let isMax = true, isMin = true, lo = Infinity, hi = -Infinity;
      for (let dj = Math.max(0, cj - Rc); dj <= Math.min(ncy - 1, cj + Rc) && (isMax || isMin); dj++) {
        for (let di = Math.max(0, ci - Rc); di <= Math.min(ncx - 1, ci + Rc); di++) {
          if ((di - ci) ** 2 + (dj - cj) ** 2 > Rc * Rc) continue;
          const w = C[dj * ncx + di];
          if (!Number.isFinite(w)) continue;
          if (w > v) isMax = false;
          if (w < v) isMin = false;
          if (w < lo) lo = w;
          if (w > hi) hi = w;
        }
      }
      if (isMax && v - lo >= minAmp) found.push({ i: edge + ci * step, j: edge + cj * step, v, high: true });
      else if (isMin && hi - v >= minAmp) found.push({ i: edge + ci * step, j: edge + cj * step, v, high: false });
    }
  }
  found.sort((a, b) => (b.high ? b.v : -b.v) - (a.high ? a.v : -a.v));
  const out = [];
  for (const f of found) if (!out.some(o => o.high === f.high && Math.hypot(o.i - f.i, o.j - f.j) < R)) out.push(f);
  return out;
}

// Dibuja una «A» (alta) o una «B» (baja) con la presión en hPa en cada extremo de la zona visible.
function drawHighLow(ctx, p, crop, f, dpr, ink, ring) {
  const pm = state.pm;
  if (!pm) return null;
  const src = p.kind === "b" ? "b" : "a", g = pm.layers.grid;
  pm.cache[src] ??= findHighLow(pm.layers[src] ?? pm.layers.a, g);
  const vals = pm.layers[src] ?? pm.layers.a, vd = pm.cfg.decimals;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  const W = crop.sw * f, H = crop.sh * f;
  for (const e of pm.cache[src]) {
    const x = (e.i + 0.5 - crop.sx) * f, y = (g.ny - 1 - e.j + 0.5 - crop.sy) * f;
    if (x < 10 * dpr || y < 14 * dpr || x > W - 10 * dpr || y > H - 20 * dpr) continue;
    const color = e.high ? "#d7301f" : "#2166ac";
    ctx.font = `800 ${24 * dpr}px system-ui, sans-serif`; ctx.lineWidth = 4 * dpr; ctx.strokeStyle = ring; ctx.strokeText(e.high ? HL[0] : HL[1], x, y);
    ctx.fillStyle = color; ctx.fillText(e.high ? HL[0] : HL[1], x, y);
    ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`; ctx.lineWidth = 3.2 * dpr; ctx.strokeStyle = ring; ctx.strokeText(vals[e.j * g.nx + e.i].toFixed(0), x, y + 17 * dpr);
    ctx.fillStyle = `rgb(${ink})`; ctx.fillText(vals[e.j * g.nx + e.i].toFixed(0), x, y + 17 * dpr);
  }
  return `A / B: altas y bajas de presión (extremos locales del campo suavizado, ≥ 2 hPa sobre su entorno de ~180 km), en ${pm.cfg.unit}`;
}

// Puntos de la malla (centros de celda, cada 2 km): solo se dibujan si hay sitio (≥ 6 px por celda); si no, la leyenda pide más zoom.
function drawGridPoints(ctx, crop, f, dpr, cssW, ring, ink) {
  const cellCss = cssW / crop.sw;
  if (cellCss < 6) return "Puntos de rejilla: acerca el zoom (≥ 6 px por celda) para verlos";
  const g = state.layers.grid, r = Math.min(2.2, Math.max(1.2, cellCss / 6)) * dpr;
  ctx.fillStyle = `rgba(${ink},0.75)`; ctx.strokeStyle = ring; ctx.lineWidth = 0.8 * dpr;
  for (let rr = Math.ceil(crop.sy - 0.5); rr < crop.sy + crop.sh - 0.5; rr++) {
    for (let i = Math.ceil(crop.sx - 0.5); i < crop.sx + crop.sw - 0.5; i++) {
      if (i < 0 || rr < 0 || i >= g.nx || rr >= g.ny) continue;
      const x = (i + 0.5 - crop.sx) * f, y = (rr + 0.5 - crop.sy) * f;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    }
  }
  return "Puntos de rejilla: un punto por celda del modelo (2 km)";
}

function drawArrows(ctx, which, color, width, crop, f, dpr, cssW) {
  const L = state.layers, g = L.grid, st = arrowStyle();
  // la densidad se mide en píxeles de pantalla: al hacer zoom aparecen más flechas
  const step = Math.min(120, Math.max(2, Math.round(ARROWS.spacing / (cssW / crop.sw))));
  const key = `${which}:${step}`;
  if (!state.arrowCache.has(key)) {
    state.arrowCache.set(key, arrowField(g, which === "A" ? L.rawA : L.rawB, which === "A" ? L.dirA : L.dirB, step));
  }
  const maxLen = ARROWS.spacing * 0.95 * dpr, minLen = ARROWS.minLen * dpr;
  const path = new Path2D(), m = L.kind === "composite" ? null : filterMatcher(), vf = state.cfg.viewFactor ?? 1, em = state.cellMask; // en los compuestos el filtro solo atenúa el color
  for (const a of state.arrowCache.get(key)) {
    if (m && !m(a.s * vf)) continue;
    if (state.cfg.minValue != null && a.s * vf < state.cfg.minValue) continue;
    if (em && !em[Math.round(g.ny - a.py - 0.5) * g.nx + Math.round(a.px - 0.5)]) continue; // altitud de la celda de la flecha
    const x = (a.px - crop.sx) * f, y = (a.py - crop.sy) * f;
    if (x < -maxLen || y < -maxLen || x > crop.sw * f + maxLen || y > crop.sh * f + maxLen) continue;
    if (a.s < ARROWS.minSpeed || a.m < 1e-6) continue;
    const len = minLen + (maxLen - minLen) * Math.min(a.s / ARROWS.vref, 1);
    const ux = a.u / a.m, uy = -a.v / a.m; // el eje y del lienzo crece hacia abajo
    const hx = x + ux * len / 2, hy = y + uy * len / 2, tx = x - ux * len / 2, ty = y - uy * len / 2;
    const h = Math.min(5 * dpr, len * 0.4), ang = Math.atan2(uy, ux);
    path.moveTo(tx, ty); path.lineTo(hx, hy);
    for (const s of [-1, 1]) {
      path.moveTo(hx, hy);
      path.lineTo(hx - h * Math.cos(ang + s * 0.45), hy - h * Math.sin(ang + s * 0.45));
    }
  }
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = st.halo; ctx.lineWidth = (width + 2.4) * dpr; ctx.stroke(path);
  ctx.strokeStyle = color; ctx.lineWidth = width * dpr; ctx.stroke(path);
}

function compositeLegend(lg, cfg) {
  const bar = (stops, label, range, unit) => {
    const cv = document.createElement("canvas"); cv.width = 256; cv.height = 1;
    const id = new ImageData(256, 1), l = lut(stops);
    for (let i = 0; i < 256; i++) id.data.set(l.subarray(i * 4, i * 4 + 4), i * 4);
    cv.getContext("2d").putImageData(id, 0, 0);
    const a = document.createElement("span"), b = document.createElement("span"); b.className = "r";
    a.textContent = `${label} ${num(range[0])} ${unit}`; b.textContent = `${range[1]} ${unit}`;
    const row = document.createElement("div"); row.className = "lgrow"; row.append(cv, a, b); lg.append(row); // una fila por barra
  };
  const light = cfg.style === "light";
  const addNotes = list => { for (const t of list) { const n = document.createElement("span"); n.className = "note"; n.textContent = t; lg.append(n); } };
  if (cfg.comp === "snowlevel") {
    bar(RAIN_STOPS, "Lluvia", RAIN_RANGE, "mm/h"); bar(SNOW_STOPS, "Nieve", SNOW_RANGE, "mm/h");
    addNotes(["Escalas logarítmicas; solo se pinta desde 0,1 mm/h. Líneas azules: cota de nieve (0 °C de bulbo húmedo, m sobre el nivel del mar) cada 200 m. Tinte celeste en tierra: el suelo está por debajo de 0 °C de bulbo húmedo (nieve posible a nivel del suelo).",
      light ? "Azul sobre la tierra: nieve en el suelo (agua equivalente, desde 1 mm; más intenso cuanto más acumulada, escala logarítmica hasta 100 mm)." : "Blanco azulado sobre la tierra: nieve en el suelo (agua equivalente, desde 1 mm; más intenso cuanto más acumulada, escala logarítmica hasta 100 mm).",
      light ? "Tierra crema y mar azulado; el relieve oscurece algo la tierra." : "Mar oscuro y tierra gris, algo más clara en lo alto."]);
    return;
  }
  if (cfg.comp === "frost") {
    bar(FROST_STOPS.slice().reverse(), "Temperatura a 1,5 m", FROST_RANGE, "°C");
    addNotes(["Color: temperatura a 1,5 m, solo por debajo de 4 °C (más frío = más violeta). Opacidad: cuánto favorecen las condiciones radiativas (cielo despejado y viento flojo): opaco = despejado y en calma, tenue = nubes o viento que frenan el enfriamiento. Helada radiativa = temperatura bajo 0 °C con condiciones radiativas (favorabilidad ≥ 50 %). Es una guía del modelo a 1,5 m: la helada en el suelo puede ocurrir con 2–3 °C a 1,5 m."]);
    return;
  }
  if (cfg.comp === "ceiling") {
    const sw = (col, label, a = 0.82) => { const c = document.createElement("span"); c.className = "note"; c.textContent = `■ ${label}`; c.style.color = `rgb(${col.map(x => Math.round(x * a + (light ? 255 : 0) * (1 - a))).join(",")})`; lg.append(c); };
    for (const [, col, label] of CEIL_CATS) sw(col, `Techo ${label}`);
    const fogc = light ? [92, 54, 140] : [236, 240, 250];
    for (const [, al, label] of FOG_CATS) sw(fogc, `Visibilidad ${label}`, al);
    addNotes(["Colores: techo de nubes (base de la capa con 2,5 octas o más, en pies sobre el suelo); sin color = sin techo bajo 2500 ft. Velo de niebla: visibilidad a 1,5 m, tapa al color del techo donde es menor de 5 km (la más densa, bajo 200 m)."]);
    return;
  }
  if (cfg.comp === "storms") {
    bar(CAPE_STOPS, "CAPE", CAPE_RANGE, "J/kg"); bar(RAIN_STOPS, "Lluvia", [STORM_RAIN_MIN, 16], "mm/h");
    addNotes(["Colores: CAPE (energía convectiva disponible, la más inestable por debajo de 500 hPa) desde 100 J/kg, en escala de raíz cuadrada. Lluvia desde 1 mm/h. Celeste claro: granizo (≥ 0,2 mm/h). Rayos: símbolo de rayo en las celdas con destellos en la hora previa (el modelo los da hasta +54 h)."]);
    return;
  }
  if (cfg.comp === "windgust") {
    bar(GUST_STOPS, "Racha", GUST_RANGE, "mph");
    addNotes(["Colores: racha máxima de la hora previa (de las 3 h previas desde +57 h), solo desde 15 mph. Flechas: viento medio a 10 m, hacia donde sopla; longitud ∝ velocidad. Líneas: isobaras cada 4 hPa."]);
    return;
  }
  bar(RAIN_STOPS, "Lluvia", RAIN_RANGE, "mm/h"); bar(SNOW_STOPS, "Nieve", SNOW_RANGE, "mm/h");
  for (const t of ["Escalas logarítmicas; solo se pinta desde 0,1 mm/h. Contorno oscuro = lluvia, blanco = nieve.",
    light ? "Nubes en grises que oscurecen con el espesor (las altas, más oscuras); cielo despejado, claro. Mar azulado y tierra crema."
          : "Nubes en grises: bajas claras, medias y altas más oscuras; cielo despejado, negro. Tierra algo más clara que el mar."]) {
    const n = document.createElement("span"); n.className = "note"; n.textContent = t; lg.append(n);
  }
}
function drawLegend(p, cfg, layers, img) {
  const lg = p.legend;
  lg.innerHTML = "";
  if (layers.kind === "composite") { compositeLegend(lg, cfg); return; }
  const left = document.createElement("span"), right = document.createElement("span");
  const bar = document.createElement("canvas"); bar.width = 256; bar.height = 1;
  const id = new ImageData(256, 1);
  for (let i = 0; i < 256; i++) { // misma normalización que el mapa (el centro puede no estar a mitad de barra)
    const t = lutIndex(img.lo + (img.hi - img.lo) * i / 255, img.lo, img.hi, img.center);
    id.data.set(img.table.subarray(t, t + 4), i * 4);
  }
  bar.getContext("2d").putImageData(id, 0, 0);
  const vu = cfg.viewUnit ?? cfg.unit;
  if (p.kind !== "diff") {
    left.textContent = `${img.lo} ${vu}`;
    right.textContent = img.center == null ? `${img.hi} ${vu}` : `centro ${img.center} ${vu} · ${img.hi} ${vu}`;
  } else if (layers.kind === "vector") {
    left.textContent = `0 ${cfg.unit}`; right.textContent = `${img.hi} ${cfg.unit} · módulo de la diferencia`;
  } else {
    left.textContent = `${img.lo} ${cfg.unit} · ${EN ? "latest run" : "última"} ${cfg.neg}`; right.textContent = `${EN ? "latest run" : "última"} ${cfg.pos} · +${img.hi} ${cfg.unit}`;
  }
  right.className = "r";
  lg.append(bar, left, right);
  if (cfg.minValue != null || cfg.maxValue != null) { // aviso de lo que no se pinta
    const note = document.createElement("span");
    note.className = "note";
    const what = [cfg.minValue != null ? `< ${num(cfg.minValue)}` : null, cfg.maxValue != null ? `> ${num(cfg.maxValue)}` : null].filter(Boolean).join(" ni ");
    note.textContent = `Sin pintar: valores ${what} ${vu}${p.kind === "diff" ? " (en la diferencia, solo donde ambas salidas están fuera del rango)" : ""}`;
    lg.append(note);
  }
}

function drawArrowKey() {
  const el = $("arrowkey");
  const html = [null, ...(state.dual ? [state.sec] : [])].map(ctx => withCtx(ctx, arrowKeyHtml)).find(Boolean) ?? "";
  el.innerHTML = html;
}
function arrowKeyHtml() {
  const L = state.layers;
  if (!L?.wind) return "";
  const st = arrowStyle(), sw = c => `<b style="background:${c}"></b>`;
  if (L.kind === "composite") return `Flechas: ${sw(st.A)} viento medio — hacia donde sopla; longitud ∝ velocidad (máx. ${Math.round(ARROWS.vref * (state.cfg.viewFactor ?? 1))} ${state.cfg.viewUnit ?? "m/s"})`;
  const parts = [
    state.shown.a || state.shown.diff ? `${sw(st.A)} ${NAME.a}` : null,
    L.b && (state.shown.b || state.shown.diff) ? `${sw(st.B)} ${NAME.b}` : null,
  ].filter(Boolean).join(" · ");
  const both = state.shown.diff ? " (en la diferencia se muestran ambas)" : "";
  return `Flechas: ${parts}${both} — hacia donde sopla; longitud ∝ velocidad (máx. ${Math.round(ARROWS.vref * (state.cfg.viewFactor ?? 1))} ${state.cfg.viewUnit ?? "m/s"})`;
}

// `ok(k)` / `okv(k, v)`: ¿la celda k cumple el filtro de altitud y el de valores? `filtered`: hay algún filtro activo.
function diffTiles(cfg, layers, ok, filtered, scopeCount) {
  const diff = layers.diff, g = layers.grid, area = c => `${(c * 4).toLocaleString("es-ES")} km²`;
  let pass = 0, n = 0, sum = 0, sq = 0, ab = 0, mx = -Infinity, mn = Infinity, gt = 0, kmx = -1, kmn = -1;
  for (let k = 0; k < diff.length; k++) {
    if (!ok(k)) continue;
    pass++;
    const d = diff[k];
    if (!Number.isFinite(d)) continue;
    n++; sum += d; sq += d * d; ab += Math.abs(d);
    if (d > mx) { mx = d; kmx = k; } if (d < mn) { mn = d; kmn = k; } if (Math.abs(d) > cfg.thresh) gt++;
  }
  const dec = cfg.decimals + 1, u = ` ${cfg.unit}`;
  const sg = v => signed(v, dec), pc = (x, t) => t ? `${(100 * x / t).toFixed(1)} %` : "—";
  let tiles;
  if (n === 0) tiles = [["Diferencia", "sin celdas"]];
  else if (layers.kind === "vector") {
    tiles = [
      ["Módulo medio de la diferencia", (sum / n).toFixed(dec) + u],
      ["Error cuadrático medio", Math.sqrt(sq / n).toFixed(dec) + u],
      ["Máximo", mx.toFixed(dec) + u + where(g, kmx)],
      [`Celdas con diferencia > ${cfg.thresh}${u}`, pc(gt, n)],
    ];
  } else {
    tiles = [
      ["Diferencia media", sg(sum / n) + u],
      ["Diferencia absoluta media", (ab / n).toFixed(dec) + u],
      ["Error cuadrático medio", Math.sqrt(sq / n).toFixed(dec) + u],
      [`${EN ? "Latest run" : "Última"} ${cfg.pos} (máx.)`, sg(mx) + u + where(g, kmx)],
      [`${EN ? "Latest run" : "Última"} ${cfg.neg} (máx.)`, sg(mn) + u + where(g, kmn)],
      [`Celdas con |Δ| > ${cfg.thresh}${u}`, pc(gt, n)],
    ];
    if (layers.kind === "wdiff") {
      // los extremos de una diferencia circular (±180°) no informan: se sustituyen por la cobertura de la máscara
      tiles.splice(3, 2);
      tiles.push([`Celdas con viento ≥ ${Math.round(cfg.minSpeed * cfg.viewFactor)} ${cfg.viewUnit} en ambas salidas`, pc(n, pass)]);
    }
  }
  if (filtered) tiles.push(["Celdas que cumplen los filtros", `${pc(pass, scopeCount)} <small>≈ ${area(pass)}</small>`]);
  return tiles;
}

const where = (g, k) => k >= 0 ? ` <small>${cellLonLat(g, k)}${state.orog ? ` · ${Math.round(state.orog[k])} m` : ""}</small>` : "";

// Mínimo, media y máximo de los datos de cada mapa en bruto mostrado (solo de las celdas que cumplen los filtros).
function rawTiles(cfg, layers, arr, name, okv, filtered, sc) {
  const mv = cfg.minValue ?? null, xv = cfg.maxValue ?? null, g = layers.grid;
  let n = 0, total = 0, sum = 0, mn = Infinity, mx = -Infinity, above = 0, finite = 0, kmn = -1, kmx = -1;
  for (let k = 0; k < arr.length; k++) {
    const v = arr[k];
    if (!Number.isFinite(v) || (sc && !sc[k])) continue;
    finite++;
    if (mv != null && v < mv) continue; // por debajo del mínimo: ni pintado ni contado
    above++;
    total++;
    if (!okv(k, v)) continue;
    n++; sum += v; if (v < mn) { mn = v; kmn = k; } if (v > mx) { mx = v; kmx = k; }
  }
  const vd = cfg.viewDecimals ?? cfg.decimals, vu = ` ${cfg.viewUnit ?? cfg.unit}`, w = layers.wind ? " · velocidad" : "";
  const tiles = n === 0
    ? [[`${name}${w}`, "sin celdas"]]
    : [[`${name}${w} · mínimo`, fixed(mn, vd) + vu + where(g, kmn)], [`${name}${w} · media`, fixed(sum / n, vd) + vu], [`${name}${w} · máximo`, fixed(mx, vd) + vu + where(g, kmx)]];
  if (mv != null) tiles.push([`${name} · celdas con ≥ ${num(mv)} ${vu.trim()}`, `${(100 * above / finite).toFixed(1)} %`]);
  if (filtered) tiles.push([`${name} · celdas que cumplen los filtros`, `${(100 * n / total).toFixed(1)} % <small>≈ ${(n * 4).toLocaleString("es-ES")} km²</small>`]);
  return tiles;
}

function compositeTiles(layers) {
  if (layers.comp === "snowlevel" || layers.comp === "windgust" || layers.comp === "storms" || layers.comp === "ceiling" || layers.comp === "frost") return newCompositeTiles(layers).map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join("");
  const { mask: sc } = scopeMask(), em = state.cellMask, g = layers.grid, area = c => `${(c * 4).toLocaleString("es-ES")} km²`;
  let n = 0, wetR = 0, wetS = 0, mxR = 0, kR = -1, mxS = 0, kS = -1, sl = 0, sm = 0, sh = 0;
  for (let k = 0; k < layers.a.length; k++) {
    if ((sc && !sc[k]) || (em && !em[k])) continue;
    n++; sl += layers.low[k]; sm += layers.mid[k]; sh += layers.high[k];
    if (layers.rain[k] >= 0.1) wetR++; if (layers.snow[k] >= 0.1) wetS++;
    if (layers.rain[k] > mxR) { mxR = layers.rain[k]; kR = k; } if (layers.snow[k] > mxS) { mxS = layers.snow[k]; kS = k; }
  }
  const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—", mean = v => n ? `${(100 * v / n).toFixed(0)} %` : "—";
  return [
    ["Lluvia ≥ 0,1 mm/h", `${pc(wetR)} <small>≈ ${area(wetR)}</small>`], ["Lluvia · máximo", `${mxR.toFixed(2)} mm/h${where(g, kR)}`],
    ["Nieve ≥ 0,1 mm/h", `${pc(wetS)} <small>≈ ${area(wetS)}</small>`], ["Nieve · máximo", `${mxS.toFixed(2)} mm/h${where(g, kS)}`],
    ["Nubosidad baja · media", mean(sl) + " · " + mean(sm)], ["Nubosidad alta", mean(sh)],
  ].map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join("");
}
// Estadísticas de los compuestos nuevos: [[título, valor]] sobre las celdas del ámbito.
function newCompositeTiles(L) {
  const { mask: sc } = scopeMask(), em = state.cellMask, g = L.grid, area = c => `${(c * 4).toLocaleString("es-ES")} km²`, land = state.land;
  let n = 0;
  if (L.comp === "snowlevel") {
    let wr = 0, ws = 0, mr = 0, kr = -1, ms = 0, ks = -1, nl = 0, cold = 0, cs = 0, cmin = Infinity, cmax = -Infinity, nd = 0, md = 0, kd = -1;
    for (let k = 0; k < L.a.length; k++) {
      if ((sc && !sc[k]) || (em && !em[k])) continue;
      n++; if (L.rain[k] >= 0.1) wr++; if (L.snow[k] >= 0.1) ws++;
      if (L.rain[k] > mr) { mr = L.rain[k]; kr = k; } if (L.snow[k] > ms) { ms = L.snow[k]; ks = k; }
      if ((!land || land[k] >= 0.5) && L.depth[k] >= DEPTH_MIN) { nd++; if (L.depth[k] > md) { md = L.depth[k]; kd = k; } }
      if (!land || land[k] >= 0.5) { nl++; if (L.agl[k] <= 0) cold++; else { cs += L.cota[k]; cmin = Math.min(cmin, L.cota[k]); cmax = Math.max(cmax, L.cota[k]); } }
    }
    const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—", warm = nl - cold;
    return [
      ["Nieve ≥ 0,1 mm/h", `${pc(ws)} <small>≈ ${area(ws)}</small>`], ["Nieve · máximo", `${ms.toFixed(2)} mm/h${where(g, ks)}`],
      ["Lluvia ≥ 0,1 mm/h", `${pc(wr)} <small>≈ ${area(wr)}</small>`], ["Lluvia · máximo", `${mr.toFixed(2)} mm/h${where(g, kr)}`],
      ["Nieve en el suelo ≥ 1 mm", `${pc(nd)} <small>≈ ${area(nd)}</small>`], ["Nieve en el suelo · máximo", `${md.toFixed(0)} mm${where(g, kd)} <small>agua equivalente</small>`],
      ["Tierra bajo 0 °C de bulbo húmedo", nl ? `${(100 * cold / nl).toFixed(1)} %` : "—"],
      ["Cota de nieve (resto de la tierra)", warm > 0 ? `${Math.round(cs / warm)} m <small>media · ${Math.round(cmin)}–${Math.round(cmax)} m</small>` : "—"],
    ];
  }
  if (L.comp === "frost") {
    let t2 = 0, t0 = 0, t5 = 0, tr = 0, mt = Infinity, kt = -1;
    for (let k = 0; k < L.a.length; k++) {
      if ((sc && !sc[k]) || (em && !em[k])) continue;
      n++; const t = L.temp[k]; if (t < 2) t2++; if (t < 0) { t0++; if (L.rad[k] >= FROST_RAD) tr++; } if (t < -5) t5++; if (t < mt) { mt = t; kt = k; }
    }
    const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—";
    return [["Temperatura < 2 °C", `${pc(t2)} <small>≈ ${area(t2)}</small>`], ["Temperatura < 0 °C", `${pc(t0)} <small>≈ ${area(t0)}</small>`], ["Temperatura < −5 °C", `${pc(t5)} <small>≈ ${area(t5)}</small>`],
      ["Helada radiativa", `${pc(tr)} <small>≈ ${area(tr)}</small>`], ["Temperatura · mínima", n ? `${mt.toFixed(1)} °C${where(g, kt)}` : "—"]];
  }
  if (L.comp === "ceiling") {
    let c200 = 0, c500 = 0, c1000 = 0, v200 = 0, v1000 = 0, v5000 = 0, mv = Infinity, kv = -1;
    for (let k = 0; k < L.a.length; k++) {
      if ((sc && !sc[k]) || (em && !em[k])) continue;
      n++; if (L.ceil[k] < 200) c200++; if (L.ceil[k] < 500) c500++; if (L.ceil[k] < 1000) c1000++;
      if (L.vis[k] < 200) v200++; if (L.vis[k] < 1000) v1000++; if (L.vis[k] < 5000) v5000++; if (L.vis[k] < mv) { mv = L.vis[k]; kv = k; }
    }
    const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—";
    return [["Techo < 200 ft", `${pc(c200)} <small>≈ ${area(c200)}</small>`], ["Techo < 500 ft", `${pc(c500)} <small>≈ ${area(c500)}</small>`], ["Techo < 1000 ft", `${pc(c1000)} <small>≈ ${area(c1000)}</small>`],
      ["Visibilidad < 200 m", `${pc(v200)} <small>≈ ${area(v200)}</small>`], ["Visibilidad < 1 km", `${pc(v1000)} <small>≈ ${area(v1000)}</small>`], ["Visibilidad < 5 km", `${pc(v5000)} <small>≈ ${area(v5000)}</small>`],
      ["Visibilidad · mínima", n ? `${Math.round(mv)} m${where(g, kv)}` : "—"]];
  }
  if (L.comp === "storms") {
    let mc = 0, kc = -1, c500 = 0, c1000 = 0, nf = 0, mf = 0, kf = -1, nh = 0, mr = 0, kr = -1, r4 = 0;
    for (let k = 0; k < L.a.length; k++) {
      if ((sc && !sc[k]) || (em && !em[k])) continue;
      n++; if (L.cape[k] > mc) { mc = L.cape[k]; kc = k; } if (L.cape[k] >= 500) c500++; if (L.cape[k] >= 1000) c1000++;
      if (L.flash[k] >= FLASH_MIN) nf++; if (L.flash[k] > mf) { mf = L.flash[k]; kf = k; }
      if (L.hail[k] >= HAIL_MIN) nh++; if (L.rain[k] > mr) { mr = L.rain[k]; kr = k; } if (L.rain[k] >= 4) r4++;
    }
    const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—";
    return [["CAPE · máximo", `${Math.round(mc)} J/kg${where(g, kc)}`], ["CAPE ≥ 500 J/kg", `${pc(c500)} <small>≈ ${area(c500)}</small>`], ["CAPE ≥ 1000 J/kg", `${pc(c1000)} <small>≈ ${area(c1000)}</small>`],
      ["Celdas con rayos", L.noFlash ? "sin dato (solo hasta +54 h)" : `${nf} <small>≈ ${area(nf)}</small>`], ["Rayos · máximo", L.noFlash ? "—" : `${mf.toFixed(2)} destellos/km²·h${where(g, kf)}`],
      ["Granizo ≥ 0,2 mm/h", `${pc(nh)} <small>≈ ${area(nh)}</small>`], ["Lluvia ≥ 4 mm/h", `${pc(r4)} <small>≈ ${area(r4)}</small>`], ["Lluvia · máximo", `${mr.toFixed(1)} mm/h${where(g, kr)}`]];
  }
  let mx = 0, kx = -1, mw = 0, kw = -1, g30 = 0, g50 = 0, g70 = 0;
  for (let k = 0; k < L.a.length; k++) {
    if ((sc && !sc[k]) || (em && !em[k])) continue;
    n++; const v = L.gust[k]; if (v > mx) { mx = v; kx = k; } if (L.spd[k] > mw) { mw = L.spd[k]; kw = k; }
    if (v >= 30) g30++; if (v >= 50) g50++; if (v >= 70) g70++;
  }
  const pc = c => n ? `${(100 * c / n).toFixed(1)} %` : "—";
  return [["Racha · máximo", `${mx.toFixed(0)} mph${where(g, kx)}`], ["Viento medio · máximo", `${mw.toFixed(0)} mph${where(g, kw)}`],
    ["Racha ≥ 30 mph", `${pc(g30)} <small>≈ ${area(g30)}</small>`], ["Racha ≥ 50 mph", `${pc(g50)} <small>≈ ${area(g50)}</small>`], ["Racha ≥ 70 mph", `${pc(g70)} <small>≈ ${area(g70)}</small>`]];
}
function statsTiles(cfg, layers) {
  if (layers.kind === "composite") return compositeTiles(layers);
  const m = filterMatcher(), em = state.cellMask, filtered = !!(m || em), tiles = [];
  const { mask: sc, count } = scopeMask(); // las estadísticas cuentan solo las celdas del ámbito
  const okv = (k, v) => (!em || em[k] === 1) && (!m || m(v)); // el mínimo (minValue) lo aplica rawTiles
  const mv = cfg.minValue ?? null;
  const okd = k => (!sc || sc[k]) && (!em || em[k] === 1) && (mv == null || layers.a[k] >= mv || layers.b[k] >= mv) && (!m || m(layers.a[k]) || m(layers.b[k]));
  if (state.shown.a) tiles.push(...rawTiles(cfg, layers, layers.a, panelName("a"), okv, filtered, sc));
  if (state.shown.b && layers.b) tiles.push(...rawTiles(cfg, layers, layers.b, panelName("b"), okv, filtered, sc));
  if (state.shown.diff && layers.diff) tiles.push(...diffTiles(cfg, layers, okd, filtered, count));
  return tiles.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join("");
}

function mosaicSummary() {
  const card = ctx => withCtx(ctx, () => {
    const L = state.layers, { mask: sc } = scopeMask(), em = state.cellMask; let n = 0, wr = 0, ws = 0, mr = 0, ms = 0;
    if (L.comp === "frost") { let t0 = 0, tr = 0, mt = Infinity; for (let k = 0; k < L.a.length; k++) { if ((sc && !sc[k]) || (em && !em[k])) continue; n++; if (L.temp[k] < 0) { t0++; if (L.rad[k] >= FROST_RAD) tr++; } if (L.temp[k] < mt) mt = L.temp[k]; }
      return `<div class="stat"><span>${state.meta.a.tileLabel} · ${state.meta.a.fc}</span><b>Mín. ${n ? mt.toFixed(1) : "—"} °C</b><small>bajo 0 °C: ${n ? (100 * t0 / n).toFixed(1) : "—"} % · helada radiativa: ${n ? (100 * tr / n).toFixed(1) : "—"} %</small></div>`; }
    if (L.comp === "ceiling") { let c5 = 0, v1 = 0, mv = Infinity; for (let k = 0; k < L.a.length; k++) { if ((sc && !sc[k]) || (em && !em[k])) continue; n++; if (L.ceil[k] < 500) c5++; if (L.vis[k] < 1000) v1++; if (L.vis[k] < mv) mv = L.vis[k]; }
      return `<div class="stat"><span>${state.meta.a.tileLabel} · ${state.meta.a.fc}</span><b>Visib. mín. ${n ? Math.round(mv) : "—"} m</b><small>techo &lt; 500 ft: ${n ? (100 * c5 / n).toFixed(1) : "—"} % · visib. &lt; 1 km: ${n ? (100 * v1 / n).toFixed(1) : "—"} %</small></div>`; }
    if (L.comp === "storms") { let mc = 0, nf = 0; for (let k = 0; k < L.a.length; k++) { if ((sc && !sc[k]) || (em && !em[k])) continue; n++; if (L.cape[k] > mc) mc = L.cape[k]; if (L.flash[k] >= FLASH_MIN) nf++; }
      return `<div class="stat"><span>${state.meta.a.tileLabel} · ${state.meta.a.fc}</span><b>CAPE máx. ${Math.round(mc)} J/kg</b><small>${L.noFlash ? "rayos: sin dato" : `celdas con rayos: ${nf}`}</small></div>`; }
    if (L.comp === "windgust") { let mx = 0, g30 = 0; for (let k = 0; k < L.a.length; k++) { if ((sc && !sc[k]) || (em && !em[k])) continue; n++; if (L.gust[k] > mx) mx = L.gust[k]; if (L.gust[k] >= 30) g30++; }
      return `<div class="stat"><span>${state.meta.a.tileLabel} · ${state.meta.a.fc}</span><b>Racha máx. ${mx.toFixed(0)} mph</b><small>racha ≥ 30 mph: ${n ? (100 * g30 / n).toFixed(1) : "—"} %</small></div>`; }
    for (let k = 0; k < L.a.length; k++) {
      if ((sc && !sc[k]) || (em && !em[k])) continue;
      n++; if (L.rain[k] >= 0.1) wr++; if (L.snow[k] >= 0.1) ws++; if (L.rain[k] > mr) mr = L.rain[k]; if (L.snow[k] > ms) ms = L.snow[k];
    }
    const pc = v => n ? `${(100 * v / n).toFixed(1)} %` : "—";
    return `<div class="stat"><span>${state.meta.a.tileLabel} · ${state.meta.a.fc}</span><b>Lluvia ${pc(wr)}</b><small>máx. ${mr.toFixed(1)} mm/h · nieve ${pc(ws)} (máx. ${ms.toFixed(1)})</small></div>`;
  });
  return [null, ...state.tiles].map(card).join("");
}
function drawStats(cfg, layers) {
  const { count } = scopeMask();
  const body = mosaicOn() && state.tiles[0].layers ? mosaicSummary() : state.dual && state.sec.layers
    ? [null, state.sec].map(ctx => withCtx(ctx, () => `<div class="scope"><b>${state.cfg.label}</b></div>` + statsTiles(state.cfg, state.layers))).join("")
    : statsTiles(cfg, layers);
  const frame = state.meta?.a?.fc && !mosaicOn() ? ` · fotograma <b>${state.meta.a.fc}</b>` : "";
  $("stats").innerHTML = `<div class="scope">Estadísticas del ámbito: <b>${scopeLabel()}</b> · ≈ ${(count * 4).toLocaleString("es-ES")} km²${frame}</div>` + body;
}

// ---------- Tooltip ----------
function hideTip() { $("tip").style.display = "none"; for (const q of panels) q.xh.hidden = true; }
const tip = $("tip");
const muted = t => `<span style="color:var(--muted)">${t}</span>`;
// Texto del valor de la celda k en el mapa `kind` de la variable activa (en el contexto actual de `state`).
function valueHtml(kind, k) {
  const { cfg, layers } = state;
  if (layers.comp === "snowlevel") {
    return `${muted(cfg.label)}<br>Lluvia <b>${layers.rain[k].toFixed(2)}</b> mm/h · Nieve <b>${layers.snow[k].toFixed(2)}</b> mm/h<br>Nieve en el suelo <b>${layers.depth[k].toFixed(layers.depth[k] < 10 ? 1 : 0)}</b> mm (agua eq.)<br>Cota de nieve <b>${Math.round(layers.cota[k])}</b> m · Terreno <b>${state.orog ? Math.round(state.orog[k]) : "—"}</b> m`;
  }
  if (layers.comp === "frost") {
    return `${muted(cfg.label)}<br>Temperatura <b>${layers.temp[k].toFixed(1)}</b> °C<br>Nubosidad <b>${Math.round(layers.cloud[k] * 100)}</b> % · Viento <b>${layers.spd[k].toFixed(0)}</b> mph<br>Condiciones radiativas <b>${Math.round(layers.rad[k] * 100)}</b> %${layers.temp[k] < 0 && layers.rad[k] >= FROST_RAD ? " · <b>helada radiativa</b>" : ""}`;
  }
  if (layers.comp === "ceiling") {
    const c = layers.ceil[k], v = layers.vis[k];
    return `${muted(cfg.label)}<br>Techo <b>${c >= CEIL_NONE ? "sin techo" : `${Math.round(c / 10) * 10} ft`}</b>${c >= CEIL_NONE ? "" : ` <small>(${Math.round(c / 3.28084)} m)</small>`}<br>Visibilidad <b>${v >= 1000 ? (v / 1000).toFixed(1) + " km" : Math.round(v) + " m"}</b>`;
  }
  if (layers.comp === "storms") {
    return `${muted(cfg.label)}<br>CAPE <b>${Math.round(layers.cape[k])}</b> J/kg<br>Lluvia <b>${layers.rain[k].toFixed(1)}</b> mm/h · Granizo <b>${layers.hail[k].toFixed(2)}</b> mm/h<br>Rayos <b>${layers.noFlash ? "sin dato" : layers.flash[k].toFixed(2)}</b> destellos/km²·h`;
  }
  if (layers.comp === "windgust") {
    return `${muted(cfg.label)}<br>Racha <b>${layers.gust[k].toFixed(0)}</b> mph<br>Viento medio <b>${layers.spd[k].toFixed(0)}</b> mph · <b>${Math.round(layers.dirA[k])}°</b><br>Presión <b>${layers.pm[k].toFixed(1)}</b> hPa`;
  }
  if (layers.kind === "composite") {
    const pct = a => Math.round(a[k] * 100);
    return `${muted(cfg.label)}<br>Nubes: baja <b>${pct(layers.low)}</b> % · media <b>${pct(layers.mid)}</b> % · alta <b>${pct(layers.high)}</b> %<br>` +
      `Lluvia <b>${layers.rain[k].toFixed(2)}</b> mm/h · Nieve <b>${layers.snow[k].toFixed(2)}</b> mm/h<br>Presión <b>${layers.pm[k].toFixed(1)}</b> hPa`;
  }
  const dec = cfg.decimals, vd = cfg.viewDecimals ?? cfg.decimals, vu = cfg.viewUnit ?? cfg.unit;
  if (kind !== "diff") {
    // Mapa en bruto: valor absoluto de esa salida (en el viento, velocidad y dirección).
    const arr = kind === "a" ? layers.a : layers.b, dirs = kind === "a" ? layers.dirA : layers.dirB;
    return layers.kind === "scalar"
      ? `${muted(state.dual ? cfg.label : panelName(kind))}<br><b>${arr[k].toFixed(dec)}</b> ${cfg.unit}`
      : `${muted(`${state.dual ? cfg.label : panelName(kind)} · velocidad y dirección`)}<br><b>${arr[k].toFixed(vd)}</b> ${vu} · <b>${Math.round(dirs[k])}°</b>`;
  }
  const d = layers.diff[k];
  const dtxt = Number.isFinite(d) ? `${signed(d, dec)} ${cfg.unit}` : "sin dato (viento flojo)";
  if (layers.kind === "scalar") return `Δ <b>${dtxt}</b><br>Última <b>${layers.a[k].toFixed(dec)}</b> · Anterior <b>${layers.b[k].toFixed(dec)}</b> ${cfg.unit}`;
  const line = (n, sp, dir) => `${n} <b>${sp.toFixed(vd)}</b> ${vu} · <b>${Math.round(dir)}°</b>`;
  return `${layers.kind === "vector" ? "|Δ vector|" : "Δ dirección"} <b>${dtxt}</b><br>${line("Última", layers.a[k], layers.dirA[k])}<br>${line("Anterior", layers.b[k], layers.dirB[k])}`;
}

function onMove(e, canvas, kind, ctx) {
  if (mosaicOn() && ctx !== undefined) return withCtx(ctx, () => onMoveCore(e, canvas, kind)); // cada recuadro del mosaico tiene sus datos
  return onMoveCore(e, canvas, kind);
}
function onMoveCore(e, canvas, kind) {
  const { cfg, layers } = state;
  if (!layers || (!state.dual && kind !== "a" && !layers.b) || (state.dual && !state.sec.layers)) return;
  const g = layers.grid, crop = getCrop(g), r = canvas.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  const px = crop.sx + fx * crop.sw, py = crop.sy + fy * crop.sh;
  const i = Math.floor(px), j = g.ny - 1 - Math.floor(py);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) { tip.style.display = "none"; return; }
  const k = j * g.nx + i;
  // dos variables: el valor de las dos en la celda, y una cruz en el mismo punto de los dos mapas
  let html = state.dual
    ? [null, state.sec].map(ctx => withCtx(ctx, () => valueHtml("a", k))).join("<br>")
    : valueHtml(kind, k);
  if (mosaicOn() && state.meta?.a?.tileLabel) html = `<b>${state.meta.a.tileLabel}</b> · ${state.meta.a.fc}<br>` + html; // hora del recuadro
  if (state.dual || mosaicOn()) for (const q of panels) {
    q.xh.hidden = false;
    q.xh.style.left = `${q.canvas.offsetLeft + fx * q.canvas.clientWidth}px`;
    q.xh.style.top = `${q.canvas.offsetTop + fy * q.canvas.clientHeight}px`;
  }
  if (state.ov && overlayCfg()) { // valor de la variable de las isolíneas en la celda
    const ov = state.ov, arr = ov.layers[kind === "b" ? "b" : "a"] ?? ov.layers.a;
    html += `<br>${muted(ov.cfg.label)} <b>${arr[k].toFixed(ov.cfg.viewDecimals ?? ov.cfg.decimals)}</b> ${ov.cfg.viewUnit ?? ov.cfg.unit}`;
  }
  if (state.orog && !(cfg.static && !state.dual)) {
    const sup = state.land ? ` · ${state.land[k] >= 0.5 ? (EN ? "land" : "tierra") : (EN ? "sea" : "mar")}` : "";
    html += `<br>${muted(`Terreno ${Math.round(state.orog[k])} m${sup}`)}`;
  }
  tip.innerHTML = html;
  // el último punto observado queda también en las estadísticas (coordenadas y valores)
  const pi = $("pointinfo"); pi.hidden = false;
  pi.innerHTML = `<div class="scope"><b>Punto observado</b> · ${cellLonLat(g, k)} · celda ${i}, ${j}</div>${html}`;
  tip.style.display = "block";
  if (e.pointerType === "touch") { // el dedo tapa lo que hay debajo: el cuadro va encima del punto tocado
    tip.style.left = Math.max(8, Math.min(e.clientX - 70, innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 28) + "px";
  } else {
    tip.style.left = Math.min(e.clientX + 14, innerWidth - 200) + "px";
    tip.style.top = e.clientY + 14 + "px";
  }
}

// ---------- Interfaz del filtro ----------
// Dos juegos de controles: w = 0 (variable del mapa 1) y w = 1 (variable del mapa 2, solo en el modo de dos variables).
const FUI = [
  { op: "fop", v1: "fv1", v2: "fv2", unit: "funit", presets: "fpresets", variable: "variable" },
  { op: "fop2", v1: "fv1b", v2: "fv2b", unit: "funit2", presets: "fpresets2", variable: "variable2" },
];
const cfgOf = w => VARIABLES[$(FUI[w].variable).value];
const filterOf = w => w ? state.sec.filter : state.filter;
const setFilterOf = (w, f) => { if (w) state.sec.filter = f; else state.filter = f; };

// Refleja el filtro en los controles: unidad, paso, atajos de la variable y qué entradas están activas.
function syncFilterUI(w = 0) {
  const ids = FUI[w], cfg = cfgOf(w), f = filterOf(w), step = Math.pow(10, -cfg.decimals);
  $(ids.op).value = f.op; $(ids.op).disabled = cfg.kind === "composite" && !cfg.filterable; // «Nubes, lluvia y nieve» no tiene filtro de valores
  $(ids.unit).textContent = cfg.viewUnit ?? cfg.unit;
  for (const [id, v, on] of [[ids.v1, f.v1, f.op !== "none"], [ids.v2, f.v2, f.op === "between"]]) {
    const el = $(id);
    el.disabled = !on; el.step = step;
    el.value = on && Number.isFinite(v) ? v : "";
  }
  $(ids.presets).innerHTML = (cfg.filterPresets ?? []).map((pr, i) => {
    const on = f.op === pr.op && f.v1 === pr.v && (pr.op !== "between" || f.v2 === pr.v2);
    return `<button data-i="${i}" aria-pressed="${on}">${pr.label}</button>`;
  }).join("");
}

// Aplica el filtro: no hay que descargar nada, solo repintar mapas, flechas y estadísticas.
function applyFilter() {
  state.images = {}; state.marksCache = {}; state.sec.images = {}; state.sec.marksCache = {};
  for (const t of state.tiles) { t.filter = state.filter; t.images = {}; } // los recuadros del mosaico comparten el filtro
  if (!state.layers) return;
  drawAll();
  drawStats(state.cfg, state.layers);
}

function initFilter() {
  FUI.forEach((ids, w) => {
    let timer;
    $(ids.op).addEventListener("input", () => {
      const cfg = cfgOf(w), op = $(ids.op).value, f = filterOf(w);
      if (op !== "none" && !Number.isFinite(f.v1)) f.v1 = cfg.filterPresets?.[0]?.v ?? cfg.range[0]; // valor de partida
      if (op === "between" && !Number.isFinite(f.v2)) f.v2 = Math.max(f.v1 + 1, cfg.range[1]);
      f.op = op;
      syncFilterUI(w); applyFilter();
    });
    for (const id of [ids.v1, ids.v2]) {
      $(id).addEventListener("input", () => {
        const f = filterOf(w);
        f.v1 = $(ids.v1).valueAsNumber; f.v2 = $(ids.v2).valueAsNumber;
        clearTimeout(timer); timer = setTimeout(() => { applyFilter(); $(ids.presets).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", "false")); }, 120);
      });
    }
    $(ids.presets).addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      const pr = cfgOf(w).filterPresets[Number(b.dataset.i)], f = filterOf(w);
      const same = f.op === pr.op && f.v1 === pr.v;
      setFilterOf(w, same ? { op: "none", v1: NaN, v2: NaN } : { op: pr.op, v1: pr.v, v2: pr.v2 ?? NaN }); // otro clic lo quita
      syncFilterUI(w); applyFilter();
    });
  });
}

// ---------- Interfaz del filtro de altitud ----------
const ELEV_STEP = 100, ELEV_MIN_MAX = 1500; // selectores cada 100 m
const ELEV_PRESETS = [
  { label: "< 100 m", min: NaN, max: 100 }, { label: "100–300 m", min: 100, max: 300 }, { label: "300–600 m", min: 300, max: 600 },
  { label: "> 600 m", min: 600, max: NaN }, { label: "> 900 m", min: 900, max: NaN },
];
const sameNum = (x, y) => (Number.isNaN(x) && Number.isNaN(y)) || x === y;

function fillElevSelects() {
  const steps = Array.from({ length: ELEV_MIN_MAX / ELEV_STEP + 1 }, (_, i) => i * ELEV_STEP);
  $("emin").innerHTML = `<option value="">Sin mínimo</option>` + steps.map(v => `<option value="${v}">Desde ${v} m</option>`).join("");
  $("emax").innerHTML = `<option value="">Sin máximo</option>` + steps.slice(1).map(v => `<option value="${v}">Hasta ${v} m</option>`).join("");
  $("epresets").innerHTML = ELEV_PRESETS.map((pr, i) => `<button data-i="${i}" aria-pressed="false">${pr.label}</button>`).join("");
}

function syncElevUI() {
  const { min, max } = state.elev, ready = !!state.orog;
  $("surf").value = state.surface; $("surf").disabled = !state.land;
  $("emin").value = Number.isFinite(min) ? String(min) : "";
  $("emax").value = Number.isFinite(max) ? String(max) : "";
  for (const id of ["emin", "emax"]) $(id).disabled = !ready;
  $("epresets").querySelectorAll("button").forEach((b, i) => {
    b.disabled = !ready;
    b.setAttribute("aria-pressed", sameNum(ELEV_PRESETS[i].min, min) && sameNum(ELEV_PRESETS[i].max, max));
  });
}

// Cambia el filtro de altitud o de superficie: no descarga nada, solo recalcula la máscara y repinta.
function applyElev() {
  rebuildCellMask(); syncElevUI(); applyFilter();
}

function initElev() {
  fillElevSelects(); syncElevUI();
  const read = () => {
    let min = $("emin").value === "" ? NaN : Number($("emin").value), max = $("emax").value === "" ? NaN : Number($("emax").value);
    if (Number.isFinite(min) && Number.isFinite(max) && max <= min) max = min + ELEV_STEP; // intervalo siempre válido
    state.elev = { min, max }; applyElev();
  };
  $("emin").addEventListener("input", read); $("emax").addEventListener("input", read);
  $("surf").addEventListener("input", () => { state.surface = $("surf").value; applyElev(); });
  $("epresets").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const pr = ELEV_PRESETS[Number(b.dataset.i)];
    state.elev = sameNum(pr.min, state.elev.min) && sameNum(pr.max, state.elev.max) ? { min: NaN, max: NaN } : { min: pr.min, max: pr.max }; // otro clic lo quita
    applyElev();
  });
}

// ---------- Disposición: panel lateral o superior, plegable ----------
function initLayout() {
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento: no se recuerda */ } },
  };
  const app = $("app");
  // En pantallas estrechas (móvil) los ajustes son una hoja sobre la barra de tiempo: empieza cerrada y no se recuerda.
  const narrow = matchMedia("(max-width:700px)");
  let layout = store.get("ukv.layout") === "top" ? "top" : "side", collapsed = narrow.matches || store.get("ukv.collapsed") === "1";
  const apply = () => {
    app.className = layout + (collapsed ? " collapsed" : "");
    $("layoutsw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.l === layout));
    $("toggleCtl").setAttribute("aria-expanded", !collapsed);
    $("toggleCtl").textContent = narrow.matches ? (collapsed ? "☰ Ajustes" : "✕ Cerrar") : collapsed ? "☰ Mostrar ajustes" : "✕ Ocultar ajustes";
    store.set("ukv.layout", layout); if (!narrow.matches) store.set("ukv.collapsed", collapsed ? "1" : "0");
  };
  narrow.addEventListener("change", () => { collapsed = narrow.matches || store.get("ukv.collapsed") === "1"; apply(); });
  // la hoja de ajustes se apoya en la barra de tiempo, cuya altura varía
  new ResizeObserver(() => document.documentElement.style.setProperty("--tbh", `${$("timebar").offsetHeight}px`)).observe($("timebar"));
  $("layoutsw").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { layout = b.dataset.l; apply(); } });
  $("toggleCtl").addEventListener("click", () => { collapsed = !collapsed; apply(); });
  apply(); // al cambiar el tamaño de #maps, el ResizeObserver repinta los mapas
}

// ---------- Alcance: pasos, saltos y reproducción ----------
function moveLead(k) {
  if ($("lead").disabled || !leads.length) return;
  setPlaying(false);
  $("lead").value = Math.min(leads.length - 1, Math.max(0, Number($("lead").value) + k));
  update();
}
// Salta ~`hours` horas (el alcance disponible más cercano) hacia delante o atrás.
function jumpLead(hours, dir) {
  if ($("lead").disabled || !leads.length) return;
  setPlaying(false);
  const target = currentLead() + dir * hours;
  let best = 0;
  leads.forEach((h, i) => { if (Math.abs(h - target) < Math.abs(leads[best] - target)) best = i; });
  $("lead").value = best;
  update();
}
function setLeadIndex(i) {
  if ($("lead").disabled || !leads.length) return;
  setPlaying(false);
  $("lead").value = i < 0 ? leads.length - 1 : i;
  update();
}
let playing = false;
async function playLoop() {
  while (playing) {
    const i = Number($("lead").value);
    $("lead").value = i >= leads.length - 1 ? 0 : i + 1; // al llegar al final vuelve al principio
    await update();
    if (!playing) break;
    await new Promise(r => setTimeout(r, 700));
  }
}
function setPlaying(v) {
  if (v && ($("lead").disabled || leads.length < 2)) v = false;
  playing = v;
  $("play").textContent = v ? "⏸" : "⏵";
  $("play").setAttribute("aria-pressed", v);
  $("play").title = v ? "Pausar (Espacio)" : "Reproducir los fotogramas (Espacio)";
  if (v) playLoop();
}

// ---------- Vistas: presets de fábrica y favoritos ----------
// Una vista es un trozo de URL (variable, modo, zona, isolíneas…) sin fecha, salida ni alcance: al aplicarla se conservan los actuales.
const BUILTIN_VIEWS = [
  { name: "Nubes, lluvia y nieve", q: "v=comp_cloudrain&fr=nations" },
  { name: "Nubes, lluvia y nieve (claro)", q: "v=comp_cloudrain_light&fr=nations" },
  { name: "Nieve y cota de nieve", q: "v=comp_snowlevel&fr=nations" },
  { name: "Viento y rachas", q: "v=comp_windgust&fr=nations" },
  { name: "Tormentas", q: "v=comp_storms&fr=nations" },
  { name: "Helada por radiación", q: "v=comp_frost&fr=nations" },
  { name: "Techo de nubes y niebla", q: "v=comp_ceiling&fr=nations" },
  { name: "Temperatura y nubosidad", q: "v=t&m=2&v2=cloud" },
  { name: "Viento y presión", q: "v=wind&c=1&ov=pmsl&mk=highlow" },
  { name: "Presión con altas y bajas", q: "v=pmsl&c=1&mk=highlow" },
  { name: "Lluvia 6 h y viento", q: "v=acc6&m=2&v2=wvec" },
  { name: "Precipitación e isobaras", q: "v=precip&c=1&ov=pmsl" },
  { name: "Nieve y cota", q: "v=snow6&m=2&v2=snowline" },
  { name: "Niebla y visibilidad", q: "v=vis&m=2&v2=fog" },
  { name: "Tmáx / Tmín de 6 h", q: "v=tmax6&m=2&v2=tmin6" },
];
const loadFavs = () => { try { const v = JSON.parse(localStorage.getItem("ukv.favs") ?? "[]"); return Array.isArray(v) ? v.filter(f => f && typeof f.name === "string" && typeof f.q === "string") : []; } catch { return []; } };
const saveFavs = f => { try { localStorage.setItem("ukv.favs", JSON.stringify(f)); } catch { /* sin almacenamiento */ } };
function applyView(q) {
  const cur = new URLSearchParams(location.hash.slice(1)), out = new URLSearchParams(q);
  for (const k of ["d", "r", "l"]) if (cur.has(k)) out.set(k, cur.get(k));
  location.hash = out.toString(); // el manejador de hashchange aplica el estado y recarga
}
function renderViews() {
  const chip = (text, attrs) => { const b = document.createElement("button"); b.className = "vchip"; b.textContent = text; Object.assign(b.dataset, attrs); return b; };
  $("builtin").replaceChildren(...BUILTIN_VIEWS.map((v, i) => chip(v.name, { b: i })));
  const favs = loadFavs();
  $("favs").replaceChildren(...(favs.length ? favs.map((f, i) => {
    const w = document.createElement("span"); w.className = "fav";
    const d = document.createElement("button"); d.className = "vdel"; d.textContent = "✕"; d.title = "Borrar esta vista"; d.dataset.d = i;
    w.append(chip(f.name, { f: i }), d); return w;
  }) : [Object.assign(document.createElement("span"), { className: "vempty", textContent: "Aún no hay vistas guardadas." })]));
}
function initViews() {
  renderViews();
  $("views").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.b !== undefined) applyView(BUILTIN_VIEWS[Number(b.dataset.b)].q);
    else if (b.dataset.f !== undefined) applyView(loadFavs()[Number(b.dataset.f)].q);
    else if (b.dataset.d !== undefined) { const f = loadFavs(); f.splice(Number(b.dataset.d), 1); saveFavs(f); renderViews(); }
    else if (b.id === "saveView") {
      const name = (window.prompt("Nombre de la vista:", state.dual ? `${$("variable").selectedOptions[0].textContent} + ${$("variable2").selectedOptions[0].textContent}` : $("variable").selectedOptions[0].textContent) ?? "").trim();
      if (!name) return;
      syncUrl();
      const q = new URLSearchParams(location.hash.slice(1)); for (const k of ["d", "r", "l"]) q.delete(k);
      const favs = loadFavs().filter(f => f.name !== name); favs.push({ name, q: q.toString() }); saveFavs(favs); renderViews();
    }
  });
}

// ---------- Exportar PNG / PDF ----------
// Se vuelve a dibujar cada mapa en un lienzo grande (1200 px de ancho) y se compone una imagen con la cabecera de cada mapa
// (variable, salida, alcance, filtros), el mapa, su leyenda y sus notas. El PDF es una página con esa imagen (JPEG) escrita a mano.
// Filas de una leyenda: [{bar, left, right}] y notas; los compuestos tienen una fila (.lgrow) por barra, el resto una sola.
function legendRows(el) {
  const rowsEl = [...el.querySelectorAll(":scope > .lgrow")], one = (c) => {
    const ch = [...c.children]; return { bar: ch.find(x => x.tagName === "CANVAS"), left: ch.find(x => x.tagName === "SPAN" && !x.className)?.textContent ?? "", right: ch.find(x => x.className === "r")?.textContent ?? "" };
  };
  return { rows: rowsEl.length ? rowsEl.map(one) : [one(el)], notes: [...el.querySelectorAll(":scope > .note")].map(x => x.textContent) };
}
function wrapText(ctx, text, maxW) {
  const lines = []; let cur = "";
  for (const w of text.split(/\s+/)) { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  return lines;
}
function composeExport() {
  const W = 1200, CSS_W = 480, DPR = W / CSS_W, M = 48, GAP = 48, FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
  const cols = panels.map(p => {
    const tmp = { kind: p.kind, ctx: p.ctx, canvas: document.createElement("canvas"), xh: {}, caption: document.createElement("div"), legend: document.createElement("div"), exportCssW: CSS_W, exportDpr: DPR };
    withCtx(p.ctx, () => drawPanel(tmp));
    const t = sel => tmp.caption.querySelector(sel)?.textContent?.trim() ?? "";
    const lg = legendRows(tmp.legend);
    return { map: tmp.canvas, vt: t(".vt"), kd: t(".kd"), run: t(".run"), fc: t(".fc"), flt: t(".flt"), rows: lg.rows, notes: lg.notes };
  });
  const probe = document.createElement("canvas").getContext("2d"); probe.font = `22px ${FONT}`;
  const colH = cols.map(c => 150 + c.map.height + 24 + c.rows.length * 62 + c.notes.reduce((h, n) => h + wrapText(probe, n, W).length * 30, 0));
  const H = M + Math.max(...colH) + 70, TW = M * 2 + cols.length * W + (cols.length - 1) * GAP;
  const cv = document.createElement("canvas"); cv.width = TW; cv.height = H;
  const g = cv.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, TW, H); g.textBaseline = "alphabetic";
  cols.forEach((c, n) => {
    const x0 = M + n * (W + GAP); let y = M;
    g.fillStyle = "#1b1f24"; g.font = `700 44px ${FONT}`; g.fillText(c.vt, x0, y + 40);
    if (c.kd) { const tx = x0 + g.measureText(c.vt).width + 18; g.font = `600 22px ${FONT}`; const w = g.measureText(c.kd).width + 26;
      g.fillStyle = "#dbe5f3"; g.beginPath(); g.roundRect(tx, y + 12, w, 36, 18); g.fill(); g.fillStyle = "#1b1f24"; g.fillText(c.kd, tx + 13, y + 38); }
    g.font = `26px ${FONT}`; g.fillStyle = "#5d6670"; g.fillText(c.run, x0, y + 78);
    g.fillStyle = "#1b1f24"; g.fillText(c.fc, x0, y + 110);
    g.fillStyle = "#256abf"; g.fillText(c.flt, x0, y + 142);
    y += 150; g.fillStyle = "#f0efec"; g.fillRect(x0, y, W, c.map.height); g.drawImage(c.map, x0, y); // el fondo del mapa, como en pantalla y += c.map.height + 12;
    for (const row of c.rows) {
      g.imageSmoothingEnabled = false; g.drawImage(row.bar, x0, y, W, 20); g.imageSmoothingEnabled = true; g.strokeStyle = "#c9ced6"; g.lineWidth = 1; g.strokeRect(x0 + 0.5, y + 0.5, W - 1, 19);
      y += 20 + 30; g.font = `22px ${FONT}`; g.fillStyle = "#5d6670"; g.textAlign = "left"; g.fillText(row.left, x0, y); g.textAlign = "right"; g.fillText(row.right, x0 + W, y); g.textAlign = "left"; y += 12;
    }
    for (const note of c.notes) for (const line of wrapText(g, note, W)) { y += 30; g.fillText(line, x0, y); }
  });
  g.font = `20px ${FONT}`; g.fillStyle = "#5d6670"; g.textAlign = "left";
  g.fillText(`Visor de datos UKV · Datos: Met Office, modelo UKV 2 km (CC BY-SA 4.0), sin garantía · Generado ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, M, H - 28);
  return cv;
}
const exportName = ext => {
  const c = readControls(), v = $("variable").value + (state.dual ? "-" + $("variable2").value : "");
  return `ukv_${v}_${$("date").value.replaceAll("-", "")}_${$("run").value}Z_${mosaicOn() ? `${EN ? "mosaic" : "mosaico"}${state.mosaic}` : `+${c.lead ?? 0}h`}.${ext}`;
};
function download(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
// PDF mínimo con una imagen JPEG por página: catálogo, páginas y, por página, contenido e imagen (DCTDecode).
function jpegsToPdf(items) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0; const push = d => { const b = typeof d === "string" ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };
  const N = items.length, pageId = i => 3 + 3 * i; // página, contenido, imagen
  push("%PDF-1.4\n");
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Kids [${items.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${N} >>`));
  items.forEach(({ jpeg, w: iw, h: ih }, i) => {
    const land = iw >= ih, PW = land ? 842 : 595, PH = land ? 595 : 842, MG = 20, sc = Math.min((PW - 2 * MG) / iw, (PH - 2 * MG) / ih), w = iw * sc, h = ih * sc, x = (PW - w) / 2, y = (PH - h) / 2;
    const content = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
    obj(pageId(i), () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${pageId(i) + 2} 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`));
    obj(pageId(i) + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(pageId(i) + 2, () => { push(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); push(jpeg); push("\nendstream"); });
  });
  const total = 3 + 3 * N, xref = len; push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(String(offs[n]).padStart(10, "0") + " 00000 n \n");
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: "application/pdf" });
}
const jpegToPdf = (jpeg, iw, ih) => jpegsToPdf([{ jpeg, w: iw, h: ih }]);
// Los 6 recuadros de un mosaico, dibujados fuera de pantalla (para exportar sin tocar lo que se ve).
function mosaicTileCanvases(ctxs) {
  const CSS_W = 330, DPR = 2.1;
  return ctxs.map(ctx => { const tmp = { kind: "a", ctx, canvas: document.createElement("canvas"), xh: {}, caption: document.createElement("div"), legend: document.createElement("div"), exportCssW: CSS_W, exportDpr: DPR, noCities: true }; withCtx(ctx, () => drawPanel(tmp)); return tmp.canvas; });
}
const EXPORT_FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
// Mosaico: los 6 recuadros en una cuadrícula de 3 × 2 con título y leyenda comunes (cada recuadro lleva su etiqueta de hora).
// `head` = { vt, kd, run }; `showLegend` = false omite la leyenda (en la exportación de los 3 mosaicos va una sola vez al final).
function composeMosaicExport(tiles, head, { legend = true, footer = true, cols = 3, rows = 2, legendBottom = false } = {}) {
  const GAP = 10, M = 40, FONT = EXPORT_FONT;
  const tw = tiles[0].width, th = tiles[0].height, LGAP = 36; // leyenda en una columna a la derecha (apaisada) o, con legendBottom, en una fila bajo la rejilla
  const gridW = cols * tw + (cols - 1) * GAP, headH = 110, gridH = rows * th + (rows - 1) * GAP;
  const lg = document.createElement("div"); if (legend) compositeLegend(lg, state.cfg);
  const { rows: lrows, notes } = legend ? legendRows(lg) : { rows: [], notes: [] }, bars = lrows.map(r => r.bar);
  const LW = legendBottom && bars.length ? Math.min(Math.round(tw * 0.95), Math.floor((gridW - (bars.length - 1) * LGAP) / bars.length)) : Math.round(tw * 0.95);
  const probe = document.createElement("canvas").getContext("2d"); probe.font = `20px ${FONT}`;
  const noteLines = notes.flatMap(n => wrapText(probe, n, legendBottom ? gridW : LW));
  const legH = legend && legendBottom ? 24 + (bars.length ? 84 : 0) + (noteLines.length ? 10 + noteLines.length * 28 : 0) : 0;
  const TW = M * 2 + gridW + (legend && !legendBottom ? LGAP + LW : 0), H = M + headH + gridH + legH + (footer ? 70 : 30);
  const cv = document.createElement("canvas"); cv.width = TW; cv.height = H; const g = cv.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, TW, H);
  g.fillStyle = "#1b1f24"; g.font = `700 40px ${FONT}`; g.fillText(head.vt, M, M + 36);
  g.font = `26px ${FONT}`; g.fillStyle = "#5d6670"; g.fillText(`${head.kd} · ${head.run}`, M, M + 80);
  tiles.forEach((t, i) => { g.drawImage(t, M + (i % cols) * (tw + GAP), M + headH + Math.floor(i / cols) * (th + GAP)); });
  const lx0 = legendBottom ? M : M + gridW + LGAP; let y = legendBottom ? M + headH + gridH + 24 : M + headH + 6;
  // con la leyenda abajo, las barras van una junto a otra
  bars.forEach((b, i) => {
    const lx = legendBottom ? lx0 + i * (LW + LGAP) : lx0;
    g.imageSmoothingEnabled = false; g.drawImage(b, lx, y, LW, 20); g.imageSmoothingEnabled = true; g.strokeStyle = "#c9ced6"; g.lineWidth = 1; g.strokeRect(lx + 0.5, y + 0.5, LW - 1, 19);
    g.font = `22px ${FONT}`; g.fillStyle = "#5d6670"; g.textAlign = "left"; g.fillText(lrows[i].left, lx, y + 48); g.textAlign = "right"; g.fillText(lrows[i].right, lx + LW, y + 48); g.textAlign = "left"; if (!legendBottom) y += 84;
  });
  if (legendBottom && bars.length) y += 84;
  g.font = `20px ${FONT}`; g.fillStyle = "#5d6670"; y += 10; for (const line of noteLines) { g.fillText(line, lx0, y); y += 28; }
  if (footer) g.fillText(`Visor de datos UKV · Datos: Met Office, modelo UKV 2 km (CC BY-SA 4.0), sin garantía · Generado ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`, M, H - 28);
  return cv;
}
const liveMosaicHead = () => { const h = $("mosaicHead"); return { vt: h.querySelector(".vt")?.textContent ?? "", kd: h.querySelector(".kd")?.textContent ?? "", run: h.querySelector(".run")?.textContent ?? "" }; };
// Los tres mosaicos (cada uno desde su propio alcance) en una sola imagen: se bajan y dibujan de uno en uno para no acumular memoria.
// Contextos de recuadro (uno por alcance) a partir de los campos ya descargados.
function tileCtxs(c, cfg, leads, sets) {
  return leads.map((l, i) => { const x = newCtx(), t = c.tA + l * HOUR;
    Object.assign(x, { cfg, filter: state.filter, layers: compute(cfg, sets[i], null, state.orog), meta: { a: { run: `salida ${shortStamp(c.tA)}`, fc: fcText(c.tA, l), tileLabel: tileLabel(t) } }, images: {}, arrowCache: new Map(), contourCache: {}, marksCache: {}, shown: { a: true, b: false, diff: false } }); return x; });
}
// Guarda páginas ya compuestas (lienzos) como un PNG con todas apiladas o como un PDF de varias páginas.
async function savePages(pages, format, base) {
  if (format === "png") {
    const GAP = 30, W = Math.max(...pages.map(p => p.width)), H = pages.reduce((a, p) => a + p.height, 0) + GAP * (pages.length - 1);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    let y = 0; for (const p of pages) { g.drawImage(p, 0, y); y += p.height + GAP; }
    download(await new Promise(r => cv.toBlob(r, "image/png")), base + ".png");
  } else {
    const jpegs = [];
    for (const p of pages) jpegs.push({ jpeg: new Uint8Array(await (await new Promise(r => p.toBlob(r, "image/jpeg", 0.92))).arrayBuffer()), w: p.width, h: p.height });
    download(jpegsToPdf(jpegs), base + ".pdf");
  }
}
async function composeAllMosaics() {
  const c = readControls(), cfg = c.cfg, start = c.lead, ns = [1, 2, 3].filter(n => mosaicLeads(start, n).every(l => l <= MAX_LEAD && leadExists(cfg, l)));
  if (!ns.length) throw new Error("no hay alcances suficientes para ningún mosaico");
  const st = await loadStatics(c.tA, false); if (!state.orog) state.orog = st.orog; if (!state.land) state.land = st.land; rebuildCellMask();
  const pages = [];
  for (const [k, n] of ns.entries()) {
    const tl = mosaicLeads(start, n), sets = new Array(MOSAIC_N), queue = [...sets.keys()]; let done = 0;
    const worker = async () => { while (queue.length) { const i = queue.shift(); sets[i] = await loadSet(c.tA, tl[i], cfg); setProgress(`Exportando mosaico ${k + 1}/${ns.length}: descargando ${++done}/${MOSAIC_N}…`); } };
    await Promise.all([worker(), worker()]);
    const ctxs = tileCtxs(c, cfg, tl, sets);
    const cvs = mosaicTileCanvases(ctxs);
    pages.push({ cvs, head: { vt: cfg.label, kd: `Mosaico ${n}/3`, run: `UKV 2 km · salida ${shortStamp(c.tA)} · ${fcText(c.tA, tl[0])} → ${fcText(c.tA, tl[MOSAIC_N - 1])}` }, last: k === ns.length - 1 });
  }
  return { pages: pages.map(p => composeMosaicExport(p.cvs, p.head, { legend: !!cfg.comp && cfg.comp !== "cloudrain", footer: true })), skipped: [1, 2, 3].filter(n => !ns.includes(n)) };
}
async function exportAllMosaics(format) {
  const btn = $(format === "png" ? "mosaicPng3" : "mosaicPdf3"), old = btn.textContent; btn.textContent = "…"; $("mosaicexp").querySelectorAll("button").forEach(b => { b.disabled = true; });
  await new Promise(r => setTimeout(r, 30));
  try {
    const { pages, skipped } = await composeAllMosaics();
    const base = exportName(format).replace(/(mosaico|mosaic)\d/, EN ? "mosaics" : "mosaicos").replace(/\.\w+$/, "");
    await savePages(pages, format, base);
    setStatus(skipped.length ? `Mosaico${skipped.length > 1 ? "s" : ""} ${skipped.join(", ")} no exportado${skipped.length > 1 ? "s" : ""}: faltan alcances en esta salida.` : "");
  } catch (e) { setStatus("No se pudo exportar: " + e.message); }
  finally { btn.textContent = old; syncControls(); }
}
// ---------- Generador de mapas: varios fotogramas por página, en una cuadrícula ----------
const GEN_MAX = 60; // fotogramas por exportación (≈ 4 MB cada uno)
function genPlan() {
  const cfg = VARIABLES[$("variable").value], from = Number($("genFrom").value || currentLead()), to = Number($("genTo").value || from + 24), step = Number($("genStep").value);
  const [cols, rows] = $("genGrid").value.split("x").map(Number), leads = [];
  for (let l = from; l <= to && leads.length < GEN_MAX; l += step) if (l <= MAX_LEAD && l >= 0 && leadExists(cfg, l)) leads.push(l);
  return { cfg, leads, cols, rows, per: cols * rows };
}
function genInfo() {
  const { leads, per } = genPlan(), n = leads.length;
  $("genInfo").textContent = n ? (EN ? `${n} frame${n > 1 ? "s" : ""} · ${Math.ceil(n / per)} page${Math.ceil(n / per) > 1 ? "s" : ""} · ≈ ${n * 4} MB to download`
    : `${n} fotograma${n > 1 ? "s" : ""} · ${Math.ceil(n / per)} página${Math.ceil(n / per) > 1 ? "s" : ""} · ≈ ${n * 4} MB a descargar`) : "Ningún alcance disponible en ese intervalo.";
}
async function exportGenerator(format) {
  const { cfg, leads, cols, rows, per } = genPlan();
  if (!leads.length) { setStatus("Ningún alcance disponible en ese intervalo."); return; }
  const btns = [...$("mapgen").querySelectorAll("button")], old = $(format === "png" ? "genPng" : "genPdf").textContent; btns.forEach(b => { b.disabled = true; });
  await new Promise(r => setTimeout(r, 30));
  try {
    const c = readControls();
    const st = await loadStatics(c.tA, false); if (!state.orog) state.orog = st.orog; if (!state.land) state.land = st.land; rebuildCellMask();
    const pages = [], np = Math.ceil(leads.length / per); let done = 0;
    for (let pg = 0; pg < np; pg++) {
      const tl = leads.slice(pg * per, (pg + 1) * per), sets = new Array(tl.length), queue = [...sets.keys()];
      const worker = async () => { while (queue.length) { const i = queue.shift(); sets[i] = await loadSet(c.tA, tl[i], cfg); setProgress(EN ? `Generating maps: downloading ${++done}/${leads.length}…` : `Generando mapas: descargando ${++done}/${leads.length}…`); } };
      await Promise.all([worker(), worker()]);
      const cvs = mosaicTileCanvases(tileCtxs(c, cfg, tl, sets));
      pages.push(composeMosaicExport(cvs, { vt: cfg.label, kd: `${EN ? "Maps" : "Mapas"} ${pg + 1}/${np}`, run: `UKV 2 km · salida ${shortStamp(c.tA)} · ${fcText(c.tA, tl[0])}${tl.length > 1 ? ` → ${fcText(c.tA, tl[tl.length - 1])}` : ""}` }, { legend: $("genLegend").checked, legendBottom: true, footer: true, cols, rows }));
      setProgress(EN ? `Generating maps: page ${pg + 1}/${np} ready…` : `Generando mapas: página ${pg + 1}/${np} lista…`);
    }
    await savePages(pages, format, exportName(format).replace(/(mosaico|mosaic)\d/, EN ? "maps" : "mapas").replace(/\.\w+$/, ""));
    setStatus("");
  } catch (e) { setStatus("No se pudo generar: " + e.message); }
  finally { $(format === "png" ? "genPng" : "genPdf").textContent = old; syncControls(); }
}
async function exportMaps(format) {
  if (!state.layers || !panels.length) { setStatus("No hay mapas que exportar todavía."); return; }
  const btn = $(format === "png" ? "pngBtn" : "pdfBtn"), old = btn.textContent; btn.textContent = "…"; btn.disabled = true;
  await new Promise(r => setTimeout(r, 30)); // deja pintar el aviso antes del trabajo pesado
  try {
    const cv = mosaicOn() ? composeMosaicExport(mosaicTileCanvases(panels.map(p => p.ctx)), liveMosaicHead()) : composeExport();
    if (format === "png") download(await new Promise(r => cv.toBlob(r, "image/png")), exportName("png"));
    else {
      const jpeg = new Uint8Array(await (await new Promise(r => cv.toBlob(r, "image/jpeg", 0.92))).arrayBuffer());
      download(jpegToPdf(jpeg, cv.width, cv.height), exportName("pdf"));
    }
  } catch (e) { setStatus("No se pudo exportar: " + e.message); }
  finally { btn.textContent = old; btn.disabled = false; }
}

// ---------- Atajos de teclado ----------
const SHORTCUTS = [
  ["← →", "Alcance anterior / siguiente"], ["Mayús + ← →", "Saltar 24 h"], ["Inicio / Fin", "Primer / último alcance"],
  ["Espacio", "Reproducir / pausar los fotogramas"], ["[  ]", "Variable anterior / siguiente"],
  ["P", "Mostrar / ocultar el panel de ajustes"], ["1  2", "Una / dos variables"], ["B  D", "Salida anterior / diferencia (modo de una variable)"],
  ["I", "Isolíneas sí / no"], ["+  −  0", "Acercar / alejar / volver a la zona (también Ctrl + rueda, doble clic y arrastrar)"], ["T", "Tema: auto → claro → oscuro"], ["V", "Valores en el mapa: siguiente opción"], ["R", "Restablecer todos los ajustes"], ["?", "Esta ayuda"],
];
function initShortcuts() {
  $("helpList").innerHTML = SHORTCUTS.map(([k, d]) => `<dt>${k.split("  ").map(x => `<kbd>${x}</kbd>`).join(" ")}</dt><dd>${d}</dd>`).join("");
  $("helpBtn").onclick = () => $("help").showModal();
  $("helpClose").onclick = () => $("help").close();
  const click = sel => { const b = document.querySelector(sel); if (b && !b.disabled) b.click(); };
  const cycle = (id, d) => { // cambia la opción de un selector (agrupado o no) y avisa a sus manejadores
    const el = $(id), opts = [...el.options].filter(o => !o.disabled), i = opts.findIndex(o => o.value === el.value);
    el.value = opts[(i + d + opts.length) % opts.length].value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  document.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const t = e.target, tag = t.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || t.isContentEditable || $("help").open) return; // escribiendo o con la ayuda abierta
    const onSlider = t.id === "lead"; // el deslizador ya responde a las flechas, Inicio y Fin
    const key = e.key;
    let done = true;
    if (key === "ArrowLeft" || key === "ArrowRight") { if (onSlider) return; if (e.shiftKey) jumpLead(24, key === "ArrowRight" ? 1 : -1); else moveLead(key === "ArrowRight" ? 1 : -1); }
    else if (key === "Home" || key === "End") { if (onSlider) return; setLeadIndex(key === "Home" ? 0 : -1); }
    else if (key === " ") { if (tag === "BUTTON" || tag === "SUMMARY") return; setPlaying(!playing); }
    else if (key === "[" || key === "]") cycle("variable", key === "]" ? 1 : -1);
    else if (key === "p" || key === "P") click("#toggleCtl");
    else if (key === "1" || key === "2") click(`#modesw button[data-m="${key}"]`);
    else if ((key === "b" || key === "B") && !state.dual) click('#panels button[data-k="b"]');
    else if ((key === "d" || key === "D") && !state.dual) click('#panels button[data-k="diff"]');
    else if (key === "i" || key === "I") click(`#contoursw button[data-c="${state.contours ? 0 : 1}"]`);
    else if (key === "v" || key === "V") cycle("marks", 1);
    else if (key === "+" || key === "=") { if (state.layers) zoomAt(1.6, 0.5, 0.5); }
    else if (key === "-" || key === "_") { if (state.layers) zoomAt(1 / 1.6, 0.5, 0.5); }
    else if (key === "0") resetView();
    else if (key === "t" || key === "T") cycleTheme();
    else if (key === "r" || key === "R") for (const x of activeList.slice()) x.reset();
    else if (key === "?") $("help").showModal();
    else done = false;
    if (done) e.preventDefault();
  });
}

// ---------- Última salida disponible ----------
function fmtAge(ms) {
  const m = Math.max(0, Math.floor(ms / 60e3)), h = Math.floor(m / 60);
  return h ? `${h} h ${pad(m % 60)} min` : `${m} min`;
}
function updateLatestAge() {
  const t = defaultCycle(); if (t === undefined) return;
  const avail = t + AVAILABLE_AFTER_H * HOUR, d = new Date(t);
  const sel = Date.UTC(...$("date").value.split("-").map((x, i) => i === 1 ? x - 1 : +x)) + Number($("run").value) * HOUR;
  const isLatest = sel === t;
  $("gotoLatest").disabled = isLatest;
  $("latestAge").textContent = `${pad(d.getUTCHours())}Z ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} disponible desde hace ${fmtAge(Date.now() - avail)}` + (isLatest ? "" : " · mostrando una salida anterior");
}
function goToLatest() {
  const d = new Date(defaultCycle());
  $("date").value = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  $("run").value = pad(d.getUTCHours());
  refreshLeads(currentLead()); update(); updateLatestAge();
}

// ---------- Eventos ----------
function init() {
  const t = defaultCycle(), d = new Date(t);
  $("date").value = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  $("run").value = pad(d.getUTCHours());
  $("gotoLatest").addEventListener("click", goToLatest);
  for (const id of ["date", "run"]) $(id).addEventListener("input", updateLatestAge);
  setInterval(updateLatestAge, 30e3);
  setTimeout(updateLatestAge, 0);

  $("variable").innerHTML = GROUPS.map(g =>
    `<optgroup label="${g.label}">${Object.entries(VARIABLES).filter(([, v]) => v.group === g.id)
      .map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}</optgroup>`).join("");
  $("variable").value = DEFAULT_VARIABLE;
  $("ovvar").innerHTML = `<option value="same">La misma variable del mapa</option>` + $("variable").innerHTML; // variable de las isolíneas
  $("variable2").innerHTML = $("variable").innerHTML; $("variable2").value = "cloud"; // segunda variable del modo de dos variables
  $("region").innerHTML = REGION_GROUPS.map(g =>
    `<optgroup label="${g.label}">${g.regions.map(r => `<option value="${r.id}">${r.label}</option>`).join("")}</optgroup>`).join("");
  $("region").value = DEFAULT_REGION;
  syncControls();
  refreshLeads(DEFAULT_LEAD);
  buildPanels();
  syncFilterUI(0); syncFilterUI(1); initFilter(); initElev();
  // Secciones plegables del panel: se recuerda cuáles están abiertas; el resumen de lo activo se quita con un clic
  for (const d of document.querySelectorAll("#controls details.sec")) {
    try { const v = localStorage.getItem("ukv.sec." + d.dataset.sec); if (v !== null) d.open = v === "1"; } catch { /* sin almacenamiento */ }
    d.addEventListener("toggle", () => { try { localStorage.setItem("ukv.sec." + d.dataset.sec, d.open ? "1" : "0"); } catch { /* idem */ } });
  }
  $("active").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.reset !== undefined) for (const x of activeList.slice()) x.reset();
    else activeList[Number(b.dataset.i)]?.reset();
  });
  initLayout();

  $("variable").addEventListener("input", () => {
    const wasStatic = state.cfg?.static, st = isStatic();
    if (noCompare() && !state.dual) { // el relieve y los compuestos no se comparan: solo el mapa en bruto
      state.shown = { a: true, b: false, diff: false };
      $("panels").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.k === "a"));
      buildPanels();
    }
    const keep = currentLead(); refreshLeads(wasStatic ? DEFAULT_LEAD : keep); // al volver del relieve, el alcance por defecto
    syncControls();
    state.filter = { op: "none", v1: NaN, v2: NaN }; syncFilterUI(0); // otra variable, otra unidad: el filtro de valores se reinicia
    update();
  });
  $("variable2").addEventListener("input", () => {
    refreshLeads(currentLead()); syncControls();
    state.sec.filter = { op: "none", v1: NaN, v2: NaN }; syncFilterUI(1);
    update();
  });
  // Una variable (con salida anterior y diferencia) o dos variables (última salida de cada una, con filtros independientes)
  const setMode = dual => {
    if (dual === state.dual) return;
    state.dual = dual;
    if (dual) { state.savedShown = { ...state.shown }; state.shown = { a: true, b: false, diff: false }; }
    else if (state.savedShown) { state.shown = state.savedShown; state.savedShown = null; }
    $("modesw").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", (x.dataset.m === "2") === dual));
    $("panels").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", !!state.shown[x.dataset.k]));
    syncControls(); refreshLeads(currentLead()); buildPanels();
  };
  $("modesw").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if ((b.dataset.m === "2") === state.dual) return;
    setMode(b.dataset.m === "2"); update();
  });
  $("offset").addEventListener("input", () => { refreshLeads(currentLead()); update(); });
  for (const id of ["date", "run"]) $(id).addEventListener("input", () => { refreshLeads(currentLead()); update(); }); // la hora de la salida decide qué alcances caen en validHours
  try { const v = localStorage.getItem("ukv.frames"); if (v && [...$("frames").options].some(o => o.value === v)) { $("frames").value = v; refreshLeads(currentLead()); } } catch { /* sin almacenamiento */ }
  $("frames").addEventListener("input", () => {
    try { localStorage.setItem("ukv.frames", $("frames").value); } catch { /* idem */ }
    refreshLeads(currentLead()); update();
  });
  // El deslizador actualiza la etiqueta al instante y descarga al soltar/pausar, no en cada paso.
  let timer;
  $("lead").addEventListener("input", () => {
    setPlaying(false);
    $("leadLabel").textContent = fcText(runTime(), currentLead());
    clearTimeout(timer); timer = setTimeout(update, 150);
  });
  $("prev").onclick = () => moveLead(-1);
  $("next").onclick = () => moveLead(1);
  $("play").onclick = () => setPlaying(!playing);
  initShortcuts();
  initViews();
  $("pngBtn").onclick = () => exportMaps("png"); $("pdfBtn").onclick = () => exportMaps("pdf");
  document.addEventListener("pointerdown", e => { if (!e.target.closest("#maps canvas")) hideTip(); }); // un toque fuera de los mapas oculta el cuadro de valores
  // Tras elegir una opción, el selector suelta el foco: así las flechas y demás atajos siguen funcionando sin hacer clic fuera
  for (const el of document.querySelectorAll("#controls select, #date")) el.addEventListener("change", () => el.blur());

  try { state.contours = localStorage.getItem("ukv.contours") === "1"; } catch { /* sin almacenamiento */ }
  const syncContours = () => $("contoursw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", (b.dataset.c === "1") === state.contours));
  syncContours();
  $("contoursw").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    state.contours = b.dataset.c === "1"; syncContours();
    try { localStorage.setItem("ukv.contours", state.contours ? "1" : "0"); } catch { /* idem */ }
    if (state.ovKey !== "same") { refreshLeads(currentLead()); update(); } // isolíneas de otra variable: hay que cargar sus datos
    else drawAll();
  });
  $("mosaicsw").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    state.mosaic = Number(b.dataset.s);
    if (state.mosaic > 0 && state.region === "uk") { $("region").value = "uk-sq"; state.region = "uk-sq"; state.view = null; } // recuadros casi cuadrados
    refreshLeads(currentLead()); syncControls(); buildPanels(); update();
  });
  for (const id of ["genFrom", "genTo", "genStep", "genGrid"]) $(id).addEventListener("input", genInfo); genInfo();
  $("genPng").onclick = () => exportGenerator("png"); $("genPdf").onclick = () => exportGenerator("pdf");
  $("mosaicPng3").onclick = () => exportAllMosaics("png"); $("mosaicPdf3").onclick = () => exportAllMosaics("pdf");
  $("gridptsw").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    state.gridpts = b.dataset.g === "1";
    $("gridptsw").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", (x.dataset.g === "1") === state.gridpts));
    if (state.layers) drawAll();
  });
  $("borders").addEventListener("input", () => { state.borders = $("borders").value; if (state.layers) drawAll(); });
  $("ovvar").addEventListener("input", () => { state.ovKey = $("ovvar").value; refreshLeads(currentLead()); syncControls(); update(); });
  $("region").addEventListener("input", () => { state.region = $("region").value; state.view = null; state.scopeMaskCache = null; state.marksCache = {}; drawAll(); if (state.layers) drawStats(state.cfg, state.layers); }); // «zona visible» cambia el ámbito
  for (const [id, key] of [["marks", "marks"], ["scope", "scope"]]) {
    try { const v = localStorage.getItem("ukv." + key); if (v && [...$(id).options].some(o => o.value === v)) { $(id).value = v; state[key] = v; } } catch { /* sin almacenamiento */ }
    $(id).addEventListener("input", () => {
      const was = state[key];
      state[key] = $(id).value; state.marksCache = {};
      try { localStorage.setItem("ukv." + key, state[key]); } catch { /* idem */ }
      if (key === "marks" && (was === "highlow" || state.marks === "highlow")) { refreshLeads(currentLead()); update(); } // altas y bajas: hay que cargar la presión
      else if (state.layers) { drawAll(); drawStats(state.cfg, state.layers); }
    });
  }
  $("panels").addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    const k = b.dataset.k;
    if (state.shown[k] && Object.values(state.shown).filter(Boolean).length === 1) return; // al menos un mapa
    state.shown[k] = !state.shown[k];
    b.setAttribute("aria-pressed", state.shown[k]);
    syncControls(); refreshLeads(currentLead()); // sin salida anterior no hace falta que exista a +12 h, +24 h…
    buildPanels(); update(); // descarga la salida anterior solo si ahora hace falta
  });

  let raf;
  new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(drawAll); }).observe($("maps"));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { state.images = {}; drawAll(); });

  // ---- Enlace compartible: el estado de la vista va en la URL (#v=t&d=2026-10-18&r=15&l=24…) ----
  const syncContours2 = () => $("contoursw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", (b.dataset.c === "1") === state.contours));
  // Aplica a los controles el estado de la URL (lo que falte, por defecto: un enlace reproduce la vista, no los ajustes guardados).
  window.applyUrlState = () => {
    const q = new URLSearchParams(location.hash.slice(1));
    if (![...q.keys()].length) return false;
    const sel = (id, v, def) => { const el = $(id); el.value = [...el.options].some(o => o.value === v) ? v : def; };
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get("d") ?? "")) $("date").value = q.get("d");
    sel("run", q.get("r"), $("run").value);
    sel("variable", q.get("v"), DEFAULT_VARIABLE); sel("variable2", q.get("v2"), "cloud");
    setMode(q.get("m") === "2");
    sel("offset", q.get("o"), "12"); sel("frames", q.get("f"), "1");
    if (!state.dual) { // mapas a mostrar: letras a (última), b (anterior), d (diferencia)
      const p = q.get("p") ?? "a";
      state.shown = { a: p.includes("a"), b: p.includes("b"), diff: p.includes("d") };
      if (!state.shown.a && !state.shown.b && !state.shown.diff) state.shown.a = true;
      $("panels").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", !!state.shown[x.dataset.k]));
    }
    if (!state.dual && VARIABLES[$("variable").value].single) { // sin comparación
      state.shown = { a: true, b: false, diff: false };
      $("panels").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x.dataset.k === "a"));
    }
    sel("region", q.get("z"), DEFAULT_REGION); state.region = $("region").value;
    const zb = (q.get("zb") ?? "").split(",").map(Number);
    state.view = zb.length === 4 && zb.every(Number.isFinite) && zb[2] > 0 && zb[3] > 0 ? { sx: zb[0], sy: zb[1], sw: zb[2], sh: zb[3] } : null; // (se ajusta a la malla al dibujar)
    state.mosaic = [1, 2, 3].includes(Number(q.get("ms"))) ? Number(q.get("ms")) : 0;
    state.gridpts = q.get("gp") === "1"; $("gridptsw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", (b.dataset.g === "1") === state.gridpts));
    sel("borders", q.get("fr"), "none"); state.borders = $("borders").value;
    state.contours = q.get("c") === "1"; syncContours2();
    sel("ovvar", q.get("ov"), "same"); state.ovKey = $("ovvar").value;
    sel("marks", q.get("mk"), "none"); state.marks = $("marks").value;
    sel("scope", q.get("sc"), "view"); state.scope = $("scope").value;
    const parseFilter = t => { // "lt:0", "gt:20", "between:5:10"
      const [op, a, b] = (t ?? "").split(":");
      return ["lt", "gt", "between"].includes(op) && Number.isFinite(Number(a)) && a !== "" ? { op, v1: Number(a), v2: op === "between" && b !== undefined && b !== "" ? Number(b) : NaN } : { op: "none", v1: NaN, v2: NaN };
    };
    state.filter = parseFilter(q.get("fl")); state.sec.filter = parseFilter(q.get("fl2"));
    state.surface = ["land", "sea"].includes(q.get("su")) ? q.get("su") : "all";
    const [emin, emax] = (q.get("el") ?? ":").split(":").map(x => (x === "" || x === undefined ? NaN : Number(x)));
    state.elev = { min: emin, max: emax };
    syncControls(); buildPanels();
    refreshLeads(q.has("l") ? Number(q.get("l")) : DEFAULT_LEAD);
    syncFilterUI(0); syncFilterUI(1); syncElevUI();
    return true;
  };
  window.addEventListener("hashchange", () => { if (applyUrlState()) update(); }); // un enlace pegado con la página ya abierta
  applyUrlState();

  // ---- Tema: Auto / Claro / Oscuro ----
  const setTheme = t => {
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem("ukv.theme", t); } catch { /* sin almacenamiento */ }
    $("themesw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === t));
    state.images = {};
    if (state.layers) { drawAll(); drawArrowKey(); }
  };
  window.cycleTheme = () => { const order = ["auto", "light", "dark"], cur = document.documentElement.dataset.theme ?? "auto"; setTheme(order[(order.indexOf(cur) + 1) % 3]); };
  $("themesw").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setTheme(b.dataset.t); });
  $("themesw").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === (document.documentElement.dataset.theme ?? "auto")));

  $("shareBtn").onclick = async () => {
    syncUrl();
    const done = txt => { $("shareBtn").textContent = txt; setTimeout(() => { $("shareBtn").textContent = "🔗 Copiar enlace"; }, 1800); };
    try { await navigator.clipboard.writeText(location.href); done("✔ Enlace copiado"); }
    catch { window.prompt("Copia este enlace:", location.href); }
  };
  update();
}
init();
