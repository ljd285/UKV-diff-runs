// Catálogo de variables del visor. Para añadir una variable basta con una entrada en VARIABLES
// (y, si es un grupo nuevo, otra en GROUPS). Nada más del código depende de variables concretas.
//
// Campos:
//   label, group      Texto del selector y grupo (optgroup).
//   file              Nombre en el bucket: {validez}-PT{alcance}H00M-{file}.nc
//   unit              Unidad que se muestra.
//   factor, offset    Conversión del valor del fichero: mostrado = bruto * factor + offset
//                     (las diferencias solo usan factor).
//   decimals          Decimales al mostrar valores y estadísticas.
//   diffScale         Escala FIJA de la diferencia: ±diffScale en `unit` (para kind "vector": de 0 a diffScale).
//   palette           {map, diff}: nombres de paleta de docs/palettes.js para los mapas de cada salida y para la diferencia.
//                     `diff` es divergente (negativo → gris → positivo); para kind "vector" es secuencial (módulo, desde 0).
//   center            (opcional) valor en la unidad mostrada donde cae el centro de una paleta `map` divergente
//                     (p. ej. presión centrada en 1004 hPa); el rango [min, max] no tiene por qué ser simétrico.
//   filterPresets     Atajos del filtro de valores: [{label, op: "lt" | "gt" | "between", v, v2?}] en la unidad de los mapas
//                     (`viewUnit ?? unit`). En el visor el filtro admite además cualquier umbral escrito a mano.
//   accum             {hours, hourly, block, op, title}: acumulado de `hours` horas hasta la hora de validez, sumando ficheros.
//                     Hasta +54 h hay un fichero por hora (`hourly`); de +57 a +120 h, uno por cada 3 h (`block`).
//                     Sin `block`, todos los ficheros son horarios (p. ej. Tmáx/Tmín). `op`: "sum" (defecto), "max" o "min"; `title`: texto del encabezado.
//   validHours        (opcional) horas UTC de validez permitidas, p. ej. [0, 6, 12, 18]: solo se ofrecen los alcances que caen en ellas.
//   minValue          Valor mínimo mostrado (en la unidad de los mapas): las celdas por debajo no se pintan ni cuentan en
//                     las estadísticas; en la diferencia se omiten solo las celdas que están por debajo en ambas salidas.
//   maxValue          Valor máximo mostrado (en la unidad de los mapas): las celdas por encima no se pintan (se ve el fondo);
//                     solo afecta al dibujo, no a las estadísticas. En la diferencia se omiten si lo están en ambas salidas.
//   contour           {step, major, smooth?}: isolíneas cada `step` (en la unidad de los mapas), dentro del rango fijo; cada `major`-ésima
//                     línea es más gruesa y lleva el valor escrito; `range` = niveles solo dentro de [min, max] (por defecto, el rango de color); `smooth` = pasadas de suavizado previas (por defecto 1); `minSegs` = se descartan las líneas con menos segmentos (ruido).
//   filterable        (compuestos) true: el filtro de valores atenúa (no oculta) las celdas que no lo cumplen; actúa sobre la racha (viento) o la cota (nieve).
//   single            true: solo la última salida (sin salida anterior ni diferencia), como los mapas compuestos.
//   style             (compuestos) "dark" (por defecto) o "light": fondo oscuro con nubes en grises, o fondo claro con nubes en grises más oscuras.
//   kind "composite": mapa compuesto de varios campos; `comp` elige cuál ("cloudrain" por defecto, "snowlevel", "windgust", "storms") y `files` sus ficheros
//                     (un fichero puede ser {hourly, block, from}, como fileByLead; block null = sin fichero desde +57 h; from = primer alcance); se dibuja con un código propio (app.js).
//   static            true: no varía con la salida ni con el alcance (p. ej. el relieve). Se muestra solo en bruto,
//                     sin comparación, y se lee siempre del alcance 0.
//   range             Rango FIJO [min, max] de los mapas de cada salida, en la unidad mostrada (viewUnit para el viento).
//   thresh            Umbral para la estadística "celdas con |Δ| > umbral" (en `unit`).
//   pos, neg          Texto de "A es más ..." para diferencias positivas / negativas.
//   leads             "any": existe cada hora de 0 a 120 h.
//                     "std": cada hora hasta +54 h y cada 3 h de +57 h a +120 h (lo habitual).
//   minLead           Primer alcance disponible (por defecto 0).
//   kind              "scalar" (por defecto): un fichero, campo escalar.
//                     "wdiff":  viento; mapa = diferencia circular de dirección (°), enmascarada donde el viento es flojo.
//                     "vector": viento; mapa = módulo de la diferencia vectorial |A − B| (secuencial, desde 0).
//                     En ambos hay flechas de A y B, y las vistas A/B muestran la velocidad de fondo.
//   files             Para kind != "scalar": {dir, speed} en lugar de `file`.
//   viewUnit/viewDecimals/viewFactor  Unidad, decimales y factor (desde m/s) de los mapas de cada salida y del tooltip
//                     si difieren de `unit` (viento: mph).
//   minSpeed          (wdiff) velocidad mínima (m/s) en ambas pasadas para dibujar la diferencia de dirección.
//
// Cómo localizar variables nuevas: `node scripts/explore-bucket.mjs` lista las variables de un ciclo
// con su rango de alcances; el nombre interno y las unidades se ven abriendo un fichero (h5wasm/netCDF4).

export const GROUPS = [
  { id: "temp", label: "Temperatura" },
  { id: "pres", label: "Presión" },
  { id: "wind", label: "Viento a 10 m" },
  { id: "moist", label: "Humedad y nubes" },
  { id: "precip", label: "Precipitación" },
  { id: "snow", label: "Nieve" },
  { id: "vis", label: "Visibilidad y niebla" },
  { id: "inest", label: "Inestabilidad" },
  { id: "terrain", label: "Terreno" },
  { id: "comp", label: "Compuestos" },
];

const KELVIN = { factor: 1, offset: -273.15, unit: "°C", decimals: 1, diffScale: 3, range: [-10, 30], thresh: 1, pos: "más cálida", neg: "más fría",
  palette: { map: "clasica", diff: "azul-rojo" } };

// Base común de los acumulados de precipitación (equivalente líquido). Los ficheros vienen en metros: × 1000 = mm.
const ACCUM = hours => ({
  group: "precip", leads: "std", accum: { hours, hourly: "precipitation_accumulation-PT01H", block: "precipitation_accumulation-PT03H" },
  unit: "mm", factor: 1000, offset: 0, decimals: 1, palette: { map: "radar", diff: "brbg" }, pos: "más lluvia", neg: "menos lluvia", minValue: 0.1,
});

// Acumulados de nieve (equivalente líquido, m → mm), mismos ficheros PT01H / PT03H que la precipitación.
const SNOWACC = hours => ({
  group: "snow", leads: "std", accum: { hours, hourly: "snowfall_accumulation-PT01H", block: "snowfall_accumulation-PT03H" },
  unit: "mm", factor: 1000, offset: 0, decimals: 1, palette: { map: "nieve", diff: "brbg" }, pos: "más nieve", neg: "menos nieve", minValue: 0.1,
});

// Nubosidad por capas (baja / media / alta): mismas unidad, escalas y paleta que la nubosidad total.
const CLOUD_BASE = {
  group: "moist", leads: "std", unit: "%", factor: 100, offset: 0, decimals: 0, diffScale: 25, range: [0, 100],
  palette: { map: "sol-nube", diff: "puor" }, thresh: 25, pos: "más nublada", neg: "más despejada",
};

export const VARIABLES = {
  t:    { ...KELVIN, label: "Temperatura a 1,5 m", group: "temp", file: "temperature_at_screen_level", leads: "any" },
  tmax: { ...KELVIN, label: "Temperatura máxima (última hora)", group: "temp", file: "temperature_at_screen_level_max-PT01H", leads: "any", minLead: 1, range: [-5, 35] },
  tmin: { ...KELVIN, label: "Temperatura mínima (última hora)", group: "temp", file: "temperature_at_screen_level_min-PT01H", leads: "any", minLead: 1, range: [-10, 20] },
  // Máxima / mínima de las 6 h previas, solo a las 00, 06, 12 y 18Z: máximo (mínimo) de los 6 ficheros horarios que cubren (validez − 6 h, validez]
  tmax6: { ...KELVIN, label: "Temperatura máxima de las 6 h previas (00, 06, 12, 18Z)", group: "temp", leads: "any", range: [-5, 35],
           validHours: [0, 6, 12, 18], accum: { hours: 6, hourly: "temperature_at_screen_level_max-PT01H", op: "max", title: "Máximo de" } },
  tmin6: { ...KELVIN, label: "Temperatura mínima de las 6 h previas (00, 06, 12, 18Z)", group: "temp", leads: "any", range: [-10, 20],
           validHours: [0, 6, 12, 18], accum: { hours: 6, hourly: "temperature_at_screen_level_min-PT01H", op: "min", title: "Mínimo de" } },
  td:   { ...KELVIN, label: "Punto de rocío", group: "temp", file: "temperature_of_dew_point_at_screen_level", leads: "std", range: [-10, 20], palette: { map: "clasica", diff: "naranja-verde" },
        pos: "más húmeda", neg: "más seca" }, // naranja = más seco (punto de rocío más bajo), verde = más húmedo

  pmsl: {
    label: "Presión a nivel del mar", group: "pres", file: "pressure_at_mean_sea_level", leads: "std",
    unit: "hPa", factor: 0.01, offset: 0, decimals: 1, diffScale: 2, range: [980, 1040], palette: { map: "azul-rojo", diff: "azul-rojo" }, center: 1004, thresh: 1,
    pos: "más alta", neg: "más baja",
  },

  wind: {
    label: "Velocidad del viento", group: "wind", file: "wind_speed_at_10m", leads: "std",
    unit: "mph", factor: 2.23694, offset: 0, decimals: 1, diffScale: 7, range: [0, 55], palette: { map: "plasma", diff: "prgn" }, minValue: 2, thresh: 5,
    pos: "más fuerte", neg: "más débil",
  },
  gust: {
    label: "Racha máxima del periodo (1 h; 3 h desde +57 h)", group: "wind", leads: "std", minLead: 1,
    fileByLead: { hourly: "wind_gust_at_10m_max-PT01H", block: "wind_gust_at_10m_max-PT03H" }, // máximo de la hora (hasta +54 h) o de las 3 h previas
    unit: "mph", factor: 2.23694, offset: 0, decimals: 1, diffScale: 10, range: [0, 80], palette: { map: "plasma", diff: "prgn" }, minValue: 2, thresh: 10,
    pos: "más fuerte", neg: "más débil",
  },

  wdir: {
    label: "Dirección del viento (diferencia)", group: "wind", kind: "wdiff", leads: "std",
    files: { dir: "wind_direction_at_10m", speed: "wind_speed_at_10m" },
    unit: "°", factor: 1, offset: 0, decimals: 0, viewUnit: "mph", viewFactor: 2.23694, viewDecimals: 1,
    diffScale: 30, range: [0, 55], palette: { map: "plasma", diff: "brbg" }, minValue: 2, thresh: 30, minSpeed: 1.5, // minSpeed en m/s (valor del fichero)
    pos: "rolada en sentido horario", neg: "rolada en sentido antihorario",
  },
  wvec: {
    label: "Viento (vectores)", group: "wind", kind: "vector", leads: "std",
    files: { dir: "wind_direction_at_10m", speed: "wind_speed_at_10m" },
    unit: "mph", factor: 2.23694, offset: 0, decimals: 1, viewUnit: "mph", viewFactor: 2.23694, viewDecimals: 1,
    diffScale: 7, range: [0, 55], palette: { map: "viridis", diff: "ylorrd" }, minValue: 2, thresh: 5, pos: "", neg: "",
  },

  // Inestabilidad (tormentas): CAPE, rayos y granizo
  cape: {
    label: "CAPE (más inestable, bajo 500 hPa)", group: "inest", file: "CAPE_most_unstable_below_500hPa", leads: "std",
    unit: "J/kg", factor: 1, offset: 0, decimals: 0, diffScale: 250, range: [0, 2000], palette: { map: "plasma", diff: "azul-rojo" }, minValue: 50, thresh: 100,
    pos: "más inestable", neg: "más estable",
  },
  capesfc: {
    label: "CAPE de superficie", group: "inest", file: "CAPE_surface", leads: "std",
    unit: "J/kg", factor: 1, offset: 0, decimals: 0, diffScale: 250, range: [0, 2000], palette: { map: "plasma", diff: "azul-rojo" }, minValue: 50, thresh: 100,
    pos: "más inestable", neg: "más estable",
  },
  lightning: {
    label: "Rayos (destellos por km² en la hora previa)", group: "inest", file: "lightning_flash_accumulation-PT01H", leads: "std", minLead: 1, maxLead: 54, // el modelo los da de +1 a +54 h
    unit: "destellos/km²", factor: 1e6, offset: 0, decimals: 2, diffScale: 0.5, range: [0, 2], palette: { map: "magma", diff: "azul-rojo" }, minValue: 0.02, thresh: 0.2,
    pos: "más rayos", neg: "menos rayos",
  },
  hail: {
    label: "Granizo: tasa", group: "inest", file: "hail_fall_rate", leads: "std",
    unit: "mm/h", factor: 3.6e6, offset: 0, decimals: 2, diffScale: 0.5, range: [0, 4], palette: { map: "ylgnbu", diff: "azul-rojo" }, minValue: 0.05, thresh: 0.25,
    pos: "más granizo", neg: "menos granizo",
  },

  // Compuestos: mapas que mezclan varios campos en una sola imagen (se irán añadiendo más)
  comp_cloudrain: {
    style: "dark",
    label: "Nubes, lluvia y nieve", group: "comp", kind: "composite", single: true, leads: "std",
    files: { low: "cloud_amount_of_low_cloud", mid: "cloud_amount_of_medium_cloud", high: "cloud_amount_of_high_cloud",
             rain: "rainfall_rate", snow: "snowfall_rate", pm: "pressure_at_mean_sea_level" },
    unit: "mm/h", factor: 3.6e6, offset: 0, decimals: 2, range: [0, 16], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "radar", diff: "azul-rojo" },
  },
  comp_cloudrain_light: {
    style: "light",
    label: "Nubes, lluvia y nieve (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std",
    files: { low: "cloud_amount_of_low_cloud", mid: "cloud_amount_of_medium_cloud", high: "cloud_amount_of_high_cloud",
             rain: "rainfall_rate", snow: "snowfall_rate", pm: "pressure_at_mean_sea_level" },
    unit: "mm/h", factor: 3.6e6, offset: 0, decimals: 2, range: [0, 16], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "radar", diff: "azul-rojo" },
  },

  comp_snowlevel: {
    style: "dark", comp: "snowlevel",
    label: "Nieve y cota de nieve", group: "comp", kind: "composite", single: true, leads: "std",
    files: { rain: "rainfall_rate", snow: "snowfall_rate", cota: "height_AGL_at_wet_bulb_freezing_level", sd: "snow_depth_water_equivalent" },
    unit: "m", factor: 1, offset: 0, decimals: 0, range: [0, 1500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "radar", diff: "azul-rojo" }, filterable: true,
  },
  comp_snowlevel_light: {
    style: "light", comp: "snowlevel",
    label: "Nieve y cota de nieve (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std",
    files: { rain: "rainfall_rate", snow: "snowfall_rate", cota: "height_AGL_at_wet_bulb_freezing_level", sd: "snow_depth_water_equivalent" },
    unit: "m", factor: 1, offset: 0, decimals: 0, range: [0, 1500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "radar", diff: "azul-rojo" }, filterable: true,
  },
  comp_windgust: {
    style: "dark", comp: "windgust",
    label: "Viento y rachas", group: "comp", kind: "composite", single: true, leads: "std", minLead: 1,
    files: { gust: { hourly: "wind_gust_at_10m_max-PT01H", block: "wind_gust_at_10m_max-PT03H" }, speed: "wind_speed_at_10m", dir: "wind_direction_at_10m", pm: "pressure_at_mean_sea_level" },
    unit: "mph", factor: 2.23694, offset: 0, decimals: 1, viewUnit: "mph", viewFactor: 2.23694, viewDecimals: 1, range: [0, 80], diffScale: 10, thresh: 10, pos: "", neg: "", palette: { map: "plasma", diff: "prgn" }, filterable: true,
  },
  comp_windgust_light: {
    style: "light", comp: "windgust",
    label: "Viento y rachas (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std", minLead: 1,
    files: { gust: { hourly: "wind_gust_at_10m_max-PT01H", block: "wind_gust_at_10m_max-PT03H" }, speed: "wind_speed_at_10m", dir: "wind_direction_at_10m", pm: "pressure_at_mean_sea_level" },
    unit: "mph", factor: 2.23694, offset: 0, decimals: 1, viewUnit: "mph", viewFactor: 2.23694, viewDecimals: 1, range: [0, 80], diffScale: 10, thresh: 10, pos: "", neg: "", palette: { map: "plasma", diff: "prgn" }, filterable: true,
  },

  comp_storms: {
    style: "dark", comp: "storms",
    label: "Tormentas", group: "comp", kind: "composite", single: true, leads: "std",
    files: { cape: "CAPE_most_unstable_below_500hPa", rain: "rainfall_rate", hail: "hail_fall_rate", light: { hourly: "lightning_flash_accumulation-PT01H", block: null, from: 1 } },
    unit: "J/kg", factor: 1, offset: 0, decimals: 0, range: [0, 2500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "plasma", diff: "azul-rojo" }, filterable: true,
  },
  comp_storms_light: {
    style: "light", comp: "storms",
    label: "Tormentas (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std",
    files: { cape: "CAPE_most_unstable_below_500hPa", rain: "rainfall_rate", hail: "hail_fall_rate", light: { hourly: "lightning_flash_accumulation-PT01H", block: null, from: 1 } },
    unit: "J/kg", factor: 1, offset: 0, decimals: 0, range: [0, 2500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "plasma", diff: "azul-rojo" }, filterable: true,
  },

  comp_ceiling: {
    style: "dark", comp: "ceiling",
    label: "Techo de nubes y niebla baja", group: "comp", kind: "composite", single: true, leads: "std",
    files: { cb: "height_AGL_at_cloud_base_where_cloud_cover_2p5_oktas", vis: "visibility_at_screen_level" },
    unit: "ft", factor: 1, offset: 0, decimals: 0, range: [0, 2500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "viridis", diff: "azul-rojo" }, filterable: true,
  },
  comp_ceiling_light: {
    style: "light", comp: "ceiling",
    label: "Techo de nubes y niebla baja (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std",
    files: { cb: "height_AGL_at_cloud_base_where_cloud_cover_2p5_oktas", vis: "visibility_at_screen_level" },
    unit: "ft", factor: 1, offset: 0, decimals: 0, range: [0, 2500], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "viridis", diff: "azul-rojo" }, filterable: true,
  },

  comp_frost: {
    style: "dark", comp: "frost",
    label: "Helada por radiación", group: "comp", kind: "composite", single: true, leads: "std",
    files: { t: "temperature_at_screen_level", cloud: "cloud_amount_of_total_cloud", speed: "wind_speed_at_10m" },
    unit: "°C", factor: 1, offset: 0, decimals: 1, range: [-12, 4], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "frio-calor", diff: "azul-rojo" }, filterable: true,
  },
  comp_frost_light: {
    style: "light", comp: "frost",
    label: "Helada por radiación (fondo claro)", group: "comp", kind: "composite", single: true, leads: "std",
    files: { t: "temperature_at_screen_level", cloud: "cloud_amount_of_total_cloud", speed: "wind_speed_at_10m" },
    unit: "°C", factor: 1, offset: 0, decimals: 1, range: [-12, 4], diffScale: 1, thresh: 1, pos: "", neg: "", palette: { map: "frio-calor", diff: "azul-rojo" }, filterable: true,
  },

  orog: {
    label: "Altura del terreno", group: "terrain", file: "height_of_orography", leads: "any", static: true,
    unit: "m", factor: 1, offset: 0, decimals: 0, diffScale: 100, range: [0, 1000], thresh: 100,
    palette: { map: "relieve", diff: "azul-rojo" }, pos: "más alta", neg: "más baja",
  },

  rh: {
    label: "Humedad relativa", group: "moist", file: "relative_humidity_at_screen_level", leads: "std",
    unit: "%", factor: 100, offset: 0, decimals: 0, diffScale: 5, range: [20, 100], palette: { map: "ylgnbu", diff: "brbg" }, thresh: 5,
    pos: "más húmeda", neg: "más seca",
  },
  cloud: {
    label: "Nubosidad total", group: "moist", file: "cloud_amount_of_total_cloud", leads: "std",
    unit: "%", factor: 100, offset: 0, decimals: 0, diffScale: 25, range: [0, 100], palette: { map: "sol-nube", diff: "puor" }, thresh: 25,
    pos: "más nublada", neg: "más despejada",
  },

  cloudlow:  { ...CLOUD_BASE, label: "Nubosidad baja",  file: "cloud_amount_of_low_cloud" },
  cloudmid:  { ...CLOUD_BASE, label: "Nubosidad media", file: "cloud_amount_of_medium_cloud" },
  cloudhigh: { ...CLOUD_BASE, label: "Nubosidad alta",  file: "cloud_amount_of_high_cloud" },

  acc3:  { ...ACCUM(3),  label: "Acumulado de 3 h",  diffScale: 5,  range: [0, 20], thresh: 2,
           filterPresets: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 5 mm", op: "gt", v: 5 }, { label: "> 10 mm", op: "gt", v: 10 }] },
  acc6:  { ...ACCUM(6),  label: "Acumulado de 6 h",  diffScale: 10, range: [0, 40], thresh: 5,
           filterPresets: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 10 mm", op: "gt", v: 10 }, { label: "> 20 mm", op: "gt", v: 20 }] },
  acc12: { ...ACCUM(12), label: "Acumulado de 12 h", diffScale: 15, range: [0, 60], thresh: 5,
           filterPresets: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 10 mm", op: "gt", v: 10 }, { label: "> 25 mm", op: "gt", v: 25 }, { label: "> 40 mm", op: "gt", v: 40 }] },
  snow: {
    label: "Nieve: tasa (equiv. líquido)", group: "snow", file: "snowfall_rate", leads: "std",
    unit: "mm/h", factor: 3.6e6, offset: 0, decimals: 2, diffScale: 0.5, range: [0, 4], palette: { map: "nieve", diff: "brbg" }, minValue: 0.05, thresh: 0.25,
    pos: "más nieve", neg: "menos nieve",
  },
  snow3:  { ...SNOWACC(3),  label: "Nieve: acumulado de 3 h (equiv. líquido)",  diffScale: 3,  range: [0, 10], thresh: 1 },
  snow6:  { ...SNOWACC(6),  label: "Nieve: acumulado de 6 h (equiv. líquido)",  diffScale: 5,  range: [0, 20], thresh: 2 },
  snow12: { ...SNOWACC(12), label: "Nieve: acumulado de 12 h (equiv. líquido)", diffScale: 10, range: [0, 30], thresh: 5 },
  snowline: {
    label: "Cota de nieve (0 °C de bulbo húmedo)", group: "snow", file: "height_AGL_at_wet_bulb_freezing_level", leads: "std", addTerrain: true,
    unit: "m", factor: 1, offset: 0, decimals: 0, diffScale: 200, range: [0, 1000], palette: { map: "frio-calor", diff: "azul-rojo" }, thresh: 200,
    pos: "cota más alta", neg: "cota más baja",
  },

  vis: {
    label: "Visibilidad", group: "vis", file: "visibility_at_screen_level", leads: "std",
    unit: "km", factor: 0.001, offset: 0, decimals: 1, diffScale: 5, range: [0, 20], palette: { map: "visib", diff: "brbg" }, maxValue: 20, thresh: 2,
    pos: "más visibilidad", neg: "menos visibilidad",
  },
  fog: {
    label: "Probabilidad de niebla", group: "vis", file: "fog_fraction_at_screen_level", leads: "std",
    unit: "%", factor: 100, offset: 0, decimals: 0, diffScale: 25, range: [0, 100], palette: { map: "gris", diff: "prgn" }, minValue: 5, thresh: 25,
    pos: "más niebla", neg: "menos niebla",
  },

  precip: {
    label: "Tasa de precipitación (equiv. líquido)", group: "precip", file: "precipitation_rate", leads: "std",
    unit: "mm/h", factor: 3.6e6, offset: 0, decimals: 2, diffScale: 0.5, range: [0, 4], palette: { map: "radar", diff: "brbg" }, minValue: 0.1, thresh: 0.25,
    pos: "más lluvia", neg: "menos lluvia",
  },
};

// Flechas de viento: separadas `spacing` píxeles de pantalla (media del bloque de celdas correspondiente, así que la densidad
// se adapta al zoom), longitud proporcional a la velocidad hasta `vref` (m/s).
export const ARROWS = { spacing: 34, vref: 20, minSpeed: 0.5, minLen: 5 };

// Referencia de la dirección en los ficheros: "north" (norte verdadero) o "grid" (norte de la malla).
// Los datos lo sugieren (balance geostrófico en 24 campos: pendiente −8 ± 1 °/1000 km; 0 si fuera "grid", ≈ −13 si "north"),
// pero no está documentado en los ficheros. Con "north" las flechas se giran la convergencia de meridianos (hasta ±13°).
export const WIND_DIR_REFERENCE = "north";

export const DEFAULT_VARIABLE = "t";
export const MAX_LEAD = 120;

// ¿Existe fichero para este alcance (horas)?
export function leadExists(cfg, h) {
  if (h < (cfg.minLead ?? 0) || h > (cfg.maxLead ?? MAX_LEAD)) return false;
  // un acumulado de N h necesita N h de pronóstico y que su final caiga en una hora con fichero
  if (cfg.accum) return h >= cfg.accum.hours && (!cfg.accum.block || h <= 54 || (h - 54) % 3 === 0);
  return cfg.leads === "any" || h <= 54 || (h - 54) % 3 === 0;
}

// Alcances de la pasada A para los que existen A y B (B = A + offset horas).
// `cycleHour`: hora UTC de la salida (para validHours); `step`: solo los alcances múltiplos de `step` horas (fotogramas del deslizador).
export function validLeads(cfg, offset, cycleHour = 0, step = 1) {
  if (cfg.static) return [0]; // el relieve no depende del alcance
  const all = [];
  for (let h = 0; h + offset <= MAX_LEAD; h++) {
    if (cfg.validHours && !cfg.validHours.includes((cycleHour + h) % 24)) continue; // misma hora de validez en las dos salidas
    if (leadExists(cfg, h) && leadExists(cfg, h + offset)) all.push(h);
  }
  // Fotogramas: un alcance de cada `step` horas, contando desde +0 h (o, con validHours, desde el primero disponible)
  const anchor = cfg.validHours ? (all[0] ?? 0) : 0;
  return all.filter(h => (h - anchor) % step === 0);
}

// Atajos del filtro de valores. El filtro actúa sobre el valor de cada mapa (en el viento, sobre la velocidad)
// y se puede ajustar a mano en el visor; estos son solo puntos de partida habituales.
const FILTER_PRESETS = {
  t:    [{ label: "Helada (< 0 °C)", op: "lt", v: 0 }, { label: "> 20 °C", op: "gt", v: 20 }, { label: "> 30 °C", op: "gt", v: 30 }],
  tmax: [{ label: "Día de hielo (< 0 °C)", op: "lt", v: 0 }, { label: "> 25 °C", op: "gt", v: 25 }, { label: "> 30 °C", op: "gt", v: 30 }],
  tmax6: [{ label: "Día de hielo (< 0 °C)", op: "lt", v: 0 }, { label: "> 25 °C", op: "gt", v: 25 }, { label: "> 30 °C", op: "gt", v: 30 }],
  tmin6: [{ label: "Helada (< 0 °C)", op: "lt", v: 0 }, { label: "Helada fuerte (< −5 °C)", op: "lt", v: -5 }, { label: "> 15 °C", op: "gt", v: 15 }],
  tmin: [{ label: "Helada (< 0 °C)", op: "lt", v: 0 }, { label: "Helada fuerte (< −5 °C)", op: "lt", v: -5 }, { label: "> 15 °C", op: "gt", v: 15 }],
  td:   [{ label: "< 0 °C", op: "lt", v: 0 }, { label: "> 16 °C (bochorno)", op: "gt", v: 16 }],
  pmsl: [{ label: "< 1000 hPa", op: "lt", v: 1000 }, { label: "< 990 hPa", op: "lt", v: 990 }, { label: "> 1025 hPa", op: "gt", v: 1025 }],
  wind: [{ label: "> 20 mph", op: "gt", v: 20 }, { label: "> 30 mph", op: "gt", v: 30 }, { label: "> 40 mph", op: "gt", v: 40 }],
  snow: [{ label: "> 0,1 mm/h", op: "gt", v: 0.1 }, { label: "> 0,5 mm/h", op: "gt", v: 0.5 }, { label: "> 1 mm/h", op: "gt", v: 1 }],
  snow3: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 3 mm", op: "gt", v: 3 }],
  snow6: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 5 mm", op: "gt", v: 5 }],
  snow12: [{ label: "> 1 mm", op: "gt", v: 1 }, { label: "> 5 mm", op: "gt", v: 5 }, { label: "> 10 mm", op: "gt", v: 10 }],
  snowline: [{ label: "< 300 m", op: "lt", v: 300 }, { label: "< 600 m", op: "lt", v: 600 }, { label: "< 1000 m", op: "lt", v: 1000 }],
  vis:  [{ label: "Niebla (< 1 km)", op: "lt", v: 1 }, { label: "< 5 km", op: "lt", v: 5 }, { label: "< 10 km", op: "lt", v: 10 }],
  fog:  [{ label: "> 25 %", op: "gt", v: 25 }, { label: "> 50 %", op: "gt", v: 50 }],
  gust: [{ label: "> 40 mph", op: "gt", v: 40 }, { label: "> 50 mph", op: "gt", v: 50 }, { label: "> 60 mph", op: "gt", v: 60 }],
  wdir: [{ label: "Viento > 20 mph", op: "gt", v: 20 }, { label: "Viento > 30 mph", op: "gt", v: 30 }],
  wvec: [{ label: "Viento > 20 mph", op: "gt", v: 20 }, { label: "Viento > 30 mph", op: "gt", v: 30 }],
  rh:   [{ label: "< 40 %", op: "lt", v: 40 }, { label: "> 90 %", op: "gt", v: 90 }, { label: "> 95 %", op: "gt", v: 95 }],
  cloudlow: [{ label: "Despejado (< 20 %)", op: "lt", v: 20 }, { label: "Cubierto (> 80 %)", op: "gt", v: 80 }],
  cloudmid: [{ label: "Despejado (< 20 %)", op: "lt", v: 20 }, { label: "Cubierto (> 80 %)", op: "gt", v: 80 }],
  cloudhigh: [{ label: "Despejado (< 20 %)", op: "lt", v: 20 }, { label: "Cubierto (> 80 %)", op: "gt", v: 80 }],
  cloud:[{ label: "Despejado (< 20 %)", op: "lt", v: 20 }, { label: "Cubierto (> 80 %)", op: "gt", v: 80 }],
  orog: [{ label: "> 100 m", op: "gt", v: 100 }, { label: "> 300 m", op: "gt", v: 300 }, { label: "> 600 m", op: "gt", v: 600 }, { label: "> 900 m", op: "gt", v: 900 }],
  precip: [{ label: "> 0,1 mm/h", op: "gt", v: 0.1 }, { label: "> 1 mm/h", op: "gt", v: 1 }, { label: "> 4 mm/h (fuerte)", op: "gt", v: 4 }],
};
const GUST_PRESETS = [{ label: "> 30 mph", op: "gt", v: 30 }, { label: "> 40 mph", op: "gt", v: 40 }, { label: "> 50 mph", op: "gt", v: 50 }, { label: "> 60 mph", op: "gt", v: 60 }];
const CEIL_PRESETS = [{ label: "Techo < 200 ft", op: "lt", v: 200 }, { label: "Techo < 500 ft", op: "lt", v: 500 }, { label: "Techo < 1000 ft", op: "lt", v: 1000 }, { label: "Techo < 2500 ft", op: "lt", v: 2500 }];
const FROST_PRESETS = [{ label: "T < 2 °C", op: "lt", v: 2 }, { label: "T < 0 °C", op: "lt", v: 0 }, { label: "T < −5 °C", op: "lt", v: -5 }];
const CAPE_PRESETS = [{ label: "CAPE > 250", op: "gt", v: 250 }, { label: "CAPE > 500", op: "gt", v: 500 }, { label: "CAPE > 1000", op: "gt", v: 1000 }, { label: "CAPE > 2000", op: "gt", v: 2000 }];
const COTA_PRESETS = [{ label: "Cota < 300 m", op: "lt", v: 300 }, { label: "Cota < 600 m", op: "lt", v: 600 }, { label: "Cota < 1000 m", op: "lt", v: 1000 }];
const LIGHT_PRESETS = [{ label: "> 0,1", op: "gt", v: 0.1 }, { label: "> 0,5", op: "gt", v: 0.5 }, { label: "> 1", op: "gt", v: 1 }];
const HAIL_PRESETS = [{ label: "> 0,2 mm/h", op: "gt", v: 0.2 }, { label: "> 1 mm/h", op: "gt", v: 1 }, { label: "> 2 mm/h", op: "gt", v: 2 }];
Object.assign(FILTER_PRESETS, { comp_frost: FROST_PRESETS, comp_frost_light: FROST_PRESETS, comp_ceiling: CEIL_PRESETS, comp_ceiling_light: CEIL_PRESETS, cape: CAPE_PRESETS, capesfc: CAPE_PRESETS, lightning: LIGHT_PRESETS, hail: HAIL_PRESETS });
Object.assign(FILTER_PRESETS, { comp_windgust: GUST_PRESETS, comp_windgust_light: GUST_PRESETS, comp_snowlevel: COTA_PRESETS, comp_snowlevel_light: COTA_PRESETS, comp_storms: CAPE_PRESETS, comp_storms_light: CAPE_PRESETS });
for (const [k, presets] of Object.entries(FILTER_PRESETS)) VARIABLES[k].filterPresets = presets;

// Isolíneas (opcionales en el visor): equidistancia y cada cuántas líneas hay una principal con etiqueta.
const CONTOURS = { // [equidistancia, cada cuántas una principal, pasadas de suavizado, segmentos mínimos de una línea]
  t: [2, 5], tmax6: [2, 5], tmin6: [2, 5], tmax: [2, 5], tmin: [2, 5], td: [2, 5], pmsl: [4, 5],
  wind: [5, 4, 2], gust: [10, 5, 2], wdir: [5, 4, 2], wvec: [5, 4, 2],
  orog: [100, 5], rh: [10, 5, 2], cloud: [25, 2, 3], cloudlow: [25, 2, 3], cloudmid: [25, 2, 3], cloudhigh: [25, 2, 3], precip: [1, 2, 2],
  acc3: [2, 5, 2], acc6: [5, 2, 2], acc12: [10, 2, 2],
  snow: [1, 2, 2], snow3: [2, 5, 2], snow6: [5, 2, 2], snow12: [5, 2, 2], snowline: [100, 5, 8, 40],
  vis: [5, 2, 3], fog: [25, 2, 3], cape: [250, 2, 3], capesfc: [250, 2, 3],
};
for (const [k, [step, major, smooth = 1, minSegs = 15]] of Object.entries(CONTOURS)) VARIABLES[k].contour = { step, major, smooth, minSegs };
// La presión se contornea más allá del rango de color (980–1040 hPa): borrascas profundas hasta 940 hPa y anticiclones hasta 1060.
VARIABLES.pmsl.contour.range = [940, 1060];
