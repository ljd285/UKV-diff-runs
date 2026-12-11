// Visor sinóptico: presión a nivel del mar, T850 y Z500 del modelo global de 10 km del Met Office sobre el Atlántico Norte y Europa.
// Los datos se leen en un worker por rangos HTTP (ver gworker.js): solo se descargan los trozos del recorte (≈ 2–3 MB por campo).
import { smoothField, buildContours } from "./contours.js";

const EN = window.UKV_LANG === "en";
const BASE = "https://met-office-atmospheric-model-data.s3-eu-west-2.amazonaws.com/global-deterministic-10km";
const BOX = { lat0: 30, lat1: 80, lon0: -53, lon1: 47 }; // 100° × 50°, centrado en 55° N, 3° O (Reino Unido)
const HOUR = 3600e3;
const $ = id => document.getElementById(id);
const pad = (n, w = 2) => String(n).padStart(w, "0");
const FILES = {
  p: { file: "pressure_at_mean_sea_level", v: "air_pressure_at_sea_level", level: null, conv: x => x / 100 },        // hPa
  z: { file: "height_ASL_on_pressure_levels", v: "geopotential_height", level: 50000, conv: x => x / 10 },            // dam
  t: { file: "temperature_on_pressure_levels", v: "air_temperature", level: 85000, conv: x => x - 273.15 },           // °C
};
const VIEWS = { sfc: ["p"], up: ["z", "t"] };

// Alcances que existen: cada hora hasta +72 h, cada 3 h hasta +144 h y cada 6 h hasta +168 h.
const ALL_LEADS = [...Array(73).keys(), ...Array.from({ length: 24 }, (_, i) => 75 + 3 * i), 150, 156, 162, 168];

// ---------- Fechas ----------
const WD = EN ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MO = EN ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] : ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const stamp = t => { const d = new Date(t); return `${pad(d.getUTCHours())}Z ${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`; };
const cycleName = t => { const d = new Date(t); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}00Z`; };
const urlOf = (tRun, lead, file) => `${BASE}/${cycleName(tRun)}/${cycleName(tRun + lead * HOUR)}-PT${pad(lead, 4)}H00M-${file}.nc`;

// ---------- Worker ----------
const pool = [0, 1].map(() => { const w = new Worker("gworker.js", { type: "module" }); const o = { w, ready: new Promise(r => { w.addEventListener("message", e => { if (e.data.ready) r(); }, { once: true }); }), busy: Promise.resolve() }; return o; });
const pending = new Map(); let seq = 0, rr = 0;
for (const o of pool) o.w.addEventListener("message", e => { const p = pending.get(e.data.id); if (p) { pending.delete(e.data.id); e.data.error ? p.rej(new Error(e.data.error)) : p.res(e.data); } });
function readCrop(req) {
  const o = pool[rr++ % pool.length], id = ++seq;
  return o.ready.then(() => new Promise((res, rej) => { pending.set(id, { res, rej }); o.w.postMessage({ id, ...req, box: BOX }); }));
}

// ---------- Campos (con caché) ----------
const cache = new Map();
function getField(tRun, lead, kind) {
  const key = `${tRun}:${lead}:${kind}`;
  if (cache.has(key)) return cache.get(key);
  const f = FILES[kind];
  const prom = readCrop({ url: urlOf(tRun, lead, f.file), varName: f.v, level: f.level }).then(r => {
    const data = r.data.map(f.conv);
    return { data, lat: r.lat, lon: r.lon, nx: r.lon.length, ny: r.lat.length, bytes: r.bytes };
  });
  cache.set(key, prom); prom.catch(() => cache.delete(key));
  if (cache.size > 18) cache.delete(cache.keys().next().value);
  return prom;
}

// ---------- Estado y controles ----------
const state = { view: "sfc", fields: null, tRun: 0, lead: 0, token: 0, filter: { key: "p", op: "none", a: NaN, b: NaN }, scope: "all" };
// Variables que se pueden filtrar en cada vista, con sus atajos
const FVARS = { p: { label: "Presión (hPa)", unit: "hPa", dec: 0, presets: [["< 1000", "lt", 1000], ["< 990", "lt", 990], ["> 1030", "gt", 1030]] },
  t: { label: "T850 (°C)", unit: "°C", dec: 1, presets: [["< 0 °C", "lt", 0], ["< −5 °C", "lt", -5], ["< −10 °C", "lt", -10], ["> 10 °C", "gt", 10]] },
  z: { label: "Z500 (dam)", unit: "dam", dec: 0, presets: [["< 528", "lt", 528], ["< 540", "lt", 540], ["> 564", "gt", 564]] } };
const FVIEW = { sfc: ["p"], up: ["t", "z"] };
const SCOPES = { all: null, uk: { lon0: -11, lon1: 3, lat0: 49, lat1: 61 }, weu: { lon0: -12, lon1: 25, lat0: 35, lat1: 62 } };
const matcher = f => { const { op, a, b } = f; if (op === "lt" && Number.isFinite(a)) return v => v < a; if (op === "gt" && Number.isFinite(a)) return v => v > a;
  if (op === "between" && Number.isFinite(a) && Number.isFinite(b)) { const lo = Math.min(a, b), hi = Math.max(a, b); return v => v >= lo && v <= hi; } return null; };
const filterText = () => { const f = state.filter, m = matcher(f); if (!m) return ""; const u = FVARS[f.key].unit, n = FVARS[f.key].label.split(" ")[0];
  return `${n} ${f.op === "lt" ? "<" : f.op === "gt" ? ">" : ""} ${f.op === "between" ? `${Math.min(f.a, f.b)}–${Math.max(f.a, f.b)}` : f.a} ${u}`; };
let leads = [];
const runTime = () => { const [y, m, d] = $("date").value.split("-").map(Number); return Date.UTC(y, m - 1, d) + Number($("run").value) * HOUR; };
const setStatus = (msg, prog) => { const s = $("status"); s.textContent = msg; s.className = prog ? "prog" : ""; };
function buildLeads(want) {
  const step = Number($("step").value);
  leads = ALL_LEADS.filter(l => l % step === 0);
  $("lead").max = leads.length - 1;
  let best = 0; leads.forEach((l, i) => { if (Math.abs(l - want) < Math.abs(leads[best] - want)) best = i; });
  $("lead").value = best;
}
const currentLead = () => leads[Number($("lead").value)];
function saveHash() {
  const f = state.filter, m = matcher(f);
  history.replaceState(null, "", `#d=${$("date").value}&r=${$("run").value}&l=${currentLead()}&v=${state.view}&s=${$("step").value}&sc=${state.scope}${m ? `&fk=${f.key}&fo=${f.op}&fa=${f.a}${f.op === "between" ? `&fb=${f.b}` : ""}` : ""}`);
}

async function latestRun() { // la salida más reciente con ficheros: se sondean las últimas 8 (cada 6 h)
  const now = Date.now(), base = Math.floor(now / (6 * HOUR)) * 6 * HOUR;
  for (let k = 0; k < 8; k++) {
    const t = base - k * 6 * HOUR;
    try { const r = await fetch(urlOf(t, 0, FILES.p.file), { method: "HEAD" }); if (r.ok) return t; } catch { /* sigue */ }
  }
  return base - 12 * HOUR;
}

async function refresh() {
  const token = ++state.token, tRun = runTime(), lead = currentLead();
  state.tRun = tRun; state.lead = lead; saveHash();
  $("leadtxt").textContent = `+${lead} h · ${stamp(tRun + lead * HOUR)}`;
  setStatus(EN ? "Downloading the crop…" : "Descargando el recorte…", true);
  try {
    const kinds = VIEWS[state.view], fs = await Promise.all(kinds.map(k => getField(tRun, lead, k)));
    if (token !== state.token) return;
    state.fields = Object.fromEntries(kinds.map((k, i) => [k, fs[i]]));
    state.bytes = fs.reduce((a, f) => a + f.bytes, 0);
    draw($("map"), 1); renderStats(); setStatus(`${(state.bytes / 1e6).toFixed(1)} MB`);
  } catch (e) {
    if (token !== state.token) return;
    state.fields = null; draw($("map"), 1); renderStats();
    setStatus((EN ? "That run or lead time is not available: " : "No existe esa salida o ese alcance: ") + e.message);
  }
}

// ---------- Dibujo ----------
const COAST = await (await fetch("coast-world.json")).json();
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function ramp(stops, lo, hi) { // función valor → [r, g, b] con interpolación lineal entre paradas
  const cols = stops.map(hex);
  return v => { const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * (cols.length - 1), k = Math.min(cols.length - 2, Math.floor(t)), f = t - k; return cols[k].map((c, i) => c + (cols[k + 1][i] - c) * f); };
}
const T_STOPS = ["#313695", "#4575b4", "#74add1", "#abd9e9", "#e0f3f8", "#ffffbf", "#fee090", "#fdae61", "#f46d43", "#d73027", "#a50026"], T_RANGE = [-30, 20];
const P_STOPS = ["#4b6fa8", "#8eaed3", "#cfdcec", "#f2f5f9", "#f8f1e2", "#efe0bd"], P_RANGE = [965, 1045];
const tColor = ramp(T_STOPS, ...T_RANGE), pColor = ramp(P_STOPS, ...P_RANGE);
const PAD = { top: 62, bottom: 74, side: 12 };

function fieldImage(F, color, fv) { // fv: [campo, función] → las celdas que no cumplen el filtro se atenúan (80 % hacia el blanco)
  const { nx, ny, data } = F, img = new ImageData(nx, ny), DIM = 0.8;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = data[j * nx + i], o = ((ny - 1 - j) * nx + i) * 4; let c = Number.isFinite(v) ? color(v) : [255, 255, 255];
    if (fv && !fv[1](fv[0].data[j * nx + i])) c = c.map(x => x * (1 - DIM) + 255 * DIM);
    img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
  }
  const cv = document.createElement("canvas"); cv.width = nx; cv.height = ny; cv.getContext("2d").putImageData(img, 0, 0); return cv;
}
const contourCache = new WeakMap();
function contoursOf(F, levels, smooth) { // líneas en índices de malla; se guardan por campo y niveles
  const key = levels.join(",");
  let m = contourCache.get(F); if (!m) { m = {}; contourCache.set(F, m); }
  if (!m[key]) { let d = F.data; for (let s = 0; s < smooth; s++) d = smoothField(d, F.nx, F.ny); m[key] = buildContours(d, F.nx, F.ny, levels, 6); }
  return m[key];
}
const range = (a, b, s) => { const o = []; for (let v = a; v <= b + 1e-9; v += s) o.push(v); return o; };

function extrema(F) { // altas y bajas: máximos/mínimos locales en una malla reducida ×4 (radio ≈ 6°)
  const { nx, ny } = F, S = 4, mx = Math.floor(nx / S), my = Math.floor(ny / S), R = 10, g = new Float32Array(mx * my);
  for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) { let s = 0, n = 0; for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) { s += F.data[(j * S + b) * nx + i * S + a]; n++; } g[j * mx + i] = s / n; }
  const out = [];
  for (let j = 2; j < my - 2; j++) for (let i = 2; i < mx - 2; i++) { // la ventana se recorta en los bordes; no se marca el último par de celdas
    const c = g[j * mx + i]; let lo = true, hi = true;
    for (let b = Math.max(-R, -j); b <= Math.min(R, my - 1 - j) && (lo || hi); b++) for (let a = Math.max(-R, -i); a <= Math.min(R, mx - 1 - i); a++) { const v = g[(j + b) * mx + i + a]; if (v < c) lo = false; if (v > c) hi = false; if (!lo && !hi) break; }
    if (lo && c < 1012) out.push({ i: (i + .5) * S, j: (j + .5) * S, v: c, t: EN ? "L" : "B" });
    if (hi && c > 1018) out.push({ i: (i + .5) * S, j: (j + .5) * S, v: c, t: EN ? "H" : "A" });
  }
  return out;
}

function draw(cv, scale) {
  const W = Math.round(1200 * scale), mapW = W - 2 * PAD.side * scale, mapH = mapW * (BOX.lat1 - BOX.lat0) / ((BOX.lon1 - BOX.lon0) * Math.cos(55 * Math.PI / 180));
  const H = Math.round(mapH + (PAD.top + PAD.bottom) * scale);
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), X0 = PAD.side * scale, Y0 = PAD.top * scale, s = scale;
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  const px = lon => X0 + (lon - BOX.lon0) / (BOX.lon1 - BOX.lon0) * mapW, py = lat => Y0 + (BOX.lat1 - lat) / (BOX.lat1 - BOX.lat0) * mapH;
  const FONT = "system-ui, sans-serif";
  const title = state.view === "sfc" ? (EN ? "Mean sea level pressure" : "Presión a nivel del mar") : (EN ? "T850 and Z500" : "T850 y Z500");
  g.fillStyle = "#1b1f24"; g.font = `700 ${22 * s}px ${FONT}`; g.fillText(`${title} · ${EN ? "global model 10 km" : "modelo global 10 km"}`, X0, 28 * s);
  g.fillStyle = "#5d6670"; g.font = `${14 * s}px ${FONT}`;
  g.fillText(`${EN ? "run" : "salida"} ${stamp(state.tRun)} · +${state.lead} h · ${EN ? "valid" : "válido"} ${stamp(state.tRun + state.lead * HOUR)}${filterText() ? ` · ${EN ? "highlighted" : "resaltado"}: ${filterText()}` : ""}`, X0, 50 * s);
  g.save(); g.beginPath(); g.rect(X0, Y0, mapW, mapH); g.clip();
  const fs = state.fields, ref = fs && Object.values(fs)[0];
  const gx = F => (i => px(F.lon[0] + i * (F.lon[F.nx - 1] - F.lon[0]) / (F.nx - 1))), gy = F => (j => py(F.lat[0] + j * (F.lat[F.ny - 1] - F.lat[0]) / (F.ny - 1)));
  if (fs) {
    const F0 = state.view === "sfc" ? fs.p : fs.t, color = state.view === "sfc" ? pColor : tColor, fm = matcher(state.filter);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(fieldImage(F0, color, fm && fs[state.filter.key] ? [fs[state.filter.key], fm] : null), px(F0.lon[0]), py(F0.lat[F0.ny - 1]), px(F0.lon[F0.nx - 1]) - px(F0.lon[0]), py(F0.lat[0]) - py(F0.lat[F0.ny - 1]));
  }
  g.lineJoin = "round"; g.strokeStyle = "#2b2b2b"; g.lineWidth = 0.9 * s;
  for (const l of COAST) { g.beginPath(); l.forEach(([lo, la], k) => k ? g.lineTo(px(lo), py(la)) : g.moveTo(px(lo), py(la))); g.stroke(); }
  const placed = []; // etiquetas ya colocadas (misma altura: ≥ 230 px de distancia; distinta: ≥ 60 px)
  const lines = (F, levels, major, labelEvery, color, dash, smooth) => {
    const X = gx(F), Y = gy(F), m = contoursOf(F, levels, smooth);
    g.strokeStyle = color; g.setLineDash(dash.map(d => d * s));
    for (const [lv, a] of m) {
      g.lineWidth = (major(lv) ? 1.7 : 0.8) * s; g.beginPath();
      for (let q = 0; q < a.length; q += 5) { g.moveTo(X(a[q]), Y(a[q + 1])); g.lineTo(X(a[q + 2]), Y(a[q + 3])); }
      g.stroke();
    }
    g.setLineDash([]);
    if (!labelEvery) return;
    g.font = `${11 * s}px ${FONT}`; g.textAlign = "center"; g.textBaseline = "middle";
    for (const [lv, a] of m) {
      if (lv % labelEvery) continue;
      for (let q = 0; q < a.length; q += 5) {
        const x1 = X(a[q]), y1 = Y(a[q + 1]), x2 = X(a[q + 2]), y2 = Y(a[q + 3]), mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        if (placed.some(p => Math.hypot(p[0] - mx, p[1] - my) < (p[2] === lv ? 230 : 60) * s) || mx < X0 + 20 * s || mx > X0 + mapW - 20 * s || my < Y0 + 12 * s || my > Y0 + mapH - 12 * s) continue;
        placed.push([mx, my, lv]);
        let ang = Math.atan2(y2 - y1, x2 - x1); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
        g.save(); g.translate(mx, my); g.rotate(ang); g.lineWidth = 3.5 * s; g.strokeStyle = "rgba(255,255,255,.85)"; g.strokeText(String(lv), 0, 0); g.fillStyle = color; g.fillText(String(lv), 0, 0); g.restore();
      }
    }
    g.textAlign = "start"; g.textBaseline = "alphabetic";
  };
  if (fs && state.view === "sfc") {
    lines(fs.p, range(940, 1070, 4), v => v % 20 === 0, 20, "#1b2a49", [], 1);
    for (const e of extrema(fs.p)) {
      const x = gx(fs.p)(e.i), y = gy(fs.p)(e.j), c = e.t === "B" || e.t === "L" ? "#c1121f" : "#1d4ed8";
      g.font = `700 ${22 * s}px ${FONT}`; g.textAlign = "center"; g.fillStyle = c; g.strokeStyle = "rgba(255,255,255,.9)"; g.lineWidth = 3 * s; g.strokeText(e.t, x, y); g.fillText(e.t, x, y);
      g.font = `${11 * s}px ${FONT}`; g.strokeText(e.v.toFixed(0), x, y + 16 * s); g.fillText(e.v.toFixed(0), x, y + 16 * s); g.textAlign = "start";
    }
  } else if (fs) {
    lines(fs.t, [0], () => true, 0, "#7b1fa2", [], 1);
    lines(fs.z, range(450, 600, 6), v => v % 30 === 0, 12, "#111", [], 1);
  }
  g.restore();
  const sb = SCOPES[state.scope]; // recuadro de la zona de las estadísticas
  if (sb) { g.save(); g.strokeStyle = "#d6246e"; g.lineWidth = 1.6 * s; g.setLineDash([7 * s, 5 * s]); g.strokeRect(px(sb.lon0), py(sb.lat1), px(sb.lon1) - px(sb.lon0), py(sb.lat0) - py(sb.lat1)); g.restore(); }
  g.strokeStyle = "#9aa3ad"; g.lineWidth = 1 * s; g.strokeRect(X0, Y0, mapW, mapH);
  // leyenda
  const lx = X0, ly = Y0 + mapH + 22 * s, lw = 300 * s, color = state.view === "sfc" ? pColor : tColor, [lo, hi] = state.view === "sfc" ? P_RANGE : T_RANGE;
  const bar = g.createLinearGradient(lx, 0, lx + lw, 0); for (let k = 0; k <= 20; k++) { const c = color(lo + (hi - lo) * k / 20); bar.addColorStop(k / 20, `rgb(${c.map(Math.round)})`); }
  g.fillStyle = bar; g.fillRect(lx, ly, lw, 14 * s); g.strokeStyle = "#c9ced6"; g.strokeRect(lx, ly, lw, 14 * s);
  g.fillStyle = "#5d6670"; g.font = `${12 * s}px ${FONT}`; const unit = state.view === "sfc" ? "hPa" : "°C";
  g.fillText(`${lo} ${unit}`, lx, ly + 30 * s); g.textAlign = "right"; g.fillText(`${hi} ${unit}`, lx + lw, ly + 30 * s); g.textAlign = "start";
  g.fillText(state.view === "sfc"
    ? (EN ? "Isobars every 4 hPa (bold every 20). H/L: highs and lows with their central pressure." : "Isobaras cada 4 hPa (gruesas cada 20). A/B: altas y bajas con su presión central.")
    : (EN ? "T850 in colour (purple line: 0 °C). Z500 contours every 6 dam (bold every 30)." : "T850 en color (línea violeta: 0 °C). Z500 en isolíneas cada 6 dam (gruesas cada 30)."), lx + lw + 24 * s, ly + 11 * s);
  g.fillText(EN ? "UKV data viewer · Data: Met Office global model 10 km (CC BY-SA 4.0), no warranty" : "Visor de datos UKV · Datos: Met Office, modelo global 10 km (CC BY-SA 4.0), sin garantía", lx + lw + 24 * s, ly + 30 * s);
  cv._geo = { X0, Y0, mapW, mapH, s };
}

// ---------- Estadísticas ----------
const place = (F, k) => { const i = k % F.nx, j = (k / F.nx) | 0, la = F.lat[j], lo = F.lon[i]; return `${Math.abs(la).toFixed(1)}°${la >= 0 ? "N" : "S"} ${Math.abs(lo).toFixed(1)}°${lo >= 0 ? "E" : (EN ? "W" : "O")}`; };
function renderStats() {
  const el = $("stats"), fs = state.fields;
  if (!fs) { el.innerHTML = ""; return; }
  const F0 = Object.values(fs)[0], { nx, ny } = F0, sb = SCOPES[state.scope] ?? BOX;
  const dlat = (F0.lat[ny - 1] - F0.lat[0]) / (ny - 1), dlon = (F0.lon[nx - 1] - F0.lon[0]) / (nx - 1);
  const rowArea = Float64Array.from(F0.lat, la => (111.195 * Math.abs(dlat)) * (111.195 * Math.abs(dlon) * Math.cos(la * Math.PI / 180)));
  const cells = []; // índices de las celdas dentro de la zona
  for (let j = 0; j < ny; j++) { if (F0.lat[j] < sb.lat0 || F0.lat[j] > sb.lat1) continue; for (let i = 0; i < nx; i++) if (F0.lon[i] >= sb.lon0 && F0.lon[i] <= sb.lon1) cells.push(j * nx + i); }
  let total = 0; for (const k of cells) total += rowArea[(k / nx) | 0];
  const share = test => { let a = 0; for (const k of cells) if (test(k)) a += rowArea[(k / nx) | 0]; return total ? `${(100 * a / total).toFixed(1)} % <small>≈ ${String(Math.round(a)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")} km²</small>` : "—"; };
  const ext = (key, dec, unit) => { const d = fs[key].data; let mn = Infinity, mx = -Infinity, kmn = -1, kmx = -1; for (const k of cells) { const v = d[k]; if (v < mn) { mn = v; kmn = k; } if (v > mx) { mx = v; kmx = k; } }
    return cells.length ? [[`${FVARS[key].label.split(" ")[0]} · ${EN ? "minimum" : "mínima"}`, `${mn.toFixed(dec)} ${unit} <small>${place(F0, kmn)}</small>`], [`${FVARS[key].label.split(" ")[0]} · ${EN ? "maximum" : "máxima"}`, `${mx.toFixed(dec)} ${unit} <small>${place(F0, kmx)}</small>`]] : []; };
  const below = (key, v) => k => fs[key].data[k] < v, above = (key, v) => k => fs[key].data[k] > v;
  let tiles = [];
  if (state.view === "sfc") {
    const ex = extrema(fs.p).filter(e => { const la = F0.lat[0] + e.j * dlat, lo = F0.lon[0] + e.i * dlon; return la >= sb.lat0 && la <= sb.lat1 && lo >= sb.lon0 && lo <= sb.lon1; });
    tiles = [...ext("p", 1, "hPa"), ["Presión < 1000 hPa", share(below("p", 1000))], ["Presión < 990 hPa", share(below("p", 990))], ["Presión > 1030 hPa", share(above("p", 1030))],
      [EN ? "Lows / highs" : "Bajas / altas", `${ex.filter(e => e.t === "B" || e.t === "L").length} / ${ex.filter(e => e.t === "A" || e.t === "H").length}`]];
  } else {
    tiles = [...ext("t", 1, "°C"), ["T850 < 0 °C", share(below("t", 0))], ["T850 < −10 °C", share(below("t", -10))], ...ext("z", 0, "dam"), ["Z500 < 540 dam", share(below("z", 540))], ["Z500 > 564 dam", share(above("z", 564))]];
  }
  const fm = matcher(state.filter);
  if (fm && fs[state.filter.key]) tiles.push(["Celdas que cumplen el filtro", share(k => fm(fs[state.filter.key].data[k]))]);
  el.innerHTML = tiles.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join("");
}

// ---------- Filtro: controles ----------
function syncFilterUI() {
  const keys = FVIEW[state.view], f = state.filter;
  if (!keys.includes(f.key)) f.key = keys[0];
  $("fvar").innerHTML = keys.map(k => `<option value="${k}">${FVARS[k].label}</option>`).join(""); $("fvar").value = f.key;
  $("fop").value = f.op; $("fv1").disabled = f.op === "none"; $("fv2").hidden = f.op !== "between"; $("fv2").disabled = f.op !== "between";
  $("fv1").value = Number.isFinite(f.a) ? f.a : ""; $("fv2").value = Number.isFinite(f.b) ? f.b : "";
  $("fpresets").innerHTML = ""; for (const [label, op, v] of FVARS[f.key].presets) { const b = document.createElement("button"); b.textContent = label; b.onclick = () => { Object.assign(state.filter, { op, a: v, b: NaN }); syncFilterUI(); applyFilter(); }; $("fpresets").append(b); }
  const off = document.createElement("button"); off.textContent = "✕"; off.title = "Quitar el filtro"; off.onclick = () => { Object.assign(state.filter, { op: "none", a: NaN, b: NaN }); syncFilterUI(); applyFilter(); }; $("fpresets").append(off);
}
function applyFilter() { saveHash(); if (state.fields) { draw($("map"), 1); renderStats(); } }
$("fvar").onchange = () => { state.filter.key = $("fvar").value; Object.assign(state.filter, { op: "none", a: NaN, b: NaN }); syncFilterUI(); applyFilter(); };
$("fop").onchange = () => { state.filter.op = $("fop").value; syncFilterUI(); applyFilter(); };
$("fv1").oninput = () => { state.filter.a = $("fv1").value === "" ? NaN : Number($("fv1").value); applyFilter(); };
$("fv2").oninput = () => { state.filter.b = $("fv2").value === "" ? NaN : Number($("fv2").value); applyFilter(); };
$("scope").onchange = () => { state.scope = $("scope").value; saveHash(); if (state.fields) { draw($("map"), 1); renderStats(); } };

// ---------- Interacción ----------
const tip = $("tip");
$("map").addEventListener("mousemove", e => {
  const cv = $("map"), r = cv.getBoundingClientRect(), f = cv.width / r.width, G = cv._geo, fs = state.fields;
  if (!G || !fs) { tip.style.display = "none"; return; }
  const x = (e.clientX - r.left) * f, y = (e.clientY - r.top) * f;
  if (x < G.X0 || x > G.X0 + G.mapW || y < G.Y0 || y > G.Y0 + G.mapH) { tip.style.display = "none"; return; }
  const lon = BOX.lon0 + (x - G.X0) / G.mapW * (BOX.lon1 - BOX.lon0), lat = BOX.lat1 - (y - G.Y0) / G.mapH * (BOX.lat1 - BOX.lat0);
  const F0 = Object.values(fs)[0], i = Math.round((lon - F0.lon[0]) / (F0.lon[F0.nx - 1] - F0.lon[0]) * (F0.nx - 1)), j = Math.round((lat - F0.lat[0]) / (F0.lat[F0.ny - 1] - F0.lat[0]) * (F0.ny - 1));
  if (i < 0 || j < 0 || i >= F0.nx || j >= F0.ny) { tip.style.display = "none"; return; }
  const v = k => fs[k].data[j * fs[k].nx + i];
  const parts = [`${Math.abs(lat).toFixed(1)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? "E" : (EN ? "W" : "O")}`];
  if (fs.p) parts.push(`${EN ? "MSLP" : "Presión"} ${v("p").toFixed(1)} hPa`);
  if (fs.t) parts.push(`T850 ${v("t").toFixed(1)} °C`);
  if (fs.z) parts.push(`Z500 ${v("z").toFixed(0)} dam`);
  tip.textContent = parts.join(" · "); tip.style.display = "block";
  const cr = cv.parentElement.getBoundingClientRect();
  tip.style.left = Math.min(e.clientX - cr.left + 14, cr.width - tip.offsetWidth - 6) + "px"; tip.style.top = (e.clientY - cr.top + 14) + "px";
});
$("map").addEventListener("mouseleave", () => { tip.style.display = "none"; });
$("png").onclick = () => {
  if (!state.fields) return;
  const cv = document.createElement("canvas"); draw(cv, 2);
  cv.toBlob(b => { const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `sinoptico_${state.view}_${cycleName(state.tRun)}_+${state.lead}h.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }, "image/png");
  draw($("map"), 1);
};
$("viewsw").querySelectorAll("button").forEach(b => { b.onclick = () => { state.view = b.dataset.v; $("viewsw").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); Object.assign(state.filter, { op: "none", a: NaN, b: NaN }); syncFilterUI(); refresh(); }; });
const step = d => { const v = Math.min(Number($("lead").max), Math.max(0, Number($("lead").value) + d)); $("lead").value = v; refresh(); };
$("prev").onclick = () => step(-1); $("next").onclick = () => step(1);
let tm; $("lead").addEventListener("input", () => { $("leadtxt").textContent = `+${currentLead()} h · ${stamp(runTime() + currentLead() * HOUR)}`; clearTimeout(tm); tm = setTimeout(refresh, 250); });
$("date").onchange = $("run").onchange = () => refresh();
$("step").onchange = () => { buildLeads(currentLead()); refresh(); };

window.addEventListener("hashchange", () => location.reload());
// ---------- Arranque ----------
{
  const q = new URLSearchParams(location.hash.slice(1)); let t;
  if (q.get("d") && q.get("r") != null) { $("date").value = q.get("d"); $("run").value = q.get("r"); } else { t = await latestRun(); $("date").value = new Date(t).toISOString().slice(0, 10); $("run").value = String(new Date(t).getUTCHours()); }
  if (q.get("s")) $("step").value = q.get("s");
  if (q.get("v") && VIEWS[q.get("v")]) { state.view = q.get("v"); $("viewsw").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x.dataset.v === state.view)); }
  if (q.get("sc") && q.get("sc") in SCOPES) { state.scope = q.get("sc"); $("scope").value = state.scope; }
  if (q.get("fk") && FVARS[q.get("fk")] && FVIEW[state.view].includes(q.get("fk"))) Object.assign(state.filter, { key: q.get("fk"), op: q.get("fo") ?? "none", a: Number(q.get("fa")), b: q.get("fb") != null ? Number(q.get("fb")) : NaN });
  syncFilterUI();
  buildLeads(Number(q.get("l") ?? 12));
  refresh();
}
