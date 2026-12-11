// Lector de recortes del modelo global (worker). Los ficheros por niveles de presión pesan 270–430 MB, pero van troceados
// (un nivel = trozos de 128×128, comprimidos), así que se leen con peticiones HTTP por rangos: h5wasm abre un "fichero" cuyo
// contenido se pide a S3 por bloques de 256 KB (peticiones síncronas, posibles solo en un worker) y solo toca los trozos del recorte.
import h5wasm from "./vendor/h5wasm/hdf5_hl.js";
const { FS } = await h5wasm.ready;

const BLOCK = 256 * 1024;
let seq = 0;

function remoteFile(url) {
  const head = new XMLHttpRequest();
  head.open("HEAD", url, false); head.send(null);
  if (head.status < 200 || head.status >= 300) throw new Error("HEAD " + head.status);
  const length = Number(head.getResponseHeader("Content-Length")), blocks = new Map(), stats = { bytes: 0, requests: 0 };
  const fetchBlock = n => {
    let b = blocks.get(n);
    if (b) return b;
    const from = n * BLOCK, to = Math.min(length - 1, from + BLOCK - 1), x = new XMLHttpRequest();
    x.open("GET", url, false); x.setRequestHeader("Range", `bytes=${from}-${to}`); x.responseType = "arraybuffer"; x.send(null);
    if (x.status !== 206 && x.status !== 200) throw new Error("GET " + x.status);
    b = new Uint8Array(x.response); blocks.set(n, b); stats.bytes += b.length; stats.requests++;
    return b;
  };
  const name = `/r${++seq}.nc`;
  FS.createLazyFile("/", name.slice(1), url, true, false); // crea el nodo; se sustituye el contenido por lectura propia por bloques
  const node = FS.lookupPath(name).node;
  node.contents = { length, get: i => (i < 0 || i >= length ? undefined : fetchBlock((i / BLOCK) | 0)[i % BLOCK]) };
  // lectura rápida por bloques (la de Emscripten copia byte a byte con get())
  node.stream_ops = { ...node.stream_ops, read(stream, buffer, offset, len, position) {
    if (position >= length) return 0;
    const size = Math.min(length - position, len); let done = 0;
    while (done < size) {
      const p = position + done, b = fetchBlock((p / BLOCK) | 0), o = p % BLOCK, n = Math.min(b.length - o, size - done);
      buffer.set(b.subarray(o, o + n), offset + done); done += n;
    }
    return size;
  } };
  return { name, stats, close() { try { FS.unlink(name); } catch { /* ya no está */ } } };
}

// Devuelve el recorte [lat0, lat1] × [lon0, lon1] (grados, lon en −180…180) de la variable `varName`; con `level` (Pa) elige ese nivel.
function readCrop({ url, varName, level, box }) {
  const rf = remoteFile(url);
  try {
    const f = new h5wasm.File(rf.name, "r");
    try {
      const lat = f.get("latitude").value, lon = f.get("longitude").value;
      const lb = (arr, v) => { let a = 0, b = arr.length; while (a < b) { const m = (a + b) >> 1; if (arr[m] < v) a = m + 1; else b = m; } return a; };
      const i0 = lb(lat, box.lat0), i1 = lb(lat, box.lat1), j0 = lb(lon, box.lon0), j1 = lb(lon, box.lon1);
      const ds = f.get(varName);
      let ranges = [[i0, i1], [j0, j1]];
      if (ds.shape.length === 3) {
        const pr = f.get("pressure").value; let k = -1;
        for (let q = 0; q < pr.length; q++) if (Math.abs(pr[q] - level) < 1) k = q;
        if (k < 0) throw new Error("nivel no disponible");
        ranges = [[k, k + 1], ...ranges];
      }
      const data = Float32Array.from(ds.slice(ranges));
      return { lat: Float32Array.from(lat.slice(i0, i1)), lon: Float32Array.from(lon.slice(j0, j1)), data, bytes: rf.stats.bytes, requests: rf.stats.requests };
    } finally { f.close(); }
  } finally { rf.close(); }
}

self.onmessage = e => {
  const { id, ...req } = e.data;
  try { const r = readCrop(req); self.postMessage({ id, ...r }, [r.data.buffer, r.lat.buffer, r.lon.buffer]); }
  catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
};
self.postMessage({ ready: true });
