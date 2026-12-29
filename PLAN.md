# Plan: dashboard de comparación de pasadas UKV (03Z vs 15Z)

## Objetivo
Comparar visualmente las pasadas 03Z y 15Z del UKV (fuente: TheWeatherOutlook) para una misma hora de validez, en Tmáx, Tmín y punto de rocío, y navegar por horizontes fijos en un visor.

## Hallazgos de la investigación
- `ukv.aspx` es solo un envoltorio; el gráfico es un PNG estático:
  `https://www.theweatheroutlook.com/charts/ukv/{pasada}_{alcance}_{variable}.png`
- Pasadas: 03Z y 15Z. Alcances: 1–54 h cada hora, 57–120 h cada 3 h.
- Verificado (sonda en navegador): `max_temp`, `min_temp`, `dew_point`; prefijos `15` y `03`.
- Los ficheros se **sobrescriben**: no hay histórico. Solo existen la última pasada de cada hora.
- Emparejar por validez: la 03Z necesita alcance = alcance_15Z + 12 h.

### Ejemplos de emparejamiento (15Z de hoy como última pasada)
| Variable | Validez | 15Z | 03Z |
|---|---|---|---|
| Tmáx | 15Z día siguiente | `15_24_max_temp` | `03_36_max_temp` |
| Tmín | 06Z día siguiente | `15_15_min_temp` | `03_27_min_temp` |
| Rocío | 12Z, +2 días | `15_45_dew_point` | `03_57_dew_point` |

## Fases

### Fase 0 — Verificaciones (30 min, antes de escribir código)
1. ~~Probar nombres de dew point y prefijo~~ (hecho con la sonda, ver abajo).
2. Comprobar a qué hora UTC se actualiza cada pasada (para fijar el cron).
3. Comprobar si las imágenes de Tmáx/Tmín son valores instantáneos o agregados del periodo (cambia la interpretación de "validez").
4. Revisar las condiciones de uso de TWO antes de archivar sus imágenes; si no permiten redistribución, el repo/Pages debe ser privado o solo enlazar.

**Resultado (8 oct):** desde el entorno cloud de Claude Code, `theweatheroutlook.com` responde 403 de Cloudflare ("Sorry, you have been blocked") a cualquier petición, con cualquier nombre de fichero. Es un bloqueo de WAF por IP/tráfico automatizado, no un problema de nombres. No se intenta esquivar. Los puntos 1–3 quedan sin verificar y hay que comprobarlos desde un navegador normal (ver `scripts/probe.html` si se añade) o pidiendo permiso a TWO.
**Implicación para la Fase 2:** los runners de GitHub Actions también son IPs de datacenter y es probable que se bloqueen igual. Antes de construir el archivo hay que probar un workflow mínimo, o contactar con TWO, o usar el DataHub del Met Office.

**Actualización (sonda ejecutada en navegador, 8 oct 07:55Z):** verificado que el prefijo es `15` / `03` (`3_` no existe) y que el rocío es `dew_point`. Alcances 24 y 36 existen para ambas pasadas y las tres variables; todas las imágenes miden 690x840. Un `Last-Modified` observado: 05:44Z (≈2 h 45 min tras la 03Z; falta saber a qué fichero corresponde y confirmar el de la 15Z). Confirmado por el usuario: Tmáx/Tmín son de una hora concreta (no de un periodo de 24 h), así que emparejar por alcance es correcto.

**Prueba de runner (8 oct 08:10Z, [run 37748058621](https://github.com/ljd285/UKV-diff-runs/actions/runs/37748058621)):** un runner `ubuntu-latest` recibe también HTTP 403 de Cloudflare en los 3 ficheros probados (con User-Agent identificado). **El archivo automático desde GitHub Actions no es viable sin permiso de TWO.** Alternativas: pedir permiso/allowlist a TWO, usar Met Office DataHub, o un runner self-hosted en IP residencial (p. ej. un equipo propio).

### Fase 1 — Visor estático (MVP)
- `docs/index.html` (HTML/JS sin build) con: selector de variable, deslizador de validez (calcula alcance de cada pasada), vista lado a lado, modo superponer con opacidad, y 3 botones de ejemplo.
- Fallback de nombres de fichero y campo manual para dew point.
- Servido por GitHub Pages desde `/docs`.

### Fase 2 — Archivo propio con GitHub Actions
- `scripts/fetch.py`: descarga los PNG de las 3 variables y alcances configurables, a `docs/archive/{YYYY-MM-DD}/{run}/{variable}/{alcance}.png`, más `manifest.json` (índice de lo disponible, hashes, hora de descarga).
- Workflow `.github/workflows/fetch.yml`: cron ~07Z y ~19Z (ajustar con Fase 0), con reintentos, `workflow_dispatch`, commit del archivo a la rama de datos (`data`) para no ensuciar `main`.
- Retención: purgar >N días; limitar alcances (p. ej. 1–48 h) para controlar el tamaño del repo.
- El visor lee `manifest.json`: elige fecha, compara cualquier par de pasadas archivadas.

### Fase 3 — Mejoras
- Diferencia de píxeles en el servidor (Python/Pillow) y publicar un PNG de diferencias. Evita el límite CORS del navegador, aunque la escala de color sigue siendo frágil.
- Alternativa robusta para diferencias numéricas: datos UKV del Met Office DataHub (requiere API key en GitHub Secrets).
- Alertas/resumen cuando la diferencia entre pasadas supere un umbral.

## Estructura propuesta del repo
```
docs/            # GitHub Pages (visor + archive/)
scripts/fetch.py
.github/workflows/fetch.yml
PLAN.md
```

## Riesgos
- Términos de uso de TWO y posible bloqueo por descargas automáticas (usar User-Agent identificable, pocas peticiones).
- Cambios de nombre/formato de ficheros sin aviso.
- Pasada aún no publicada al ejecutar el cron (mitigar con reintentos y comprobando que el PNG cambió).
- Crecimiento del repo por PNG (retención y rama de datos).

## Siguiente paso
Ejecutar la Fase 0 y, con los resultados, construir la Fase 1 en esta rama (`claude/modest-gauss-rvtfq7`).

## Cambio de fuente: Met Office UKV 2 km en AWS Open Data (8 oct)

TWO bloquea a Actions (ver arriba), así que la fuente pasa a ser el bucket abierto `met-office-atmospheric-model-data` (eu-west-2), prefijo `uk-deterministic-2km/`.

**Verificado**
- Acceso anónimo desde este entorno y desde navegador: **CORS abierto** (`Access-Control-Allow-Origin: *`, también en el listado). Una app solo JS puede leerlo sin backend ni Actions.
- Un ciclo por hora (`YYYYMMDDTHH00Z/`), 17.557 ciclos (2 años de histórico, desde 2024-10-05). Los ciclos **03Z y 15Z llevan 120 h** (~5.000 ficheros, ~27 GB); los demás solo 12 h.
- Fichero: `{validez}-PT{alcance}H00M-{variable}.nc`, NetCDF4/HDF5, ~1,5 MB, malla 970x1042, 2 km, proyección Lambert azimutal de áreas iguales (origen 54,9N -2,5E), valores float32 en **kelvin**.
- Variables: `temperature_at_screen_level` (`air_temperature`), `temperature_at_screen_level_max-PT01H`, `..._min-PT01H`, `temperature_of_dew_point_at_screen_level` (`dew_point_temperature`).
- Los ciclos completos terminan de subirse ~4 h 15 min después de la hora del ciclo (03Z -> ~07:15Z, 15Z -> ~19:15Z).
- h5wasm (Node) lee estos ficheros correctamente.

**Por verificar**
- Que h5wasm funciona en el navegador con ficheros descargados por `fetch`.
- Un fichero `..._max-PT01H` dio 404 con el nombre construido a mano (alcance 36); comprobar el patrón exacto de nombres de max/min.
- Que la malla/proceso coincide con lo que dibuja TWO.

**Diseño propuesto (todo JS, sin backend)**
- Navegador: lista ciclos por S3, elige pasada A y B y alcance, descarga 2 ficheros (~3 MB), lee con h5wasm, resta B-A y pinta en `<canvas>` (diferencia, A y B) con lectura de valor al pasar el ratón y punto de interés por lat/lon (proyección LAEA a mano).
- Opcional: Actions solo para pre-calcular resúmenes (diferencia media/máx por región) si se quiere un panel histórico rápido.

## Estado del visor (8 oct)

- `docs/index.html` + `docs/app.js`: mapa de diferencias A − B de todo el UKV 2 km, leyendo el bucket directamente desde el navegador (h5wasm vendorizado en `docs/vendor/h5wasm`). Variables: T 1,5 m, Tmáx/Tmín última hora, rocío. Comparación con −12/−24/−36/−48 h. Vistas: diferencia (divergente azul/rojo, escala ±1..8 °C), pasada A y pasada B (secuencial azul). Puntos de ciudades sin nombre; costa Natural Earth 50 m (`scripts/build-coast.mjs` -> `docs/coast.json`). Estadísticos: media, MAE, RMSE, extremos, % celdas |Δ|>1 °C.
- `docs/laea.js`: proyección LAEA elipsoidal; coincide con pyproj al metro.
- El visor de imágenes de TWO queda en `docs/images.html`.
- Probado en Chromium con datos reales (claro y oscuro). Durante las pruebas el proxy del sandbox devolvió 404 intermitentes a ficheros que existen; el visor reintenta una vez.

## Variables del visor (8 oct)

Catálogo en `docs/variables.js`: temperatura 1,5 m, Tmáx/Tmín (última hora), rocío, presión a nivel del mar, viento y racha a 10 m, humedad relativa, nubosidad total y tasa de precipitación. Cada entrada define fichero, unidad y conversión, decimales, escalas ±, umbral, textos del signo y rango secuencial.

**Añadir una variable:** 1) localizar el fichero con `node scripts/explore-bucket.mjs` (o el listado S3); 2) abrir un fichero y anotar unidades y rango; 3) añadir una entrada en `VARIABLES` (y un grupo en `GROUPS` si hace falta). No hay que tocar `app.js`.

**Alcances:** la mayoría de variables solo existen cada hora hasta +54 h y cada 3 h de +57 a +120 h (`leads: "std"`); T 1,5 m, Tmáx y Tmín existen cada hora (Tmáx/Tmín desde +1 h). El deslizador solo ofrece alcances para los que existen A y B (corrige que el rocío daba 404 en +55, +56, +58...).

**Pendiente (no incluido):** variables de nivel (presión/altura, 17-65 MB por fichero), dirección de viento (requiere diferencia circular o componentes u/v), acumulados (`-PT01H` hasta +54 h y `-PT03H` desde +57 h: el sufijo cambia con el alcance).

## Viento: dirección y vectores (8 oct)

- Dos variables nuevas en el grupo "Viento a 10 m": **Dirección del viento (diferencia)** (`kind: "wdiff"`, diferencia circular en °, enmascarada donde el viento es < 1,5 m/s en A o B) y **Viento (vectores A y B)** (`kind: "vector"`, módulo de A − B en m/s). Ambas cargan `wind_direction_at_10m` + `wind_speed_at_10m` (4 ficheros por actualización, ~4-5 MB).
- Flechas de A y B en las tres vistas (A, B o ambas), una cada 96 km (media del bloque), longitud proporcional a la velocidad (máx. 20 m/s), con halo para leerse sobre cualquier fondo. Config en `ARROWS` (`docs/variables.js`).
- **Referencia de la dirección:** `wind_from_direction` (grados, de dónde sopla). Los ficheros no dicen si va respecto al norte verdadero o al de la malla. Contraste con balance geostrófico (24 campos, 3 ciclos): pendiente del desfase viento-geostrófico frente a x = −8 ± 1 °/1000 km; esperado 0 si fuera "malla" y ≈ −13 si fuera "norte verdadero" (y la fricción empujaría hacia valores menos negativos). Se asume **norte verdadero** (`WIND_DIR_REFERENCE`) y se giran las flechas la convergencia de meridianos (±13° en los bordes; `makeConvergence` en `docs/laea.js`, proyección inversa validada contra pyproj). Cambiar a `"grid"` si se confirma lo contrario. Las diferencias (circular y módulo vectorial) no dependen de esta elección.

## Cambios del visor tras el primer PR (8 oct)

- **Nombres:** "Última salida" y "Salida anterior" en lugar de pasada A/B.
- **Mapas en paralelo:** botones para mostrar a la vez Última salida, Salida anterior y Diferencia (cualquier combinación, mínimo uno). Cada panel con su título y su leyenda.
- **Zoom por zonas** (`docs/regions.js`): Reino Unido e Irlanda, dominio completo, las cuatro naciones, Escocia (Orkney y Shetland, Norte, Highlands, Sur), Gales (Norte, Sur) e Inglaterra (Norte, Pennines, Midlands, East Anglia, Suroeste, Sureste). Las cajas son aproximadas; se ajustan editando ese fichero. Los mapas se dibujan a la resolución de pantalla y la densidad de flechas se adapta al zoom.
- **Escala fija por variable** (`diffScale` y `range` en `docs/variables.js`), elegida variable a variable: T 1,5 m ±3 °C / −10…30; Tmáx ±3 / −5…35; Tmín ±3 / −10…20; rocío ±3 / −10…20 °C; presión ±2 / 980…1040 hPa; viento ±7 / 0…55 mph; racha ±10 / 0…80 mph; dirección ±30° (fondo 0…55 mph); vectores 0…7 mph (fondo 0…55 mph); humedad ±5 / 20…100 %; nubosidad ±25 / 0…100 %; precipitación ±0,5 / 0…4 mm/h.
- **Viento en mph** (factor 2,23694 desde m/s; las flechas siguen midiéndose internamente en m/s).
- **Sin texto "Descargando…":** durante la carga el mapa se atenúa y la altura de la página no cambia (la línea de validez y la de errores tienen hueco reservado). El deslizador espera 150 ms antes de descargar.

## Paletas de color por variable (8 oct)

Biblioteca en `docs/palettes.js` (generada por `scripts/build-palettes.py`: secuenciales, divergentes, versiones clara y oscura) y elección por variable en `docs/variables.js` (`palette: {map, diff}`, y `center` para una paleta de mapa divergente). Elegidas con muestras sobre datos reales:

| Variable | Mapa de cada salida | Diferencia |
|---|---|---|
| T 1,5 m, Tmáx, Tmín | Clásica meteorológica | Azul–rojo |
| Punto de rocío | Clásica meteorológica | Naranja–verde |
| Presión | Azul–rojo centrada en 1004 hPa (rango 980…1040) | Azul–rojo |
| Velocidad y racha del viento | Plasma | Púrpura–verde |
| Dirección del viento | Plasma (velocidad de fondo) | Marrón–verdeazulado |
| Viento (vectores) | Viridis (velocidad de fondo) | Módulo en amarillo–naranja–rojo |
| Humedad relativa | Amarillo–verde–azul | Marrón–verdeazulado |
| Nubosidad total | Viridis | Marrón–verdeazulado |
| Precipitación | Radar | Marrón–verdeazulado |

Para cambiar una paleta basta editar `palette` de esa variable; para añadir una, `build-palettes.py`. En la leyenda con `center` se indica el valor central y la barra respeta su posición real.

## De "medidor de diferencias" a "visor de datos" (8 oct)

- **Título y arranque:** "Visor de datos UKV"; por defecto se muestra solo la **Última salida** (datos en bruto). *Salida anterior* y *Diferencia* son opcionales.
- **Tooltip por panel:** en los mapas en bruto muestra el valor absoluto de esa salida (en el viento, velocidad y dirección); en el de diferencia, Δ más los valores de ambas salidas. Un valor que se redondea a cero no lleva signo (sin "−0.0").
- **La salida anterior solo se descarga si hace falta** (cuando se muestra ella o la diferencia). Sin ella, el desplegable "Comparar con" queda deshabilitado y el alcance llega a +120 h (con comparación, hasta +108 h por el desfase).
- **Estadísticas:** mínimo, media y máximo de cada mapa en bruto mostrado (en el viento, de la velocidad) y, si se muestra la diferencia, sus estadísticos de siempre.
- **Flechas** de cada salida solo cuando su panel (o la diferencia) está visible; la clave lo refleja.

## Filtro de valores (8 oct)

- **Qué hace:** fila "Filtro de valores" con operador (Sin filtro, Menor que, Mayor que, Entre), uno o dos umbrales en la unidad de la variable y atajos por variable. Las celdas que no cumplen quedan sin pintar. No descarga nada: solo repinta.
- **Dónde actúa:** en los mapas en bruto, sobre el valor de esa salida (en el viento, sobre la velocidad); en el mapa de **Diferencia**, en las celdas donde **cumple alguna de las dos salidas** (así se ve dónde cambió una situación que aparecía en una y no en la otra). También oculta las flechas del viento donde la velocidad no cumple.
- **Estadísticas:** mínimo, media y máximo solo de las celdas que cumplen, y el porcentaje de celdas que cumplen el filtro.
- **Título de cada panel:** indica el filtro activo (línea reservada: activarlo no desplaza los mapas).
- **Al cambiar de variable el filtro se reinicia** (otra unidad). Un segundo clic en un atajo activo lo quita.
- **Atajos** (`FILTER_PRESETS` en `docs/variables.js`): puntos de partida habituales, p. ej. helada < 0 °C, > 20 y > 30 °C, rachas > 40/50/60 mph, precipitación > 0,1 / 1 / 4 mm/h. Se editan o amplían allí sin tocar el visor.

## Altura del terreno y filtro de altitud (8 oct)

- **Datos:** `height_of_orography` (`surface_altitude`, metros, malla del modelo). Es **idéntico en todas las salidas y alcances** (comprobado), así que el visor lo descarga **una vez por sesión** (alcance 0) y lo reutiliza. Máximo en el dominio 3423 m (Alpes); el 68,8 % de las celdas está a 0 m (casi todo mar).
- **Variable "Altura del terreno"** (grupo "Terreno", `static: true` en `docs/variables.js`): se muestra solo en bruto, con paleta de relieve y rango 0…1000 m; no hay comparación y se deshabilitan el alcance, "Comparar con" y los mapas de Salida anterior y Diferencia. El filtro de valores funciona sobre ella (atajos > 100/300/600/900 m).
- **Filtro de altitud del terreno** (fila "Altitud del terreno"): "Desde X m" a "Hasta Y m" en pasos de 100 m, más atajos (< 100, 100–300, 300–600, > 600, > 900 m). Vale para **todas las variables**, se combina (Y) con el filtro de valores y afecta a mapas, flechas del viento, estadísticas y títulos. El intervalo es [desde, hasta): el límite superior no se incluye, así las bandas consecutivas no se solapan. Si se elige un máximo ≤ mínimo, se corrige a mínimo + 100 m.
- **Tooltip:** todos los mapas (menos el del propio relieve) añaden "Terreno N m".

## Máscara de tierra y mar (8 oct)

- **Datos:** `landsea_mask` (`land_binary_mask`, entero 0/1, malla del modelo), igual en todas las salidas y alcances; ~0,1 MB. Solo el 31,4 % de las celdas es tierra. Se carga una vez por sesión junto al relieve.
- **Filtro "Superficie":** Tierra y mar / Solo tierra / Solo mar. Se combina (Y) con el filtro de altitud y el de valores, y actúa sobre mapas, flechas, estadísticas y títulos. Resuelve que bandas bajas como "< 100 m" incluyeran el mar (altura 0).
- **Tooltip:** junto al terreno indica "tierra" o "mar".
- **Detalle de los datos:** unas pocas celdas marcadas como mar tienen altura > 0 (el 0,14 % del mar, hasta 339 m; lagos y estuarios del modelo), y el 1 % de la tierra tiene altura 0. Es lo que dice el modelo, no un fallo del visor.

## Acumulados de precipitación y valores mínimos (9 oct)

- **Acumulados de 3, 6 y 12 h** (grupo Precipitación): `precipitation_accumulation-PT01H` (alcances +1…+54 h, cada fichero = la hora anterior) y `-PT03H` (+57…+120 h, cada fichero = las 3 h anteriores). El visor suma los ficheros que cubren (validez − N h, validez]: p. ej. el de 6 h a +57 h usa los horarios de +52, +53 y +54 y el bloque de +57. Los ficheros vienen en metros de agua equivalente (× 1000 = mm). Verificado contra un cálculo independiente en Python (máximos, medias y % de celdas idénticos).
- **Alcances válidos:** el acumulado de N h necesita al menos N h de pronóstico y que su final caiga en un alcance con fichero (cualquier hora hasta +54 h; desde ahí, múltiplos de 3 desde +57 h). Con comparación, también el de la salida anterior (+12 h): p. ej. a +50 h no hay pareja.
- **Coste:** hasta 12 ficheros (~8 MB) por salida; al mover el deslizador un paso solo se descarga el fichero nuevo (caché).
- **Caché con límite** (60 campos, el menos usado se descarta): cada campo ocupa ~4 MB y recorrer acumulados de 12 h llenaría la memoria. El relieve y la máscara tierra/mar se guardan aparte.
- **Escalas fijas elegidas:** 3 h: ±5 mm / mapa 0…20 mm; 6 h: ±10 / 0…40; 12 h: ±15 / 0…60 (paletas radar y marrón–verdeazulado, como la tasa de precipitación). Atajos del filtro: > 1, 5, 10 mm (3 h); > 1, 10, 20 mm (6 h); > 1, 10, 25, 40 mm (12 h).
- **Valores mínimos (`minValue: 0.1`)** en viento, racha, dirección, vectores, tasa y acumulados: las celdas por debajo no se pintan, no cuentan en las estadísticas y sus flechas se omiten; en la diferencia solo se omite una celda si está por debajo **en las dos salidas**. Se aplica en la unidad mostrada (mph, mm/h, mm). Nuevo dato en las estadísticas: % de celdas con valor ≥ mínimo (p. ej. área con lluvia) y nota en la leyenda. Efecto medido: tasa de precipitación 79,6 % de las celdas excluidas; viento y racha ~0 % (a 0,1 mph casi no hay celdas en calma).

## Mínimo de viento a 2 mph (9 oct)

- `minValue` de **velocidad del viento, racha, dirección y vectores: 2 mph** (antes 0,1). Las celdas con menos de 2 mph no se pintan, no cuentan en las estadísticas y sus flechas se omiten; la leyenda lo indica. La precipitación (tasa y acumulados) mantiene 0,1.
- Efecto medido (salida 03Z del 8 oct, +24 h): viento 0,59 % de las celdas sin pintar, racha 0,02 %. El mapa de la diferencia de dirección además descarta, como antes, las celdas con viento < 1,5 m/s (≈ 3,4 mph) en alguna de las dos salidas.

## Formato de fecha del pronóstico (9 oct)

- El alcance se muestra siempre como **alcance + hora y fecha de validez**, en español y en UTC: `+30h 21Z Sábado 10 de octubre`. Sale en la etiqueta del deslizador y en el título de cada mapa.
- **Título de cada mapa en dos líneas** (más la línea reservada de filtros): 1) nombre y salida en forma corta (`Última salida · salida 15Z vie 9 oct`); 2) alcance y fecha del pronóstico (`+30h 21Z Sábado 10 de octubre`). La salida anterior lleva su propio alcance (`+42h …`), y la diferencia, `validez …`. Las tres líneas tienen altura fija, así que los mapas siguen alineados.
- **Línea de validez:** `Validez 21Z Sábado 10 de octubre`; en los acumulados, `Acumulado de 6 h · de 15Z a 21Z del Sábado 10 de octubre`, o con las dos fechas completas si cruza medianoche.
- Helpers en `docs/app.js`: `hourText`, `dayText`, `stampText`, `shortStamp` y `fcText`.

## Prueba de maquetación: panel lateral, plegable y barra de tiempo fija (14 oct)

- **Dos disposiciones** con un interruptor en la cabecera (se recuerda en `localStorage`): «Panel a la izquierda» (columna de 340 px fija al desplazar) y «Panel arriba» (la de antes).
- **Panel de ajustes plegable** (`☰ Mostrar ajustes` / `✕ Ocultar ajustes`), también recordado. Plegado, los mapas ocupan todo el ancho.
- **Barra de tiempo siempre visible** (sticky, fuera del panel): botón de plegar, ◀ ▶, etiqueta de alcance y deslizador. Funciona con el panel plegado y con la página desplazada. El aviso de estado/error es una superposición bajo la barra, así que ya no desplaza los mapas.
- **Mapas más pequeños:** la altura se limita a la ventana (`--mapH = max(360px, 100vh − 290px)`) y el ancho sigue la proporción de la zona (`--ar`).
- Medido en 1400×900: mapa lateral 445×610; 3 mapas 313×429; plegado 430×590; barra fija a y=8 tras desplazar 700 px; sin errores en consola. En pantallas ≤ 900 px el panel lateral pasa arriba.

## Nueva escala de la nubosidad (14 oct)

- Nubosidad total: mapa con la paleta **«Sol–nube»** (amarillo = despejado → gris → azul pizarra = cubierto; nueva en `docs/palettes.js`, con versión oscura propia) y diferencia **púrpura–naranja** (púrpura = más despejada, naranja = más nublada). Rango fijo 0…100 %, diferencia ±25 %, sin cambios.
- Descartadas: viridis (la anterior; el amarillo vivo sobre el cielo cubierto era poco intuitivo), «Cielo» azul→blanco y Cividis.

## Nieve, visibilidad/niebla y racha máxima (14 oct)

- **Racha de viento sustituida** por la **racha máxima del periodo** (`wind_gust_at_10m_max-PT01H` hasta +54 h; `-PT03H` de +57 a +120 h). Nuevo campo `fileByLead` (el nombre del fichero depende del alcance); alcances desde +1 h. La línea de validez indica «máximo de la hora previa / de las 3 h previas». La clave interna sigue siendo `gust`; mismas escalas (0…80 mph, ±10).
- **Grupo Nieve:** tasa (`snowfall_rate`, mm/h de equivalente líquido; rango 0…2, ±0,5, mínimo 0,05); acumulados de 3/6/12 h (`snowfall_accumulation-PT01H`/`-PT03H`, misma lógica que la lluvia; rangos 0…10/20/30 mm, ±3/5/10); **cota de nieve** = cota 0 °C de bulbo húmedo (`height_AGL_at_wet_bulb_freezing_level`). El fichero da la altura **sobre el suelo**: con `addTerrain: true` el visor le suma el relieve para mostrarla sobre el nivel del mar (rango 0…3000 m, ±200 m). Paleta nueva «Nieve» (azul→violeta) con diferencia marrón–verdeazulado; la cota usa «clásica» + azul–rojo.
- **Grupo Visibilidad y niebla:** visibilidad (`visibility_at_screen_level`, m → km; rango 0…20 km, ±5 km; paleta nueva «Visibilidad», poca visibilidad = intenso) y probabilidad de niebla (`fog_fraction_at_screen_level`, 0…100 %, ±25, mínimo 5 %, grises + púrpura–verde). Atajos de filtro: niebla < 1 km, < 5 km, < 10 km.
- Probado en Chromium con datos reales (salida 15Z del 13 oct): todas cargan, sin errores en consola. Escalas elegidas como primera propuesta, pendientes de ajuste si no convencen.

## Ajustes de escalas de nieve y visibilidad (14 oct)

- **Cota de nieve:** rango 0…1000 m (el relieve del Reino Unido no pasa de ~1300 m, así que más arriba no aporta) con la paleta nueva «Frío→calor» (azul oscuro = nieve a nivel del mar → crema → naranja). Diferencia ±200 m sin cambios.
- **Tasa de nieve:** rango 0…4 mm/h.
- **Visibilidad:** las celdas por encima de 20 km no se pintan (se ve el fondo). Nuevo campo `maxValue` (análogo a `minValue`): solo afecta al dibujo, no a las estadísticas; en la diferencia se omite una celda si está por encima en las dos salidas; la leyenda lo indica.
- Probado con la salida 15Z del 5 ene 2026 (fría: mediana de la cota 215 m).

## Isolíneas (14 oct)

- Interruptor **Isolíneas No/Sí** en el panel (se recuerda en `localStorage`), disponible en **todas las variables**. Se dibujan sobre cada mapa; en la diferencia, las de la **última salida**. Respetan los filtros de valor, superficie y altitud.
- **Cálculo** en el navegador (`docs/contours.js`): *marching squares* sobre la malla completa, una vez por campo y salida (caché que se reinicia al cambiar de variable, alcance o salida; al hacer zoom o cambiar de zona solo se vuelve a dibujar). Antes se suaviza el campo con un filtro [1 2 1] (`smooth` pasadas) y se descartan las líneas formadas por menos de `minSegs` segmentos conectados (bucles de ruido).
- **Niveles** = múltiplos de `step` dentro del rango fijo del mapa (y por encima de `minValue` / por debajo de `maxValue`); una de cada `major` es principal (más gruesa y con el valor escrito, etiquetas separadas ≥ 150 px). Tabla `CONTOURS` al final de `docs/variables.js`: T 2 °C (principal cada 10), presión 4 hPa (cada 20), viento 5 mph, racha 10 mph, HR 10 %, nubosidad 25 %, lluvia 1 mm/h, acumulados 2/5/10 mm, nieve 1 mm/h y 2/5/5 mm, **cota de nieve 100 m** (principal cada 500), visibilidad 5 km, niebla 25 %, relieve 100 m.
- Leyenda: «Isolíneas cada N unidad». Probado en Chromium (cota de nieve, T, presión, viento; mapa, anterior y diferencia, con zoom a Highlands), sin errores.

## Nubosidad por capas (16 oct)

- Tres variables nuevas en «Humedad y nubes»: **Nubosidad baja, media y alta** (`cloud_amount_of_low/medium/high_cloud`, fracción 0–1 → %). Mismas escala fija (0…100 %), diferencia (±25 %), paleta «Sol–nube» + púrpura–naranja, atajos de filtro (< 20 %, > 80 %) e isolíneas (cada 25 %) que la nubosidad total, con base común `CLOUD_BASE` en `docs/variables.js`. Alcances: los habituales (cada hora hasta +54 h y cada 3 h hasta +120 h).
- Probado en Chromium con la salida 15Z del 5 ene 2026; sin errores.

## Fotogramas del deslizador y Tmáx/Tmín de 6 h (17 oct)

- **Selector «Fotogramas del deslizador»** (Todos / cada 3 / 6 / 12 / 24 h; se recuerda en `localStorage`): el deslizador y las flechas ◀ ▶ solo recorren esos alcances. El paso se cuenta desde +0 h (`validLeads(cfg, offset, cycleHour, step)` en `docs/variables.js`); con la comparación, solo cuentan los alcances de la última salida que tienen pareja.
- **Tmáx y Tmín de las 6 h previas** (`tmax6`, `tmin6`, grupo Temperatura): máximo (mínimo) de los 6 ficheros horarios `temperature_at_screen_level_max/min-PT01H` que cubren (validez − 6 h, validez], solo a las **00, 06, 12 y 18Z** (validez; «24Z» = 00Z del día siguiente). Implementado con `accum.op` (`"max"`/`"min"`; sin `block`, todos los ficheros son horarios) y `validHours: [0, 6, 12, 18]`, que filtra los alcances según la hora de la salida (03Z o 15Z) y por tanto se recalcula al cambiar fecha o salida; con `validHours`, el paso de los fotogramas se cuenta desde el primer alcance disponible (así «cada 12 h» da 00Z y 12Z). Mismas escalas, paletas, filtros e isolíneas que Tmáx/Tmín.
- Verificado contra un cálculo independiente en Python (salida 15Z del 5 ene 2026, validez 12Z del 6 ene): Tmáx −28,8 / 4,5 / 13,6 °C y Tmín −37,0 / 2,1 / 12,4 °C (mín / media / máx), idénticos. La caché de acumulados ahora incluye fichero y operación en la clave.

## Valores sobre el mapa y ámbito de las estadísticas (17 oct)

- **Selector «Valores en el mapa»:** *Ninguno*, *Máximo y mínimo*, *Picos (según el filtro de valores)* y *Rejilla de valores*. Todo se calcula en el navegador con los datos ya descargados. Cada mapa usa sus propios valores (en la diferencia, la diferencia). Se respetan los filtros de valor, superficie y altitud y los valores no pintados (`minValue`/`maxValue`).
  - **Máx. y mín.:** marcador ▲ (rojo) y ▼ (azul) en la celda exacta, con el valor y la unidad.
  - **Picos:** con el filtro «mayor que» muestra los 8 mayores valores, con «menor que» los 8 menores y en otro caso 5 de cada; separados al menos 25 celdas (50 km) para que no se amontonen en el mismo núcleo. Se cachean por mapa/filtro/ámbito.
  - **Rejilla:** un número cada ~46 px de pantalla (60 en la diferencia), alineado a la malla; al hacer zoom aparecen más. Valor de la celda, sin interpolar.
- **Selector «Ámbito de estadísticas y marcas»:** *Zona visible* (la elegida en «Zona», por defecto), *Reino Unido e Irlanda* (la caja `uk`) o *Dominio completo*. **Corrige las estadísticas**, que antes contaban siempre todo el dominio del modelo: mínimo/media/máximo, % de celdas y diferencias usan ahora solo el ámbito. Encabezado: «Estadísticas del ámbito: … · ≈ N km²».
- **Estadísticas ampliadas:** los mínimos y máximos indican **dónde** están (lat/lon de la celda, con la proyección inversa de `docs/laea.js`) y «celdas que cumplen los filtros» añade el área (cada celda ≈ 4 km²). Se evita el «-0.0» (`fixed`).
- «Solo Reino Unido» con fronteras exactas (polígono de países) queda como posible mejora; de momento el UK es la caja «Reino Unido e Irlanda». Altas y bajas (A/B) de presión, también pendiente.
- Probado en Chromium (T con ámbito dominio/UK/Highlands; extremos, rejilla con zoom y picos con filtro < 0 °C; viento en los tres mapas con diferencia): sin errores. Con ámbito «Dominio completo» las estadísticas coinciden con las anteriores (−34,3 / 4,0 / 13,7 °C).

## Modo «dos variables» (17 oct)

- **Selector «Mapas por variable»: Una variable / Dos variables.** En el modo de dos variables se ven, lado a lado, **la última salida de cada variable** (mapa 1 con «Variable del mapa 1», mapa 2 con «Variable del mapa 2», por defecto nubosidad total). Se ocultan los botones de salida anterior/diferencia y «Comparar con»; al volver a «Una variable» se restauran.
- **Filtros de valor independientes:** cada mapa tiene su propio filtro (tipo, valores y atajos de su variable, en su unidad). Los filtros de superficie y altitud, la zona, las isolíneas, los valores sobre el mapa y el ámbito son comunes. Cada mapa conserva su paleta, leyenda, flechas de viento, isolíneas y marcas.
- **Tiempo común:** deslizador, fotogramas y fecha/salida compartidos; solo se ofrecen los alcances en que existen las dos variables (la estática, como el relieve, no limita).
- **Cursor sincronizado:** el cuadro de valores muestra las dos variables en la celda (más terreno y tierra/mar) y aparece una cruz en el mismo punto de los dos mapas.
- **Estadísticas:** un bloque por variable, con el mismo ámbito.
- **Implementación:** `state.sec` es el contexto del segundo mapa (variable, datos, filtro, cachés); `withCtx` lo intercambia con los campos de `state` (cfg, layers, meta, filter, images, cachés, shown) mientras se dibuja, de modo que el resto del código (dibujo, filtros, isolíneas, marcas, estadísticas) no cambia. El filtro de valores pasa a tener dos juegos de controles (`FUI`).
- Probado en Chromium (T + nubosidad con filtros distintos «< 0 °C» y «> 80 %», T + viento, T + presión con isolíneas y extremos en Highlands, relieve + presión, vuelta a una variable): sin errores.

## Isolíneas de otra variable (18 oct)

- **Selector «Variable de las isolíneas»** (por defecto «La misma variable del mapa»): con «Isolíneas: Sí» y otra variable elegida, todos los mapas dibujan las isolíneas de esa variable (equidistancia, suavizado y etiquetas de `CONTOURS`) sobre su propio mapa; p. ej. temperatura de fondo con isobaras cada 4 hPa. Funciona en el modo de una variable (mapa, salida anterior y diferencia) y en el de dos.
- **Datos y alcances:** la variable de las isolíneas se descarga con la misma salida y alcance (la salida anterior, para el mapa de la salida anterior) y los alcances ofrecidos son los comunes a todas las variables en juego. Para la diferencia se usan las isolíneas de la última salida. Se recalculan al cambiar de variable, alcance o salida.
- **Filtro de valores:** el del mapa también restringe las isolíneas de otra variable (solo donde el mapa se pinta). La leyenda indica «Isolíneas de <variable> cada N unidad» y el cuadro de valores añade el valor de esa variable en la celda.
- Con el relieve como mapa único no se ofrecen (la variable estática no limita alcances; se ignoran).
- Probado en Chromium: T + isobaras (mapa, salida anterior y diferencia), dos variables (T/nubosidad) con isolíneas de viento, y vuelta a «La misma variable»; sin errores.

## Ámbito «Solo Reino Unido (fronteras)» (18 oct)

- Nueva opción del selector de ámbito: las estadísticas y las marcas (máx./mín., picos y rejilla) cuentan solo las celdas del Reino Unido (Inglaterra, Escocia, Gales, Irlanda del Norte y sus islas), sin Irlanda, Francia ni mar.
- **Datos:** `docs/uk.json` (32 kB, ≈ 8 kB comprimido), generado con `node scripts/build-uk.mjs` a partir de Natural Earth 1:10m (`world-atlas`, `countries-10m.json`, «United Kingdom»): 56 anillos, 2366 puntos, redondeados a 2 decimales (~1 km) y simplificados con Douglas–Peucker (0,01°, ≈ 1 km, la mitad de una celda).
- **Máscara:** el contorno se proyecta a la malla y se rasteriza en un lienzo del tamaño de la malla (`ukOutlineMask`); una celda es del UK si queda cubierta más de la mitad. Se cachea con el resto del ámbito.
- **Verificación:** 243.692 km² (el área oficial del Reino Unido es ≈ 243.610 km²); el máximo del relieve del modelo dentro del UK es 1052 m en 57,09° N 3,65° O (Cairngorms; el UKV a 2 km suaviza las cimas, por eso el Ben Nevis no llega a su altura real de 1345 m). Con T (6 ene 2026, +24 h) el mínimo dentro del UK es −4,6 °C en Shetland y el máximo 8,6 °C en Cornualles.

## Altas y bajas de presión (19 oct)

- Nueva opción **«Altas y bajas de presión»** en «Valores en el mapa»: dibuja una **A** (alta, roja) o una **B** (baja, azul) con la presión en hPa en cada extremo de la zona visible, sobre el mapa de **cualquier variable** (se descarga la presión a nivel del mar con la misma salida y alcance; los alcances ofrecidos son los comunes). Funciona en el mapa de la última salida, de la salida anterior (con su presión) y de la diferencia (con la de la última salida), y en el modo de dos variables.
- **Detección** (`findHighLow` en `docs/app.js`): el campo de presión se suaviza (4 pasadas [1 2 1]) y un punto es una alta (baja) si es el máximo (mínimo) de su entorno circular de ~180 km y lo supera en ≥ 2 hPa; se descartan los de los 60 km del borde del dominio (artefactos) y, entre dos del mismo tipo a menos de 180 km, se conserva el más intenso. Se calcula una vez por campo y salida y se cachea.
- Es independiente del ámbito de las estadísticas: se marcan todos los que caen en la zona visible. Probado el 6 ene 2026 15Z: B 998 hPa sobre Escocia y B 1010 hPa al suroeste de Irlanda; sin errores.

## Panel en secciones plegables y resumen de lo activo (19 oct)

- **Tres secciones plegables** (`<details>`) en el panel izquierdo, en un orden más lógico: **Datos** (modo una/dos variables, variables, fecha y salida, comparar con, fotogramas), **Vista** (mapas a mostrar, zona, isolíneas y su variable, valores en el mapa, ámbito) y **Filtros** (valor —uno por mapa en el modo de dos variables—, superficie y altitud). «Datos» y «Vista» abiertas y «Filtros» plegada por defecto; el estado de cada sección se recuerda (`ukv.sec.*`). Cada sección muestra un **número** con los ajustes activos que contiene.
- **Resumen de lo activo** (`#active`, bajo la barra de tiempo, fuera del panel: se ve también con el panel plegado): una etiqueta por cada ajuste que no está por defecto (fotogramas, comparar con, mapas extra, zona, isolíneas, valores en el mapa, ámbito, filtros de valor, superficie, altitud). Un clic en una etiqueta quita ese ajuste; **«Restablecer todo»** (con 2 o más) los quita todos (no toca variable, fecha ni modo). Se redibuja en cada `drawAll`.
- Probado en Chromium: etiquetas y números tras activar fotogramas, zona, isolíneas, valores, filtro y superficie; quitar una; recargar (persisten las opciones guardadas); restablecer; con el panel plegado; sin errores.

## Atajos de teclado y reproducción (20 oct)

- **Atajos** (no actúan al escribir en un campo, con un selector enfocado ni con la ayuda abierta; los selectores y la fecha sueltan el foco al elegir): **← →** alcance anterior/siguiente; **Mayús + ← →** saltar 24 h; **Inicio / Fin** primer/último alcance; **Espacio** reproducir/pausar; **[ ]** variable anterior/siguiente; **P** mostrar/ocultar el panel; **1 / 2** una/dos variables; **B / D** salida anterior / diferencia (modo de una variable); **I** isolíneas; **V** siguiente opción de «Valores en el mapa»; **R** restablecer todo; **?** ayuda. Botón «⌨ Atajos» en la cabecera con la lista (`<dialog>`).
- **Reproducción** (botón ⏵/⏸ junto a ◀ ▶ y tecla Espacio): avanza un fotograma cada ~0,7 s tras cargarlo (respeta los fotogramas elegidos), al final vuelve al principio; cualquier cambio manual del alcance la detiene.
- Probado en Chromium: todos los atajos, la reproducción y su pausa, que no actúen escribiendo en la fecha y la apertura/cierre de la ayuda; sin errores.

## Enlace compartible, tema y primer fotograma (19 oct)

- **Enlace compartible:** el estado de la vista se guarda en la URL (`#d=2026-01-05&r=15&v=tmax&m=2&v2=wind&l=12&f=6&z=sco-highlands&c=1&ov=pmsl&mk=extremes&sc=ukonly&fl=gt:5&fl2=between:10:30&su=land&el=100:600`): fecha, salida, variables, modo, alcance, fotogramas, comparación, mapas, zona, isolíneas (y su variable), valores en el mapa, ámbito, filtros de valor de cada mapa, superficie y altitud. Solo se escribe lo que no es por defecto (más `d`, `r`, `v` y `l`); se actualiza en cada redibujado (`syncUrl`, `history.replaceState`) y el botón **«🔗 Copiar enlace»** de la cabecera lo copia. Al abrir un enlace se aplica `applyUrlState`; lo que falte se toma por defecto (el enlace reproduce la vista, no los ajustes guardados en el navegador), y un cambio de `#` con la página abierta (`hashchange`) lo vuelve a aplicar. Verificado: el estado de un enlace complejo (modo de dos variables, filtros, zona, isolíneas…) se reproduce idéntico en otra sesión.
- **Tema Auto / Claro / Oscuro** (selector en la cabecera y tecla **T**): «Auto» sigue al sistema; «Claro» y «Oscuro» lo fuerzan (`data-theme` en `<html>`, guardado en `localStorage` y aplicado antes de pintar). El modo oscuro redibuja mapas, leyendas, flechas e isolíneas con las paletas oscuras; en oscuro el texto de los botones activos pasa a ser oscuro (`--on-accent`) para no perder contraste.
- **Primer fotograma:** al abrir la página (o al volver desde el relieve) el alcance por defecto es **+9 h**: las **12Z** con la salida 03Z y las **00Z** con la 15Z (`DEFAULT_LEAD`). Un enlace con `l=` manda sobre este valor.

## Mejoras para móvil (19 oct)

- **Pantallas ≤ 700 px:** los mapas van primero; la **barra de tiempo se fija abajo** (al alcance del pulgar; en dos filas: deslizador y, debajo, «☰ Ajustes», ◀, ▶, ⏵) y los **ajustes son una hoja que sube desde ella** (hasta el 68 % de la altura, con desplazamiento propio), cerrada al abrir y sin recordarse (`ukv.collapsed` solo guarda la preferencia de escritorio). La hoja se apoya en la barra aunque cambie de altura (`--tbh`, `ResizeObserver`); el aviso de error sube sobre la barra; `env(safe-area-inset-bottom)` respeta la zona del gesto de inicio.
- **Cabecera compacta:** sin subtítulo, ni selector de disposición ni botón de atajos (no aplican); quedan «Copiar enlace» y el tema.
- **Táctil:** un toque (o arrastrar en horizontal) en un mapa muestra el cuadro de valores, **encima del dedo**, y se queda hasta el siguiente toque fuera de los mapas; arrastrar en vertical sigue desplazando la página (`touch-action: pan-y`). Con puntero grueso (`pointer: coarse`) los controles miden ≥ 38–42 px.
- Probado en Chromium con emulación de móvil (390 × 844, táctil): sin desbordamiento horizontal, barra fija abajo, hoja de ajustes abre/cierra, ▶ avanza, toque en el mapa muestra los valores y un toque fuera los oculta, y modo de dos variables; escritorio sin cambios (resumen de lo activo, secciones y atajos verificados de nuevo).

## Tema oscuro: solo cambia el fondo (20 oct)

- El tema oscuro cambia **solo el fondo de la página y de los paneles**, ahora en **azul marino** (`--bg #0f1a2e`, paneles `#16243b`, líneas `#2a3a58`) en lugar de casi negro. **Los mapas se dibujan igual que en el tema claro**: mismas paletas (se dejan de usar las variantes oscuras), costa, puntos de ciudades, flechas, isolíneas y etiquetas (antes, en oscuro, la costa y los puntos pasaban a blanco). Donde el mapa no se pinta (filtros, valores mínimos) el fondo del lienzo es un gris azulado suave (`#c4ccdb`) para que la costa oscura se siga viendo. Verificado: el brillo medio del mapa es idéntico en claro y oscuro.
- **Corrección (20 oct):** el contenido de los lienzos de los mapas es **idéntico** en los dos temas, también el fondo donde no se pinta (`--surface` vuelve a `#f0efec` en el oscuro; antes era un gris azulado). Verificado comparando los píxeles de los mapas en claro y oscuro con isolíneas y extremos, filtros, rejilla de valores con zoom y el modo de dos variables: iguales. Solo cambia lo que está fuera de los lienzos (página, paneles, textos de títulos y leyendas, controles).

## Secciones del panel destacadas (20 oct)

- Los títulos **Datos, Vista y Filtros** llevan una **banda de color** a todo el ancho (como un resaltado), con una barra gruesa a la izquierda (sin subrayado bajo el título): azul (Datos), verde (Vista) y ámbar (Filtros), con variantes más claras en el tema oscuro (`--sec-*`, `color-mix` sobre el fondo del panel). Al pasar el ratón la banda se intensifica. Sin cambios de comportamiento (siguen plegándose, con el número de ajustes activos).

## Primer bloque del documento de mejoras (30 nov)

Del documento «Mejoras» (14 ideas) se hace primero lo más sencillo:
- **Isolíneas de presión hasta 940 hPa:** `contour.range` (nuevo) permite contornear fuera del rango de color; la presión usa 940–1060 hPa (31 niveles cada 4 hPa; principales y etiquetadas cada 20).
- **Fronteras más marcadas:** la costa se dibuja con un trazo oscuro más grueso (1,7 px, opacidad 0,9) sobre un halo claro de 3,6 px, para que destaque sobre cualquier color del mapa.
- **Cabecera de cada mapa** (ideas 2 y 9): el nombre de la variable en grande (1,1 rem, negrita) con una etiqueta del mapa (Última salida / Salida anterior / Diferencia; en el modo de dos variables no hace falta), debajo «UKV 2 km · salida 15Z lun 5 ene» y el alcance con la fecha de validez. Con varios mapas el título reserva dos líneas para que queden alineados.
- **Vistas guardadas / favoritos** (idea 3): nueva sección «Favoritos» (antes «Vistas»; plegada por defecto, amarilla) con 8 vistas de fábrica (temperatura y nubosidad, viento y presión, presión con altas y bajas, lluvia 6 h y viento, precipitación e isobaras, nieve y cota, niebla y visibilidad, Tmáx/Tmín de 6 h) y «Mis vistas» (`ukv.favs` en `localStorage`; «＋ Guardar la vista actual» pide un nombre; ✕ borra). Una vista es un trozo de la URL (variable, modo, zona, isolíneas, valores, filtros…) **sin fecha, salida ni alcance**: al aplicarla se conservan los actuales.
- **Estadísticas** (parte fácil de la idea 10): bloque «Punto observado» con las coordenadas, la celda y los valores del último punto sobre el que se pasó el cursor o se tocó (también con dos variables); el máximo y el mínimo añaden la **altura del terreno** de su celda; la cabecera de las estadísticas indica el **fotograma** (alcance y hora de validez) al que se refieren. La hora del máximo «en el periodo» (todos los fotogramas) queda para el bloque de series temporales.
- **Cambio de formato (30 nov):** la sección «Vistas» pasa a llamarse **«Favoritos»** y su color, de morado a **amarillo** (`--sec-vistas`: `#e0b100` en claro, `#f6d24a` en oscuro).

## Segundo bloque del documento de mejoras (1 dic)

- **Zoom libre** (idea 6): se acerca con **Ctrl + rueda** (también el pellizco del panel táctil; sin Ctrl la página se desplaza), **doble clic**, los botones **＋ － ⤢** de cada mapa o las teclas **+ − 0**; se **arrastra** para mover. Con dedos: dos dedos acercan y mueven; un dedo mueve el mapa si ya tiene zoom (con zoom, el lienzo pasa a `touch-action: none`) y, si no, muestra valores / desplaza la página. Todos los mapas comparten el zoom; el máximo deja unas 10 celdas (20 km) de ancho. El zoom va en la URL (`zb=sx,sy,sw,sh`, en píxeles de malla) y es una etiqueta de «Activo»; elegir otra zona lo reinicia. «Zona visible» (estadísticas y marcas) sigue al zoom («zoom libre»). Estadísticas y URL se actualizan al terminar el gesto (con retardo) para no sobrecargar.
- **Puntos de rejilla** (idea 11): interruptor «Puntos de rejilla» en Vista (`gp=1`): un punto por celda (cada 2 km), solo con ≥ 6 px por celda; si no, la leyenda pide más zoom. Se combina con la rejilla de valores.
- **Fronteras interiores** (idea 5): selector «Fronteras interiores»: ninguna / naciones / naciones y regiones de Inglaterra / todas (con condados y autoridades). Datos de Natural Earth 1:10m admin-1 (232 unidades del Reino Unido, dominio público), convertidos con `scripts/build-borders.mjs` (topojson: `mesh` con filtros por nación, región y unidad; simplificación del 55 %, 2 decimales) en `docs/borders.json` (69 kB, ≈ 15 kB comprimido). Trazo: condados fino y tenue, regiones discontinuas, naciones grueso; todos con halo claro; en la URL `fr=`. Más capas (p. ej. regiones de aviso del Met Office, parques nacionales) quedan para más adelante: requieren otras fuentes.
- **Exportar PNG / PDF** (idea 7, primera fase): botones **⬇ PNG** y **⬇ PDF** en la cabecera. Cada mapa se vuelve a dibujar a 1200 px de ancho y se compone una imagen (hasta 3 mapas en fila) con su cabecera (variable, salida, alcance, filtros), el mapa, la leyenda y las notas, más un pie con la atribución y la hora. El PDF es una página con esa imagen (JPEG) escrita a mano, sin librerías. Nombre: `ukv_<variable>_<fecha>_<salida>Z_+<alcance>h`. Pendiente de la idea 7: lote de fotogramas, PDF de varias páginas y niveles de presión.
- Probado en Chromium (ratón, Ctrl + rueda, arrastre, teclas, recarga con el zoom del enlace, pellizco y arrastre con un dedo por CDP táctil, descargas de PNG y PDF — el PDF se abre con `pdfinfo`/`pdftoppm`): sin errores.

## Grupo «Compuestos» y primer compuesto: Nubes, lluvia y nieve (1 dic)

- **Grupo nuevo «Compuestos»** en la lista de variables (`GROUPS`, `comp`), para ir añadiendo mapas que mezclan varios campos. Cada compuesto es una variable con `kind: "composite"` y `single: true` (solo la última salida: sin salida anterior ni diferencia; el modo de dos variables sí lo admite), con su propio dibujo en `app.js`.
- **«Nubes, lluvia y nieve»** (`comp_cloudrain`), diseño **G** acordado tras comparar opciones con dibujos de prueba (Python/matplotlib con datos reales):
  - **Fondo oscuro:** mar negro y tierra algo más clara (máscara tierra/mar). **Nubes** en grises (bajas claras, medias, altas oscuras; las bajas tapan a las medias y estas a las altas; realce de lo espeso).
  - **Lluvia** tipo radar en escala **logarítmica 0,1–16 mm/h** que termina en rojo oscuro (sin magenta, para no saturar con lluvias fuertes) y **nieve** en rosas hasta violeta (0,1–8 mm/h), más opacas cuanto más intensas, con **contorno oscuro (lluvia) y blanco (nieve)** para que no se confundan entre sí ni con las nubes. Solo se pintan valores ≥ 0,1 mm/h (`rainfall_rate`, `snowfall_rate`, agua equivalente).
  - **Isobaras** de la presión a nivel del mar cada 4 hPa (940–1060), blancas con borde oscuro y el valor en los bordes izquierdo e inferior de la vista (`drawEdgeLabels`); **costas y fronteras en amarillo** con halo oscuro.
  - **Leyenda** con las dos escalas y notas; **cuadro de valores** (nubes baja/media/alta, lluvia, nieve, presión, terreno); **estadísticas** propias (% de celdas con lluvia y nieve y su área, máximos con posición, nubosidad media). El filtro de valores no se aplica a los compuestos; los de superficie y altitud, sí.
  - Datos: 6 ficheros por fotograma (≈ 6 MB). También en «Favoritos» de fábrica (con las fronteras entre naciones).
- Pendiente de este compuesto: estilo **claro** (fondo claro con nubes en grises, ya dibujado como propuesta F), y el **mosaico** de varios instantes.
- **Estilo claro (1 dic):** nuevo compuesto **«Nubes, lluvia y nieve (fondo claro)»** (`comp_cloudrain_light`, `style: "light"`), en el mismo grupo y también en «Favoritos» de fábrica. Misma lluvia y nieve (escalas y contornos: oscuro = lluvia, blanco = nieve) y mismas isobaras, pero sobre **mar azul grisáceo y tierra crema**, con las nubes en **grises que oscurecen con el espesor** (altas más oscuras), isobaras y valores en azul pizarra con borde blanco, y costas y fronteras en azul pizarra con halo blanco. Se pueden ver los dos estilos lado a lado con el modo de dos variables. Como el mapa no cambia con el tema de la página, los estilos son variables distintas y no un interruptor.

## Mosaico del compuesto (1 dic)

- **Mosaico de 6 recuadros cada 3 h** para los compuestos (selector «Mosaico (6 recuadros cada 3 h)»: No / 1 / 2 / 3, en Vista; solo con un compuesto y sin el modo de dos variables). El **mosaico 1** empieza en el alcance del deslizador (por defecto +9 h: 12Z con la salida 03Z, 00Z con la 15Z) y sigue cada 3 h durante 6 recuadros (+9 … +24 h); el **2** empieza **3 h después de donde acaba el 1** (+27 … +42 h) y el **3**, igual (+45 … +60 h). El deslizador y ◀ ▶ mueven el inicio; solo se ofrecen alcances en que existen todos los recuadros.
- **Aspecto como en el ejemplo:** cuadrícula de 3 × 2 casi sin separación, cada recuadro con **solo una etiqueta mínima** («06Z Mar», en una caja negra arriba a la izquierda); título común arriba («Nubes, lluvia y nieve · Mosaico 1/3 · UKV 2 km · salida… · +9h → +24h») y **leyenda común** debajo (lluvia, nieve y notas). Al activarlo, la zona pasa a «Reino Unido e Irlanda (formato cuadrado)» (región nueva `uk-sq`) para que los recuadros sean casi cuadrados.
- **Cada recuadro con sus datos:** contextos independientes (`state.tiles`, como el segundo mapa del modo de dos variables). Cuadro de valores con la hora del recuadro y cruz sincronizada en los seis; el zoom, las fronteras interiores y los filtros de superficie y altitud se comparten; las estadísticas pasan a una tarjeta por recuadro (% de celdas con lluvia y nieve y máximos).
- **Coste:** 6 ficheros por recuadro (≈ 36 MB por mosaico), descargados 2 recuadros a la vez con un aviso de progreso («Descargando el mosaico: 3/6 recuadros…»); los ficheros quedan en la caché de la sesión (límite de 60 campos).
- **Exportar PNG / PDF** del mosaico: imagen única (≈ 2200 × 2300 px) con título, los 6 recuadros, las dos escalas y notas, y pie con la atribución. Nombre `ukv_<variable>_<fecha>_<salida>Z_mosaico<n>`. Va en el enlace (`ms=1–3`) y como etiqueta de «Activo».
- Arreglo asociado: la leyenda de los compuestos (dos barras) ahora tiene una fila por barra (`.lgrow`; antes se superponían) y la exportación entiende filas múltiples.

## Exportar los 3 mosaicos y versión en inglés (8 dic)

- **Exportar los 3 mosaicos juntos:** fila «Exportar los 3 mosaicos» (⬇ PNG / ⬇ PDF) bajo el selector de mosaico (solo con un compuesto). El **PDF** tiene una página por mosaico (3 páginas, cada una con su título, sus 6 recuadros, la leyenda y el pie); el **PNG** los apila en una sola imagen. Parte del alcance del deslizador (mosaico 1 = ese alcance, 2 = +18 h, 3 = +36 h) y exporta los que existan en esa salida, avisando de los que falten. Se descargan y dibujan **de uno en uno** (≈ 36 MB cada uno, ≈ 108 MB en total la primera vez; luego caché) con aviso de progreso, sin tocar lo que se ve en pantalla. Nombre `ukv_<variable>_<fecha>_<salida>Z_mosaicos.pdf|png`. `jpegsToPdf` escribe un PDF de varias páginas (el de una página lo reutiliza).
- **Inglés / español:** selector discreto **ES · EN** en la cabecera (pequeño, semitransparente). El idioma se guarda en `localStorage` (`ukv.lang`), se puede forzar con `?lang=en|es` y, si no hay nada guardado, sigue el idioma del navegador (español → ES, el resto → EN). Cambiar de idioma **recarga** la página; el estado de la vista va en el `#hash` y se conserva.
- **Cómo se traduce (`docs/i18n.js`):** el código sigue en español; en inglés el script —cargado antes que `app.js`— traduce el texto en los puntos de salida (`innerHTML`, `textContent`, `title`/`aria-label`, `fillText` de los lienzos, `prompt`, nodos de texto y HTML estático) con un **diccionario de frases** (de la más larga a la más corta, sin distinguir mayúsculas, conservando la inicial y sin tocar las etiquetas HTML) y convierte la coma decimal en punto (`0,1` → `0.1`) y los miles de km² (`12.345 km²` → `12,345 km²`). Así valen también los textos compuestos (chips, estadísticas, tooltips, leyendas, exportaciones PNG/PDF). Lo que no esté en el diccionario se queda en español, sin romper nada.
- **Lo que no pasa por el diccionario** (se genera ya en inglés desde `app.js` con `EN`): días y meses (`Tuesday 6 January`, `15Z Tue 6 Jan`), «A / B» de altas y bajas → **H / L**, `°O` → `°W`, frases con orden distinto (validez del acumulado, título de la insignia), «tierra/mar» y los nombres de fichero de exportación.
- **Para añadir textos nuevos:** añadir la frase española → inglesa a `DICT` (si es un texto con partes variables, las frases fijas por separado). Comprobación hecha: recorrer el visor en inglés (9 estados: diferencia, viento, dos variables, picos, rejilla, cota de nieve, mosaico, ráfagas, relieve) buscando español residual en el DOM y en los lienzos: ninguno.
- **Ajuste del PDF de mosaicos (8 dic):** cada recuadro lleva ahora la **fecha** además de la hora («06Z Tue 6 Jan» / «06Z Mar 6 ene»; también en pantalla), y la exportación del mosaico (PNG y PDF, uno o los tres) pasa a **formato apaisado**: la leyenda y las notas van en una columna a la derecha de la cuadrícula 3 × 2 en lugar de debajo, y las páginas del PDF salen en horizontal (842 × 595).

## Más compuestos: Nieve y cota de nieve, Viento y rachas (8 dic)

- **Meteogramas descartados (8 dic):** se hizo una prueba (Glasgow, +0…+48 h, 5 variables: ≈ 200 ficheros, 218 MB) y se descarta por coste frente al uso operativo; la «hora del máximo en el periodo» (idea 10) también, por necesitar todos los fotogramas. Quedan como backlog las ideas sin ese coste: más compuestos, generador de mapas (segunda fase) e ICON.
- **Compuestos con tipo (`comp`)**: `kind: "composite"` admite `comp: "cloudrain"` (por defecto), `"snowlevel"` o `"windgust"`; cada uno tiene su `compute`, imagen, leyenda, estadísticas, tooltip y resumen de mosaico. Un fichero de `files` puede ser `{hourly, block}` (como `fileByLead`). Todos tienen estilo oscuro y claro (4 entradas nuevas), mosaico y exportación PNG/PDF.
- **Nieve y cota de nieve** (`comp_snowlevel[_light]`): lluvia y nieve con las mismas escalas que «Nubes, lluvia y nieve» (3 ficheros por fotograma, ≈ 3 MB), sobre tierra gris (algo más clara en lo alto) y mar oscuro. **Isolíneas de la cota** (0 °C de bulbo húmedo, m s. n. m. = altura sobre el suelo + relieve) cada 200 m, etiquetadas cada 400 m, en azul y siempre visibles. **Tinte celeste** en tierra donde la altura sobre el suelo es ≤ 0 (el suelo ya está bajo 0 °C de bulbo húmedo: nieve posible a nivel del suelo). Estadísticas: nieve y lluvia (% y km², máximo con lugar), % de tierra bajo 0 °C de bulbo húmedo y cota media (mín–máx) del resto de la tierra. Tooltip: lluvia, nieve, cota y terreno.
- **Viento y rachas** (`comp_windgust[_light]`): **racha máxima** de la hora previa (3 h previas desde +57 h; sin alcance +0) en colores desde 15 mph (amarillo → naranja → rojo → púrpura, 15–80 mph), **flechas del viento medio** (hacia donde sopla, longitud ∝ velocidad, color según el fondo) e **isobaras** cada 4 hPa con sus valores en los bordes. 4 ficheros por fotograma (≈ 4 MB). Estadísticas: racha máxima y viento medio máximo (con lugar) y % de celdas con racha ≥ 30 / 50 / 70 mph. Tooltip: racha, viento medio y dirección, presión.
- En «Favoritos» de fábrica: las dos versiones oscuras (las claras, en la lista de variables). Textos traducidos en `i18n.js`. Comprobado en Chromium (2026-01-05 15Z, +24 h y mosaico +12 h): sin errores y sin español residual en inglés.
- **Filtro de valores en los compuestos nuevos (8 dic):** `filterable: true` en «Viento y rachas» (filtra por la **racha**, atajos > 30 / 40 / 50 / 60 mph) y «Nieve y cota de nieve» (filtra por la **cota**, atajos < 300 / 600 / 1000 m). El filtro **atenúa** (80 % hacia el color del fondo), no oculta, las celdas que no lo cumplen, para no perder el contexto; flechas, isolíneas y estadísticas no se filtran (las estadísticas ya traen sus propios umbrales). Cabecera y chip: «resaltado: racha > 50 mph». En el mosaico los 6 recuadros comparten el filtro. «Nubes, lluvia y nieve» sigue sin filtro de valores. El filtro de altitud y superficie sigue ocultando, como en el resto.

## Compuesto «Tormentas» (10 dic)

- Variables disponibles en el bucket (listado de un fichero de +12 h, 52 variables): además de las ya usadas hay CAPE (superficie y la más inestable bajo 500 hPa), rayos (`lightning_flash_accumulation-PT01H`, solo +1…+54 h), granizo (tasa y acumulado), base de nubes y nubosidad bajo 1000 ft, nieve en el suelo (`snow_depth_water_equivalent`), temperatura del suelo, cota 0 °C normal, radiación y flujos. Las variables por niveles (presión/altura) pesan 20–80 MB por fotograma: no viables.
- **Tormentas** (`comp_storms[_light]`, 4 ficheros ≈ 1,6 MB por fotograma): **CAPE más inestable** (J/kg, desde 100, colores amarillo → naranja → rojo → púrpura en escala de raíz cuadrada, más opaco cuanto mayor), **lluvia** desde 1 mm/h (escala radar), **granizo** ≥ 0,2 mm/h (celeste claro) y **rayos** como un símbolo de rayo en cada celda con ≥ 0,02 destellos/km² en la hora previa (solo hasta +54 h; en +0 y desde +57 h se indica «sin dato»). Estadísticas: CAPE máximo y % con ≥ 500 / 1000 J/kg, celdas con rayos, destellos máximos, granizo y lluvia ≥ 4 mm/h. Filtro de valores sobre el CAPE (atenúa; atajos > 250 / 500 / 1000 / 2000). Mosaico y exportación como el resto; en «Favoritos» la versión oscura.
- Carga de ficheros: una entrada de `files` puede ser `{hourly, block, from}` con `block: null` (no existe desde +57 h) y `from` (primer alcance con fichero).
- Probado con 2026-01-05 15Z a +18 h (situación invernal: CAPE ≤ 700 J/kg, 215 celdas con rayos, mar del Norte y oeste de Escocia); falta verlo con un caso de verano con CAPE alto.
- **Sección «Inestabilidad» en la lista de variables (10 dic):** grupo nuevo con cuatro variables normales (con comparación, diferencia, isolíneas, filtro, estadísticas y mosaico de un solo mapa como las demás): **CAPE (más inestable, bajo 500 hPa)** y **CAPE de superficie** (J/kg, 0–2000, desde 50; isolíneas cada 250), **Rayos** (destellos por km² en la hora previa, ×10⁶ del fichero; solo existen de +1 a +54 h: nuevo `maxLead` en `leadExists`) y **Granizo: tasa** (mm/h). Atajos de filtro: CAPE > 250 / 500 / 1000 / 2000; rayos > 0,1 / 0,5 / 1; granizo > 0,2 / 1 / 2 mm/h.

## Compuesto «Techo de nubes y niebla baja» (10 dic)

- Ficheros: `height_AGL_at_cloud_base_where_cloud_cover_2p5_oktas` (techo, m sobre el suelo; los valores enmascarados/NaN = sin nubes de 2,5 octas o más → «sin techo») y `visibility_at_screen_level` (m). Son campos ligeros (~1 MB).
- Colores del techo (pies, categorías de aviación): < 200 magenta, 200–500 rojo, 500–1000 naranja, 1000–2500 azul; sin color por encima. Velo de niebla (visibilidad): < 200 m opaco, 200–1000 m, 1–5 km tenue; tapa al techo (blanco en oscuro, violeta en claro).
- Filtro de valores (atenuar, no ocultar) sobre el techo en pies; atajos < 200 / 500 / 1000 / 2500 ft. Sin isolíneas ni flechas.
- Estadísticas: % de área con techo < 200/500/1000 ft y visibilidad < 200 m / 1 km / 5 km, visibilidad mínima con su posición; tooltip con techo (ft y m) y visibilidad; tarjetas del mosaico.
- Variantes oscuro/claro y favorito «Techo de nubes y niebla». No se usa `fog_fraction` ni `cloud_amount_below_1000ft`: la visibilidad ya resume la niebla y evita duplicar capas.

## Nieve en el suelo en «Nieve y cota de nieve» (10 dic)

- Fichero extra `snow_depth_water_equivalent` (m de agua equivalente, ligero; existe en todos los alcances, probado a +15 y +60 h). Se muestra en mm de agua equivalente (no es espesor de nieve: ~10× en nieve fresca).
- Dibujo: sobre la tierra (no el mar), desde 1 mm, tinte blanco azulado (oscuro) o azul (claro) cuya intensidad crece en escala logarítmica hasta 100 mm; va bajo la lluvia/nieve que cae, junto al tinte de suelo bajo 0 °C de bulbo húmedo.
- Estadísticas (% de área ≥ 1 mm, máximo con su posición), tooltip y nota de leyenda. El filtro sigue actuando sobre la cota.

## Compuesto «Helada por radiación» (10 dic)

- Ficheros: `temperature_at_screen_level`, `cloud_amount_of_total_cloud` y `wind_speed_at_10m` (ligeros).
- Color = temperatura a 1,5 m solo por debajo de 4 °C (4 → −12 °C, de azul pálido a violeta/magenta). Opacidad = favorabilidad radiativa: producto de «cielo despejado» (1 con ≤ 25 % de nubes, 0 con ≥ 65 %) y «calma» (1 con ≤ 5,5 mph, 0 con ≥ 13 mph). Así se distingue la helada con cielo despejado y calma (opaca) de la que viene con nubes o viento (tenue).
- «Helada radiativa» (estadística y tooltip) = T < 0 °C con favorabilidad ≥ 50 %. Es una heurística sobre campos del modelo, no una variable del Met Office; la helada en el suelo puede darse con 2–3 °C a 1,5 m (por eso se pinta hasta 4 °C y hay estadística < 2 °C).
- Filtro de valores (atenuar) sobre la temperatura; atajos T < 2, < 0, < −5 °C. Variantes oscuro/claro y favorito «Helada por radiación». Sin isolíneas ni flechas.

## Exportar los 3 mosaicos sin leyenda en «Nubes, lluvia y nieve» (10 dic)

- En el PDF/PNG de los 3 mosaicos del compuesto «Nubes, lluvia y nieve» ya no se dibuja la columna de leyenda (los demás compuestos la conservan). Las páginas siguen siendo apaisadas, con la cuadrícula 3×2 centrada.

## Generador de mapas, fase 2 (11 dic)

- Panel plegable «Generador de mapas» (bajo el selector de mosaico; visible con los mismos compuestos que el mosaico): **Desde +h**, **Hasta +h** (vacíos = alcance actual y +24 h), **Cada** 1/3/6/12 h y **Mapas por página** 2×2, 3×2, 3×3 o 4×3. Muestra «N fotogramas · M páginas · ≈ X MB a descargar»; tope de 60 fotogramas por exportación. Botones ⬇ PNG (todas las páginas apiladas) y ⬇ PDF (una página por cuadrícula).
- Usa la zona, fronteras, isolíneas, filtro de valores y modo claro/oscuro que haya puestos en el visor. Cada recuadro lleva su hora y fecha. Cabecera con título, «Mapas i/n» y rango de alcances; sin leyenda ni estadísticas (decisión del usuario). Los alcances que no existen para la variable (p. ej. rayos > +54 h) se omiten.
- Implementación: se reutiliza el motor del mosaico (`tileCtxs`, `mosaicTileCanvases`, `composeMosaicExport` con `cols/rows` configurables, `savePages` para PNG/PDF). Las páginas se descargan y componen de una en una (2 descargas en paralelo) para limitar la memoria.

## Visor sinóptico con el modelo global (11 dic)

- **Exploración:** el bucket del Met Office tiene también `global-deterministic-10km` (10 km, rejilla lat-lon regular 1920×2560, 4 salidas al día, hasta +168 h: cada hora hasta +72 h, cada 3 h hasta +144 h y cada 6 h hasta +168 h). Los campos de superficie pesan 4–12 MB; los de niveles de presión (33 niveles) 270–430 MB, pero van troceados (128×128 por nivel).
- **Lectura por rangos:** S3 admite `Range` y CORS, así que `docs/gworker.js` abre el fichero remoto en un **worker** (h5wasm sobre un fichero cuyo contenido se pide por bloques de 256 KB con XHR síncrono) y lee solo el recorte. Un campo del recorte baja **≈ 2,4–2,9 MB en ~10 peticiones** (Z500 ≈ 2,9 MB, T850 ≈ 2,9 MB, presión a nivel del mar ≈ 2,4 MB). Comprobado que los valores coinciden con los leídos con Python.
- **Recorte:** 30–80° N, 53° O–47° E (100° × 50°, centrado en 55° N, 3° O). Costa: `docs/coast-world.json` (Natural Earth 1:50m vía `world-atlas`, `scripts/build-coast-world.mjs`; 144 KB). No hay rejilla de latitud/longitud.
- **Página aparte** `docs/sinoptico.html` + `sinoptico.js` (enlace «Sinóptico (global)» en la cabecera del visor): el visor UKV está construido sobre la malla LAEA del UKV (zonas, máscaras de tierra, relieve…), así que se hizo un visor propio y pequeño en lugar de forzar la rejilla global. Dos vistas: **Superficie** (presión a nivel del mar: relleno suave, isobaras cada 4 hPa con las de 20 hPa gruesas y etiquetadas, A/B con su presión) y **500 y 850 hPa** (T850 en color −30…20 °C, línea violeta de 0 °C, Z500 en isolíneas cada 6 dam, gruesas cada 30). Selector de salida (fecha + 00/06/12/18Z; al abrir se sondea la más reciente), deslizador de alcance (todos / cada 3 h / cada 6 h), tooltip con valores y exportación PNG. Estado en el `#hash`, ES/EN.
- Límites conocidos: una petición síncrona por bloque (≈ 1–2 s por fotograma con buena conexión); la caché guarda los últimos 18 campos; los nombres de las variables de los ficheros (`air_pressure_at_sea_level`, `geopotential_height`, `air_temperature`) están fijados en el código.

## Ciudades en el mosaico (11 dic)

- En los **mosaicos exportados** (PNG/PDF de uno o de los 3 mosaicos y el generador de mapas) ya no se dibujan los puntos de las ciudades (`noCities` en los recuadros de exportación); en el **mosaico en pantalla** los puntos son un 45 % más pequeños (radios ×0,55). Los mapas individuales y su exportación no cambian.

## Estadísticas y filtro en el visor sinóptico (11 dic)

- **Estadísticas** (tarjetas bajo los controles, sobre las celdas de la **zona elegida**: todo el recorte, Reino Unido e Irlanda o Europa occidental; la zona se dibuja con un recuadro rosa discontinuo; los % de área ponderan cada celda por su superficie real, ≈ cos(lat)). *Superficie*: presión mínima y máxima con su posición, % de área bajo 1000 hPa, bajo 990 hPa y sobre 1030 hPa, y nº de bajas/altas. *500 y 850 hPa*: T850 y Z500 mínimas y máximas (con posición), % de área con T850 < 0 y < −10 °C y con Z500 < 540 y > 564 dam.
- **Filtro de valores** (atenúa, no oculta: 80 % hacia el blanco, como en el visor UKV): sobre la presión en *Superficie* y sobre T850 o Z500 en *500 y 850 hPa*; operadores menor que / mayor que / entre y atajos (p. ej. < 1000 hPa; T850 < 0, −5, −10 °C; Z500 < 540 dam). Atenúa el relleno (las isolíneas, la costa y las A/B no se filtran). La cabecera del mapa y del PNG añade «resaltado: …» y se añade la tarjeta «celdas que cumplen el filtro». Filtro y zona van en el `#hash`.

## Botón «Ir a la última salida» y contador
Junto a «Última salida» hay un botón que fija la fecha y el ciclo más recientes ya disponibles (misma regla que `defaultCycle`, ciclo + 4,5 h) y un contador «disponible desde hace X h Y min» que se refresca cada 30 s. Si la salida mostrada no es la última, el contador lo indica y el botón queda activo.

## Leyenda opcional en el generador de mapas
Casilla «Incluir leyenda» (desactivada por defecto) en el generador: si se marca, cada página lleva la leyenda de la variable bajo la rejilla (`legendBottom` en `composeMosaicExport`), así la orientación de la página la sigue decidiendo solo la rejilla elegida.

## Fronteras interiores: «Naciones y condados»
Nueva opción (`fr=county`) entre «Naciones y regiones» y «Todas»: dibuja las naciones y los condados en magenta (`230,0,126`), que resalta sobre las isolíneas negras del terreno (se probó frente a cian, naranja y violeta). Criterio B: condados y autoridades unitarias de Inglaterra, con los distritos metropolitanos agrupados en su condado (Greater Manchester, Tyne and Wear…) y los barrios de Londres en Greater London; *principal areas* de Gales; *council areas* de Escocia; los 6 condados de Irlanda del Norte (agrupando sus distritos; los que cruzan dos condados, como Belfast o Newry and Mourne, se asignan a uno). `scripts/build-borders.mjs` genera la capa `condadosTrad` en `borders.json` (69 → 118 KB); las demás capas no cambian.
