// Idioma del visor (español / inglés).
//
// El código y los textos de origen están en español. En inglés, este script (que se carga ANTES que app.js)
// traduce en los puntos por los que sale el texto: innerHTML, textContent, atributos (title, aria-label…),
// texto de los lienzos (mapas y exportaciones), prompt() y el HTML estático. La traducción es por frases
// (diccionario DICT, de la más larga a la más corta, sin distinguir mayúsculas; se conserva la inicial) y
// no toca las etiquetas HTML. Lo que no esté en el diccionario se queda en español (nada se rompe).
// Las fechas, los meses y los «A / B» de altas y bajas se generan ya en inglés desde app.js (window.UKV_LANG).
// Cambiar de idioma recarga la página (el estado va en la URL).
(() => {
  const qs = new URLSearchParams(location.search).get("lang");
  let lang = qs === "en" || qs === "es" ? qs : null;
  try { if (lang) localStorage.setItem("ukv.lang", lang); else lang = localStorage.getItem("ukv.lang"); } catch { /* sin almacenamiento */ }
  if (lang !== "en" && lang !== "es") lang = (navigator.language || "es").toLowerCase().startsWith("es") ? "es" : "en";
  window.UKV_LANG = lang;
  document.documentElement.lang = lang;

  // Selector discreto ES · EN de la cabecera
  const sw = document.getElementById("langsw");
  if (sw) {
    sw.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.lg === lang));
    sw.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b || b.dataset.lg === lang) return;
      try { localStorage.setItem("ukv.lang", b.dataset.lg); } catch { /* idem */ }
      const u = new URL(location.href); u.searchParams.delete("lang"); location.href = u.href; // la URL (hash) conserva el estado
    });
  }
  if (lang !== "en") return;

  // ---------- Diccionario español → inglés ----------
  const DICT = {
    // Cabecera y ajustes (index.html)
    "Visor de datos UKV": "UKV data viewer",
    "Salidas del modelo Met Office UKV 2 km (datos abiertos en AWS). Muestra los datos de una salida y, si quieres, los compara con una salida anterior para la misma hora de validez.":
      "Met Office UKV 2 km model runs (open data on AWS). Shows the data of one run and, if you like, compares it with an earlier run for the same valid time.",
    "Descarga los mapas que ves (con cabecera y leyenda) como imagen PNG": "Downloads the maps you see (with header and legend) as a PNG image",
    "Descarga los mapas que ves (con cabecera y leyenda) como PDF": "Downloads the maps you see (with header and legend) as a PDF",
    "Copia un enlace con la variable, la fecha, el alcance, la zona y los ajustes actuales": "Copies a link with the current variable, date, lead time, area and settings",
    "🔗 Copiar enlace": "🔗 Copy link", "✔ Enlace copiado": "✔ Link copied", "Copia este enlace:": "Copy this link:",
    "Atajos de teclado (?)": "Keyboard shortcuts (?)", "⌨ Atajos": "⌨ Shortcuts", "Atajos de teclado": "Keyboard shortcuts",
    "Tema de color": "Colour theme", "Tema": "Theme", "Claro": "Light", "Oscuro": "Dark",
    "Disposición del panel de ajustes": "Settings panel layout", "Disposición": "Layout",
    "Panel a la izquierda": "Panel on the left", "Panel arriba": "Panel on top",
    "Favoritos": "Favourites", "De fábrica": "Built-in", "Mis vistas": "My views",
    "Guarda la variable, el modo, la zona, las isolíneas y los filtros actuales (no la fecha ni el alcance)": "Saves the current variable, mode, area, contours and filters (not the date or the lead time)",
    "＋ Guardar la vista actual": "＋ Save the current view", "Nombre de la vista:": "View name:", "Borrar esta vista": "Delete this view", "Aún no hay vistas guardadas.": "No saved views yet.",
    "Datos": "Data", "Vista": "View", "Filtros": "Filters", "Ajustes activos": "Active settings", "Ajustes": "Settings",
    "Mapas por variable": "Maps per variable", "Una o dos variables": "One or two variables", "Una variable": "One variable", "Dos variables": "Two variables",
    "Variable del mapa 1": "Map 1 variable", "Variable del mapa 2": "Map 2 variable", "Variable de las isolíneas": "Contour variable",
    "Última salida": "Latest run", "Incluir leyenda": "Include legend", "Ir a la última salida": "Go to latest run", "disponible desde hace": "available for", " · mostrando una salida anterior": " · showing an earlier run", "Salida anterior (−12 h)": "Previous run (−12 h)", "Misma salida, 1 día antes (−24 h)": "Same run, 1 day earlier (−24 h)",
    "Salida anterior": "Previous run", "Comparar con": "Compare with",
    "Fotogramas del deslizador": "Slider frames", "Todos los disponibles": "All available", "Cada": "Every", "solo:": "only:", "resaltado:": "highlighted:", "racha": "gust", "cota": "snow level", "Cota <": "Snow level <", "valor en alguna salida": "value in either run", "Sí": "Yes",
    "Mapas a mostrar": "Maps to show", "Mapas": "Maps",
    "Mosaico (6 recuadros cada 3 h)": "Mosaic (6 tiles every 3 h)", "Mosaico de 6 recuadros": "6-tile mosaic",
    "Desde el alcance del deslizador": "From the slider's lead time",
    "Empieza 3 h después de que acabe el 1": "Starts 3 h after mosaic 1 ends", "Empieza 3 h después de que acabe el 2": "Starts 3 h after mosaic 2 ends",
    "Exportar los 3 mosaicos": "Export all 3 mosaics",
    "Descarga los 3 mosaicos, uno debajo de otro, en una sola imagen PNG": "Downloads the 3 mosaics, one below the other, as a single PNG image",
    "Descarga los 3 mosaicos en un solo PDF de 3 páginas": "Downloads the 3 mosaics as a single 3-page PDF",
    "Mosaicos": "Mosaics", "Mosaico": "Mosaic",
    "Zona visible": "Visible area", "Zona": "Area", "Puntos de rejilla": "Grid points",
    "Fronteras interiores": "Interior borders", "Naciones y condados": "Nations and counties", "Fronteras": "Borders", "Ninguna": "None", "Ninguno": "None",
    "Naciones y regiones de Inglaterra": "Nations and English regions", "Naciones": "Nations",
    "Todas (con condados y autoridades)": "All (with counties and authorities)",
    "Isolíneas": "Contours",
    "Valores en el mapa": "Values on the map", "Valores": "Values",
    "Máximo y mínimo del ámbito:": "Maximum and minimum in the scope:", "Máximo y mínimo": "Maximum and minimum",
    "Picos separados ≥ 50 km (ámbito:": "Peaks at least 50 km apart (scope:", "Picos (según el filtro de valores)": "Peaks (per the value filter)",
    "Rejilla de valores": "Grid of values", "Altas y bajas de presión": "Pressure highs and lows",
    "Ámbito de estadísticas y marcas": "Statistics and markers scope", "Ámbito": "Scope",
    "Reino Unido e Irlanda (formato cuadrado)": "UK and Ireland (square format)", "Reino Unido e Irlanda": "UK and Ireland",
    "Solo Reino Unido (fronteras)": "UK only (borders)", "Dominio completo del modelo": "Full model domain",
    "Filtro de valores del mapa 1": "Value filter, map 1", "Filtro de valores del mapa 2": "Value filter, map 2", "Filtro de valores": "Value filter",
    "Tipo de filtro": "Filter type", "Sin filtro": "No filter", "Menor que": "Less than", "Mayor que": "Greater than", "Entre": "Between",
    "Segundo valor del filtro": "Second filter value", "Valor del filtro": "Filter value", "Atajos del filtro": "Filter shortcuts",
    "Filtro de superficie": "Surface filter", "Superficie": "Surface", "Tierra y mar": "Land and sea", "Solo tierra": "Land only", "Solo mar": "Sea only",
    "Altitud mínima del terreno": "Minimum terrain elevation", "Altitud máxima del terreno": "Maximum terrain elevation", "Altitud del terreno": "Terrain elevation",
    "Desde (incluida)": "From (inclusive)", "Hasta (sin incluir)": "Up to (exclusive)", "Atajos de altitud": "Elevation shortcuts",
    "Sin mínimo": "No minimum", "Sin máximo": "No maximum", "Desde": "From", "Hasta": "Up to",
    "Alcance del pronóstico": "Forecast lead time", "Alcance anterior / siguiente": "Previous / next lead time", "Alcance anterior": "Previous lead time", "Alcance siguiente": "Next lead time",
    "Alcance de la última salida:": "Lead time of the latest run:", "no aplica": "n/a",
    "Reproducir los fotogramas (Espacio)": "Play the frames (Space)", "Reproducir los fotogramas": "Play the frames", "Pausar (Espacio)": "Pause (Space)",
    "☰ Mostrar ajustes": "☰ Show settings", "✕ Ocultar ajustes": "✕ Hide settings", "☰ Ajustes": "☰ Settings", "✕ Cerrar": "✕ Close", "Cerrar": "Close",
    "Acercar (+)": "Zoom in (+)", "Alejar (−)": "Zoom out (−)", "Volver a la zona elegida (0)": "Back to the chosen area (0)",
    "Diferencia = última salida − salida anterior (rojo: la última más cálida, azul: más fría).": "Difference = latest run − previous run (red: the latest is warmer, blue: colder).",
    "Malla del modelo en proyección Lambert azimutal; los puntos son referencias de ciudades.": "Model grid in Lambert azimuthal projection; the dots are city references.",
    "Datos: Met Office, CC BY-SA 4.0, sin garantía. Costa: Natural Earth.": "Data: Met Office, CC BY-SA 4.0, no warranty. Coastline: Natural Earth.",
    "Visor de imágenes de TWO": "TWO image viewer",
    "Los atajos no actúan mientras escribes en un campo o un selector tiene el foco.": "Shortcuts do not work while you are typing in a field or a selector has focus.",
    // Atajos de teclado
    "Mayús + ← →": "Shift + ← →", "Saltar 24 h": "Jump 24 h", "Inicio / Fin": "Home / End", "Primer / último alcance": "First / last lead time",
    "Espacio": "Space", "Reproducir / pausar los fotogramas": "Play / pause the frames", "Variable anterior / siguiente": "Previous / next variable",
    "Mostrar / ocultar el panel de ajustes": "Show / hide the settings panel", "Una / dos variables": "One / two variables",
    "Salida anterior / diferencia (modo de una variable)": "Previous run / difference (single-variable mode)", "Isolíneas sí / no": "Contours on / off",
    "Acercar / alejar / volver a la zona (también Ctrl + rueda, doble clic y arrastrar)": "Zoom in / out / back to the area (also Ctrl + wheel, double-click and drag)",
    "Tema: auto → claro → oscuro": "Theme: auto → light → dark", "Valores en el mapa: siguiente opción": "Values on the map: next option",
    "Restablecer todos los ajustes": "Reset all settings", "Esta ayuda": "This help",
    // Mapas, leyendas y notas
    "Terreno del modelo": "Model terrain", "Terreno": "Terrain", "terreno": "terrain",
    "Relieve del modelo UKV 2 km · no varía con la salida ni con el alcance": "Model terrain, UKV 2 km · does not change with the run or the lead time",
    "(la salida aún no está subida o ese alcance no existe)": "(the run has not been uploaded yet or that lead time does not exist)",
    "No disponible:": "Not available:", "descargando": "downloading", "Paleta desconocida:": "Unknown palette:",
    "No hay alcances comunes para ese desfase y esos fotogramas.": "There are no lead times in common for that offset and those frames.",
    "No hay mapas que exportar todavía.": "There are no maps to export yet.", "No se pudo exportar:": "Could not export:",
    "no hay alcances suficientes para ningún mosaico": "not enough lead times for any mosaic",
    "faltan alcances en esta salida.": "lead times are missing in this run.", "no exportados": "not exported", "no exportado": "not exported",
    "Exportando mosaico": "Exporting mosaic", "Descargando el mosaico:": "Downloading the mosaic:", "recuadros…": "tiles…",
    "</b> de 3: de <b>": "</b> of 3: from <b>", "</b> a <b>": "</b> to <b>", ", un recuadro cada 3 h": ", one tile every 3 h", "(cada 3 h)": "(every 3 h)",
    "Acumulado de": "Accumulation over", "Máximo de la hora previa": "Maximum over the previous hour", "máximo de la hora previa": "maximum over the previous hour",
    "máximo de las 3 h previas": "maximum over the previous 3 h", "Máximo de": "Maximum over", "Mínimo de": "Minimum over",
    "(validez)": "(valid)", "Validez": "Valid", "salida": "run", "última − anterior": "latest − previous",
    "Isobaras cada": "Isobars every", "Isolíneas de": "Contours of", "(de la última salida)": "(of the latest run)",
    "Valores de la malla cada ~": "Grid values every ~",
    "A / B: altas y bajas de presión (extremos locales del campo suavizado, ≥ 2 hPa sobre su entorno de ~180 km), en": "H / L: pressure highs and lows (local extrema of the smoothed field, ≥ 2 hPa above their ~180 km surroundings), in",
    "Puntos de rejilla: acerca el zoom (≥ 6 px por celda) para verlos": "Grid points: zoom in (≥ 6 px per cell) to see them",
    "Puntos de rejilla: un punto por celda del modelo (2 km)": "Grid points: one point per model cell (2 km)",
    "Escalas logarítmicas; solo se pinta desde 0,1 mm/h. Contorno oscuro = lluvia, blanco = nieve.": "Logarithmic scales; only painted from 0.1 mm/h. Dark outline = rain, white = snow.",
    "Nubes en grises que oscurecen con el espesor (las altas, más oscuras); cielo despejado, claro. Mar azulado y tierra crema.": "Clouds in greys that darken with thickness (high clouds darker); clear sky, light. Bluish sea and cream land.",
    "Nubes en grises: bajas claras, medias y altas más oscuras; cielo despejado, negro. Tierra algo más clara que el mar.": "Clouds in greys: low ones light, mid and high ones darker; clear sky, black. Land slightly lighter than the sea.",
    "Lluvia": "Rain", "Nieve": "Snow",
    " · módulo de la diferencia": " · magnitude of the difference", "centro": "centre",
    "(en la diferencia, solo donde ambas salidas están fuera del rango)": "(in the difference, only where both runs are outside the range)",
    "Sin pintar: valores": "Not painted: values", " ni ": " nor ",
    "(en la diferencia se muestran ambas)": "(both are shown in the difference)", "Flechas:": "Arrows:",
    "— hacia donde sopla; longitud ∝ velocidad (máx.": "— towards where it blows; length ∝ speed (max.",
    // Chips de ajustes activos
    "Activo:": "Active:", "Quitar este ajuste": "Remove this setting", "Restablecer todo": "Reset all",
    "fotogramas": "frames", "zoom libre": "free zoom", "zona visible": "visible area", "solo tierra": "land only", "solo mar": "sea only",
    "mapa": "map", "valor": "value", "tierra": "land",
    // Estadísticas
    "Estadísticas del ámbito:": "Scope statistics:", "fotograma": "frame",
    "Módulo medio de la diferencia": "Mean magnitude of the difference", "Error cuadrático medio": "Root mean square error",
    "Celdas con diferencia >": "Cells with difference >", "Diferencia absoluta media": "Mean absolute difference", "Diferencia media": "Mean difference", "Diferencia": "Difference",
    "Celdas con viento ≥": "Cells with wind ≥", "Celdas que cumplen los filtros": "Cells meeting the filters", "sin celdas": "no cells", "celdas con": "cells with",
    "Máximo": "Maximum", "máx.": "max.", "mínimo": "minimum", "máximo": "maximum", "media": "mean", "velocidad y dirección": "speed and direction", "velocidad": "speed",
    "Lluvia ≥ 0,1 mm/h": "Rain ≥ 0.1 mm/h", "Nieve ≥ 0,1 mm/h": "Snow ≥ 0.1 mm/h",
    "Nubosidad baja · media": "Low cloud · mean", "Nubosidad alta": "High cloud", "Nubosidad media": "Mid cloud", "Nubosidad baja": "Low cloud", "Nubosidad total": "Total cloud cover",
    "mm/h · nieve": "mm/h · snow",
    // Tooltip
    "Nubes: baja": "Clouds: low", "% · media <b>": "% · mid <b>", "% · alta <b>": "% · high <b>", "Presión": "Pressure",
    "sin dato (viento flojo)": "no data (light wind)", "Δ dirección": "Δ direction", "Última": "Latest", "Anterior": "Previous",
    "Punto observado": "Observed point", "celda": "cell",
    // Favoritos de fábrica
    "Nubes, lluvia y nieve (claro)": "Clouds, rain and snow (light)", "Nubes, lluvia y nieve (fondo claro)": "Clouds, rain and snow (light background)", "Nubes, lluvia y nieve": "Clouds, rain and snow",
    "Temperatura y nubosidad": "Temperature and cloud cover", "Viento y presión": "Wind and pressure", "Presión con altas y bajas": "Pressure with highs and lows",
    "Lluvia 6 h y viento": "6 h rain and wind", "Precipitación e isobaras": "Precipitation and isobars", "Nieve y cota": "Snow and snow level",
    "Niebla y visibilidad": "Fog and visibility", "Tmáx / Tmín de 6 h": "6 h Tmax / Tmin",
    "Nieve y cota de nieve (fondo claro)": "Snow and snow level (light background)", "Nieve y cota de nieve": "Snow and snow level",
    "Viento y rachas (fondo claro)": "Wind and gusts (light background)", "Viento y rachas": "Wind and gusts",
    "Escalas logarítmicas; solo se pinta desde 0,1 mm/h. Líneas azules: cota de nieve (0 °C de bulbo húmedo, m sobre el nivel del mar) cada 200 m. Tinte celeste en tierra: el suelo está por debajo de 0 °C de bulbo húmedo (nieve posible a nivel del suelo).":
      "Logarithmic scales; only painted from 0.1 mm/h. Blue lines: snow level (0 °C wet-bulb, m above sea level) every 200 m. Light-blue tint on land: the ground is below 0 °C wet-bulb (snow possible at ground level).",
    "Tierra crema y mar azulado; el relieve oscurece algo la tierra.": "Cream land and bluish sea; terrain darkens the land slightly.",
    "Mar oscuro y tierra gris, algo más clara en lo alto.": "Dark sea and grey land, slightly lighter on high ground.",
    "Colores: racha máxima de la hora previa (de las 3 h previas desde +57 h), solo desde 15 mph. Flechas: viento medio a 10 m, hacia donde sopla; longitud ∝ velocidad. Líneas: isobaras cada 4 hPa.":
      "Colours: maximum gust of the previous hour (previous 3 h from +57 h), only from 15 mph. Arrows: mean wind at 10 m, towards where it blows; length ∝ speed. Lines: isobars every 4 hPa.",
    "Cota de nieve (0 °C de bulbo húmedo) cada 200 m": "Snow level (0 °C wet-bulb) every 200 m",
    "Tierra bajo 0 °C de bulbo húmedo": "Land below 0 °C wet-bulb", "Cota de nieve (resto de la tierra)": "Snow level (rest of the land)",
    "Racha · máximo": "Gust · maximum", "Viento medio · máximo": "Mean wind · maximum", "Racha ≥": "Gust ≥", "Racha máx.": "Max. gust", "racha ≥": "gust ≥",
    "Racha": "Gust", "Viento medio": "Mean wind", "Cota de nieve": "Snow level",
    "viento medio — hacia donde sopla; longitud ∝ velocidad (máx.": "mean wind — towards where it blows; length ∝ speed (max.",
    "Tormentas (fondo claro)": "Thunderstorms (light background)", "Tormentas": "Thunderstorms",
    "Colores: CAPE (energía convectiva disponible, la más inestable por debajo de 500 hPa) desde 100 J/kg, en escala de raíz cuadrada. Lluvia desde 1 mm/h. Celeste claro: granizo (≥ 0,2 mm/h). Rayos: símbolo de rayo en las celdas con destellos en la hora previa (el modelo los da hasta +54 h).":
      "Colours: CAPE (convective available potential energy, most unstable below 500 hPa) from 100 J/kg, square-root scale. Rain from 1 mm/h. Light blue: hail (≥ 0.2 mm/h). Lightning: bolt symbol on cells with flashes in the previous hour (the model provides them up to +54 h).",
    "CAPE · máximo": "CAPE · maximum", "Celdas con rayos": "Cells with lightning", "sin dato (solo hasta +54 h)": "no data (only up to +54 h)", "Rayos · máximo": "Lightning · maximum",
    "destellos/km²·h": "flashes/km²·h", "Granizo ≥ 0,2 mm/h": "Hail ≥ 0.2 mm/h", "Lluvia ≥ 4 mm/h": "Rain ≥ 4 mm/h", "CAPE máx.": "Max. CAPE", "rayos: sin dato": "lightning: no data", "celdas con rayos:": "cells with lightning:",
    "Granizo": "Hail", "Rayos": "Lightning", "sin dato": "no data",
    "Inestabilidad": "Instability", "CAPE (más inestable, bajo 500 hPa)": "CAPE (most unstable, below 500 hPa)", "CAPE de superficie": "Surface CAPE",
    "Rayos (destellos por km² en la hora previa)": "Lightning (flashes per km² in the previous hour)", "Granizo: tasa": "Hail: rate", "destellos/km²": "flashes/km²",
    "más inestable": "more unstable", "más estable": "more stable", "más rayos": "more lightning", "menos rayos": "less lightning", "más granizo": "more hail", "menos granizo": "less hail",
    "La misma variable del mapa": "Same variable as the map",
    "Techo de nubes y niebla baja (fondo claro)": "Cloud ceiling and low fog (light background)", "Techo de nubes y niebla baja": "Cloud ceiling and low fog", "Techo de nubes y niebla": "Cloud ceiling and fog",
    "Colores: techo de nubes (base de la capa con 2,5 octas o más, en pies sobre el suelo); sin color = sin techo bajo 2500 ft. Velo de niebla: visibilidad a 1,5 m, tapa al color del techo donde es menor de 5 km (la más densa, bajo 200 m).":
      "Colours: cloud ceiling (base of the layer with 2.5 oktas or more, in feet above ground); no colour = no ceiling below 2500 ft. Fog veil: visibility at 1.5 m, covers the ceiling colour where it is below 5 km (densest below 200 m).",
    "Azul sobre la tierra: nieve en el suelo (agua equivalente, desde 1 mm; más intenso cuanto más acumulada, escala logarítmica hasta 100 mm).": "Blue over land: snow on the ground (water equivalent, from 1 mm; stronger the more accumulated, logarithmic scale up to 100 mm).",
    "Blanco azulado sobre la tierra: nieve en el suelo (agua equivalente, desde 1 mm; más intenso cuanto más acumulada, escala logarítmica hasta 100 mm).": "Bluish white over land: snow on the ground (water equivalent, from 1 mm; stronger the more accumulated, logarithmic scale up to 100 mm).",
    "Nieve en el suelo ≥ 1 mm": "Snow on the ground ≥ 1 mm", "Nieve en el suelo · máximo": "Snow on the ground · maximum", "Nieve en el suelo": "Snow on the ground", "agua equivalente": "water equivalent", "(agua eq.)": "(water eq.)",
    "Helada por radiación (fondo claro)": "Radiation frost (light background)", "Helada por radiación": "Radiation frost", "Helada radiativa": "Radiative frost", "helada radiativa": "radiative frost",
    "Color: temperatura a 1,5 m, solo por debajo de 4 °C (más frío = más violeta). Opacidad: cuánto favorecen las condiciones radiativas (cielo despejado y viento flojo): opaco = despejado y en calma, tenue = nubes o viento que frenan el enfriamiento. Helada radiativa = temperatura bajo 0 °C con condiciones radiativas (favorabilidad ≥ 50 %). Es una guía del modelo a 1,5 m: la helada en el suelo puede ocurrir con 2–3 °C a 1,5 m.":
      "Colour: temperature at 1.5 m, only below 4 °C (colder = more violet). Opacity: how favourable radiative conditions are (clear sky and light wind): opaque = clear and calm, faint = cloud or wind slowing the cooling. Radiative frost = temperature below 0 °C with radiative conditions (favourability ≥ 50 %). It is a model guide at 1.5 m: ground frost can occur with 2–3 °C at 1.5 m.",
    "Temperatura < 2 °C": "Temperature < 2 °C", "Temperatura < 0 °C": "Temperature < 0 °C", "Temperatura < −5 °C": "Temperature < −5 °C", "Temperatura · mínima": "Temperature · minimum",
    "Condiciones radiativas": "Radiative conditions", "Nubosidad": "Cloud cover", "Mín.": "Min.", "bajo 0 °C": "below 0 °C",
    "Generador de mapas": "Map generator", "Desde +h": "From +h", "Hasta +h": "To +h", "Cada": "Every", "Mapas por página": "Maps per page", "actual": "current",
    "Un PNG con todas las páginas, una debajo de otra": "One PNG with all pages stacked", "Un PDF con una página por cuadrícula": "One PDF with a page per grid",
    "Ningún alcance disponible en ese intervalo.": "No lead time available in that range.", "No se pudo generar:": "Could not generate:",
    "Visor sinóptico (modelo global)": "Synoptic viewer (global model)", "Met Office, modelo global de 10 km (datos abiertos en AWS): presión a nivel del mar, T850 y Z500 sobre el Atlántico Norte y Europa.": "Met Office global 10 km model (open data on AWS): mean sea level pressure, T850 and Z500 over the North Atlantic and Europe.",
    "← Visor UKV": "← UKV viewer", "Sinóptico (global)": "Synoptic (global)", "Salida": "Run", "Fotogramas": "Frames", "Todos (cada 1 h)": "All (every 1 h)", "Cada 3 h": "Every 3 h", "Cada 6 h": "Every 6 h",
    "Alcance de la salida:": "Lead time of the run:", "Descarga el mapa en PNG": "Downloads the map as PNG", "Presión a nivel del mar: isobaras y altas/bajas": "Mean sea level pressure: isobars, highs and lows", "T850 en color y altura de 500 hPa en isolíneas": "T850 in colour and 500 hPa height as contours",
    "500 y 850 hPa": "500 and 850 hPa", "Abre el visor sinóptico del modelo global (presión, T850 y Z500 en el Atlántico Norte y Europa)": "Opens the synoptic viewer for the global model (pressure, T850 and Z500 over the North Atlantic and Europe)",
    "menor que": "less than", "mayor que": "greater than", "entre (rango)": "between (range)", "Atajos": "Shortcuts", "Quitar el filtro": "Remove the filter", "Zona de las estadísticas": "Statistics area", "Todo el recorte": "Whole crop", "Europa occidental": "Western Europe",
    "Presión (hPa)": "Pressure (hPa)", "Celdas que cumplen el filtro": "Cells meeting the filter", "Presión < 1000 hPa": "Pressure < 1000 hPa", "Presión < 990 hPa": "Pressure < 990 hPa", "Presión > 1030 hPa": "Pressure > 1030 hPa", "Presión · mínima": "Pressure · minimum",
    "Techo": "Ceiling", "sin techo": "no ceiling", "Visibilidad": "Visibility", "Techo < 200 ft": "Ceiling < 200 ft", "Techo < 500 ft": "Ceiling < 500 ft", "Techo < 1000 ft": "Ceiling < 1000 ft", "Techo < 2500 ft": "Ceiling < 2500 ft",
    "Visibilidad < 200 m": "Visibility < 200 m", "Visibilidad < 1 km": "Visibility < 1 km", "Visibilidad < 5 km": "Visibility < 5 km", "Visibilidad · mínima": "Visibility · minimum", "Visib. mín.": "Min. visib.",
    "techo < 500 ft": "ceiling < 500 ft", "visib. < 1 km": "visib. < 1 km", "techo": "ceiling",
    // Exportación
    "Visor de datos UKV · Datos: Met Office, modelo UKV 2 km (CC BY-SA 4.0), sin garantía · Generado": "UKV data viewer · Data: Met Office, UKV 2 km model (CC BY-SA 4.0), no warranty · Generated",
    // Variables (variables.js)
    "Temperatura a 1,5 m": "Temperature at 1.5 m", "Temperatura máxima (última hora)": "Maximum temperature (last hour)", "Temperatura mínima (última hora)": "Minimum temperature (last hour)",
    "Temperatura máxima de las 6 h previas (00, 06, 12, 18Z)": "Maximum temperature of the previous 6 h (00, 06, 12, 18Z)",
    "Temperatura mínima de las 6 h previas (00, 06, 12, 18Z)": "Minimum temperature of the previous 6 h (00, 06, 12, 18Z)",
    "Temperatura": "Temperature", "Punto de rocío": "Dew point",
    "Presión a nivel del mar": "Mean sea level pressure",
    "Viento a 10 m": "Wind at 10 m", "Velocidad del viento": "Wind speed", "Racha máxima del periodo (1 h; 3 h desde +57 h)": "Maximum gust of the period (1 h; 3 h from +57 h)",
    "Dirección del viento (diferencia)": "Wind direction (difference)", "Viento (vectores)": "Wind (vectors)", "Viento >": "Wind >", "Viento": "Wind",
    "Humedad y nubes": "Humidity and cloud", "Humedad relativa": "Relative humidity",
    "Precipitación": "Precipitation", "Tasa de precipitación (equiv. líquido)": "Precipitation rate (liquid equivalent)",
    "Acumulado de 3 h": "3 h accumulation", "Acumulado de 6 h": "6 h accumulation", "Acumulado de 12 h": "12 h accumulation",
    "Nieve: tasa (equiv. líquido)": "Snow: rate (liquid equivalent)", "Nieve: acumulado de 3 h (equiv. líquido)": "Snow: 3 h accumulation (liquid equivalent)",
    "Nieve: acumulado de 6 h (equiv. líquido)": "Snow: 6 h accumulation (liquid equivalent)", "Nieve: acumulado de 12 h (equiv. líquido)": "Snow: 12 h accumulation (liquid equivalent)",
    "Cota de nieve (0 °C de bulbo húmedo)": "Snow level (0 °C wet-bulb)",
    "Visibilidad y niebla": "Visibility and fog", "Visibilidad": "Visibility", "Probabilidad de niebla": "Fog probability",
    "Altura del terreno": "Terrain height", "Compuestos": "Composites",
    "cota más alta": "higher snow level", "cota más baja": "lower snow level",
    "más cálida": "warmer", "más fría": "colder", "más lluvia": "more rain", "más nieve": "more snow", "más nublada": "cloudier", "más despejada": "clearer",
    "más húmeda": "more humid", "más seca": "drier", "más alta": "higher", "más baja": "lower", "más fuerte": "stronger", "más débil": "weaker",
    "más visibilidad": "better visibility", "más niebla": "more fog",
    "Helada fuerte (< −5 °C)": "Hard frost (< −5 °C)", "Helada (< 0 °C)": "Frost (< 0 °C)", "Día de hielo (< 0 °C)": "Ice day (< 0 °C)",
    "> 16 °C (bochorno)": "> 16 °C (muggy)", "Niebla (< 1 km)": "Fog (< 1 km)", "Despejado (< 20 %)": "Clear (< 20 %)", "Cubierto (> 80 %)": "Overcast (> 80 %)",
    "> 4 mm/h (fuerte)": "> 4 mm/h (heavy)", "> 0,1 mm/h": "> 0.1 mm/h", "> 0,5 mm/h": "> 0.5 mm/h",
    // Regiones (regions.js)
    "Reino Unido": "United Kingdom", "Inglaterra": "England", "Escocia": "Scotland", "Gales": "Wales", "Irlanda del Norte": "Northern Ireland",
    "Orkney y Shetland": "Orkney and Shetland", "Norte (Caithness y Sutherland)": "North (Caithness and Sutherland)", "Sur (Lowlands y Borders)": "South (Lowlands and Borders)",
    "Norte de Gales": "North Wales", "Sur de Gales": "South Wales", "Norte": "North", "Suroeste": "South West", "Sureste": "South East",
  };

  // ---------- Motor ----------
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keys = Object.keys(DICT).sort((a, b) => b.length - a.length);
  const L = "\\p{L}\\p{N}", open = k => /^[\p{L}\p{N}]/u.test(k) ? `(?<![${L}])` : "", close = k => /[\p{L}\p{N}]$/u.test(k) ? `(?![${L}])` : "";
  const RX = new RegExp(keys.map(k => `${open(k)}${esc(k)}${close(k)}`).join("|"), "giu");
  const LOWER = new Map(Object.entries(DICT).map(([k, v]) => [k.toLowerCase(), v]));
  const isLow = c => c === c.toLowerCase() && c !== c.toUpperCase(), isUp = c => c === c.toUpperCase() && c !== c.toLowerCase();
  const withCase = (m, r) => { // conserva si la frase original empezaba en minúscula o mayúscula
    const c = m[0], second = r[1] ?? "";
    if (isLow(c) && !(isUp(second) && r.length > 1 && !/\s/.test(second))) return r[0].toLowerCase() + r.slice(1);
    if (isUp(c)) return r[0].toUpperCase() + r.slice(1);
    return r;
  };
  const cache = new Map();
  const decimals = t => t.replace(/(\d),(\d)/g, "$1.$2"); // 0,1 → 0.1
  function tr(s) {
    if (typeof s !== "string" || !s || !/[\p{L}\d]/u.test(s)) return s;
    let out = cache.get(s); if (out !== undefined) return out;
    out = s.replace(RX, m => { const r = LOWER.get(m.toLowerCase()); return r === undefined ? m : withCase(m, r); });
    out = out.replace(/(\d{1,3}(?:\.\d{3})+)(?= km²)/g, n => n.replaceAll(".", ",")); // 12.345 km² → 12,345 km²
    out = out.includes("<") ? out.split(/(<[^>]*>)/).map((p, i) => i % 2 ? p : decimals(p)).join("") : decimals(out); // sin tocar las etiquetas
    if (cache.size > 5000) cache.clear();
    cache.set(s, out); return out;
  }
  window.UKV_T = tr;

  // ---------- Puntos de salida de texto ----------
  const patchSetter = (proto, prop, wrap) => {
    const d = Object.getOwnPropertyDescriptor(proto, prop); if (!d?.set) return;
    Object.defineProperty(proto, prop, { ...d, set(v) { d.set.call(this, wrap(v)); } });
  };
  patchSetter(Element.prototype, "innerHTML", tr);
  patchSetter(Node.prototype, "textContent", v => typeof v === "string" ? tr(v) : v);
  patchSetter(HTMLElement.prototype, "title", tr);
  patchSetter(HTMLElement.prototype, "innerText", tr);
  const setAttr = Element.prototype.setAttribute, ATTRS = new Set(["title", "aria-label", "placeholder", "alt", "label"]);
  Element.prototype.setAttribute = function (n, v) { return setAttr.call(this, n, ATTRS.has(n) ? tr(String(v)) : v); };
  const ctp = CanvasRenderingContext2D.prototype;
  for (const fn of ["fillText", "strokeText"]) { const o = ctp[fn]; ctp[fn] = function (t, ...a) { return o.call(this, tr(String(t)), ...a); }; }
  const mt = ctp.measureText; ctp.measureText = function (t) { return mt.call(this, tr(String(t))); };
  for (const fn of ["prompt", "alert", "confirm"]) { const o = window[fn].bind(window); window[fn] = (m, ...a) => o(tr(String(m)), ...a); }
  const ct = document.createTextNode.bind(document); document.createTextNode = t => ct(tr(String(t)));

  // ---------- HTML estático ----------
  const walk = root => {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.parentElement?.closest("script,style")) continue;
      if (n.parentElement?.classList.contains("sep") && n.nodeValue.trim() === "a") n.nodeValue = "to"; // «a» de «500 a 800 m»
      else n.nodeValue = tr(n.nodeValue);
    }
    for (const el of root.querySelectorAll("*")) for (const a of ATTRS) if (el.hasAttribute(a)) setAttr.call(el, a, tr(el.getAttribute(a)));
  };
  walk(document.body);
  document.title = tr(document.title);
})();
