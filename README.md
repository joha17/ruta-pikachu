# Ruta Pikachu

PWA instalable para llevar mi colección de cartas Pokémon: hojas de 9 bolsillos, Caja, lista de
compras, binder, precios de TCGplayer (vía TCGdex) y escáner. Todo vive en el aparato (IndexedDB).
Sincronizar es opcional, con una cuenta (Firebase). Google Drive está en retirada.

## Uso

```bash
npm install
npm run dev        # desarrollo
npm test           # tests de la lógica (Vitest)
npm run build      # build de producción en dist/
npm run preview    # servir el build (prueba de PWA y sin conexión)
```

## Datos

- `src/data/hojas/*.json`: las hojas fijas. Cada archivo es una hoja (`id`, `name`, `theme`,
  `order`, `cards`). Para añadir una hoja nueva basta con crear otro JSON con un `id` que no se
  repita; no hay que tocar código. Cada carta lleva su `tcg` (id de TCGdex) y, si quieres,
  `alts` (variantes para ese bolsillo) o `same` (misma carta física que otra clave).
- `src/data/listas.json`: metas, «para cambiar» y «para proteger».
- Claves de carta: `p:5`, `r:moltres`, `u:s1.c1` (hoja propia), `b:b1` (Caja). Son las mismas
  del Artifact, así que precios, fotos y favoritos siguen igual.

- «Seleccionar varias» (en el «⋯» de una hoja o en la Caja): mueve o quita varias cartas de una vez, con
  «Deshacer» (`src/model/bulk.ts`, `src/ui/Seleccion.tsx`).

## Respaldo

- Pestaña **Respaldo**: «Descargar respaldo» (o «Compartir…» a Drive o correo en el celular) arma
  `ruta-pikachu-respaldo-AAAA-MM-DD.json` con la colección, los precios, el historial y tus fotos en base64
  (`src/model/backup.ts`, `src/backup.ts`). No lleva la clave de Claude ni la caché de TCGdex.
- «Restaurar un respaldo» revisa el archivo, muestra qué trae y, si confirmas, reemplaza todo lo del aparato.
- Si hay colección y el último respaldo tiene más de 7 días (o nunca hubo), sale un aviso arriba.
- Los respaldos llevan fotos personales: `.gitignore` ignora `ruta-pikachu-respaldo-*.json`.

## Cuentas (Firebase)

Se entra con correo y clave o con Google (Ajustes → «Sincronizar tus aparatos»). Cada aparato usa una cuenta **o** (quien ya
lo tenía) Drive, nunca los dos.

- Un aparato en blanco abre en la pantalla de entrada (`src/screens/Bienvenida.tsx`), con «Usar sin cuenta» como segunda opción. No sale
  si ya hay cartas, cuenta o Drive, ni al abrir un enlace compartido.
- `src/sync/firebase.ts` habla con Firebase por REST (sin SDK). `src/sync/engine.ts` y `merge.ts` son los mismos de Drive.
- Firestore: `users/{uid}/files/{coleccion.json | precios.json | copia-AAAA-MM-DD.json}`, comprimidos con gzip (tope 1 MB cada
  uno). Cada escritura exige que nadie haya guardado desde la lectura; si no, se combina otra vez.
- Las fotos propias van en `users/{uid}/photos/{huella}`, reducidas a 1200 px (unos 200 KB): el plan gratis da 1 GB entre todos.
  La lista completa se pide una vez al día por aparato, porque cada foto listada cuenta como una lectura.
- El **binder público** va en `binders/{uid}`: cualquiera con el enlace (`#/seguir?d=cuenta-<uid>`) lo lee, nadie los puede listar y
  solo su dueño lo cambia. Los publicados desde Drive siguen funcionando igual.
- **Salir** (o desconectar Drive) deja el aparato en blanco: primero sube lo último, avisa de lo que solo está ahí (cambios sin
  subir, fotos propias, claves) y ofrece un respaldo. Se apaga la sincronización antes de vaciar, así nunca se suben borrados.
- **Pasar de Drive a una cuenta**: un aparato con Drive ve el aviso y «Pasar a una cuenta» (`connectAccount`), que lleva cartas y
  fotos con la hora de cada cambio. Con la cuenta ya abierta, «Traer de Google Drive» (`importDrive`) junta lo que quedó allá.
- Al volver a publicar el binder desde la cuenta, el archivo público de Drive queda con `{ "mv": "cuenta-<uid>" }`: los enlaces
  viejos siguen abriendo.
- `firestore.rules` es lo que protege los datos: hay que publicarlas en Firebase → Firestore Database → Reglas. Si cambian aquí,
  se publican otra vez a mano.
- `npm run test:firebase` corre las pruebas de cuentas contra el emulador oficial, con esas reglas (necesita Java 21+).
- La configuración pública va en `src/sync/config.ts` (`FIREBASE_IN_CODE`). Vacía = las cuentas no se muestran.

## Sincronizar con Google Drive (en retirada)

Ya no se ofrece para empezar; sigue funcionando para quien lo tenía conectado, hasta que pase a una cuenta. El ID de cliente
también sirve para «Entrar con Google», así que no se borra.

Lo que se agrega en un aparato aparece en los demás (pestaña **Respaldo** → «Sincronizar con Google Drive»).

- Inicio de sesión con Google en el navegador (Google Identity Services), sin servidor. Permiso
  `drive.appdata`: la app solo ve su carpeta oculta en tu Drive, nunca tus archivos.
- En Drive: `coleccion.json` (colección y precios a mano) y una `foto-<huella>` por foto.
- **Combinar, no pisar** (`src/sync/merge.ts`): la colección se parte en elementos (cada carta
  marcada, deseo, precio a mano, variante, orden de hoja, hoja propia, carta de hoja propia, carta de
  la Caja y foto). Cada uno lleva la hora de su último cambio y gana el más reciente. Los borrados
  quedan como marcas, así un aparato desactualizado no resucita lo borrado. Las horas se ponen
  comparando con la última copia después de cada guardado, así que funciona sin conexión.
- Los ids nuevos llevan una marca del aparato (`b12k3f`) para que dos aparatos sin conexión no
  creen la misma carta n.º 12.
- Se sincroniza sola: al abrir, unos segundos después de cada cambio, al volver a la app, al salir
  de ella si quedó algo por subir, al recuperar la conexión y cada 3 minutos mientras está abierta
  (`src/sync/engine.ts`). Si Drive falla se reintenta sola (30 s, 1, 2, 4 y luego cada 5 min).
- Google da un permiso de una hora. Cuando vence (o le faltan 5 min), el siguiente toque en
  cualquier parte de la app lo renueva sin preguntar (`prompt: 'none'`; Google no deja renovarlo
  sin un toque en una app sin servidor). Si Google necesita preguntar algo, el indicador de arriba
  dice «☁ Reconectar». Los cambios se guardan mientras tanto y suben al renovarse.
- Viajan también los últimos precios automáticos (`precios.json`): por carta gana el del día más reciente, así los totales dan igual en todos los aparatos.
- No viajan: la clave de Claude, el tema ni el historial completo de precios.

### Crear el ID de cliente (una sola vez)

1. Entrar a <https://console.cloud.google.com> con tu cuenta de Google.
2. Selector de proyecto → **Proyecto nuevo** → nombre `Ruta Pikachu` → **Crear**, y elegirlo.
3. Buscar **Google Drive API** → **Habilitar**.
4. **Google Auth Platform** (o «Pantalla de consentimiento de OAuth») → **Comenzar**: nombre
   `Ruta Pikachu`, tu correo, público **Externo** → **Crear**.
5. **Público** → «Usuarios de prueba» → **Add users** → tu Gmail.
6. **Acceso a los datos** → **Agregar o quitar permisos** → marcar `.../auth/drive.appdata` → **Guardar**.
7. **Clientes** → **Crear cliente** → **Aplicación web**. En **Orígenes autorizados de JavaScript**:
   `https://joha17.github.io` (sin ruta ni barra final). Para probar en la PC agrega también
   `http://localhost:5173`. Sin URI de redireccionamiento.
8. Copiar el **ID de cliente** (`….apps.googleusercontent.com`) a `src/sync/config.ts`
   (`CLIENT_ID_IN_CODE`). Es público, puede ir en el repo. El **secreto del cliente** no se usa y
   nunca va al repo.

La primera vez, Google avisa que «no verificó esta app»: es tu propia app; «Continuar».

### Abrirla a cualquier persona (sin usuarios de prueba)

`drive.appdata` es un permiso **no sensible**, así que Google deja publicar la app sin revisión de seguridad.

1. **Google Auth Platform** → **Desarrollo de la marca**: página principal
   `https://joha17.github.io/ruta-pikachu/` y política de privacidad
   `https://joha17.github.io/ruta-pikachu/privacidad.html` (`public/privacidad.html`) → **Guardar**.
2. **Público** → **Publicar app** → **Confirmar**. El estado pasa a «En producción».

Desde ahí cualquier cuenta de Google puede conectar Drive. Si Google pide verificar la marca (logo o
nombre visibles en la pantalla de permiso), es opcional: sin eso la app funciona igual.

## Seguir el binder de otra persona

En **Mi perfil** (avatar arriba): «Mi binder público» y «Siguiendo». Sin servidor:

- **Publicar** con una cuenta: ver «Cuentas». Con Drive (quien aún lo usa): la app pide el permiso extra `drive.file` (solo
  ve los archivos que ella creó) y guarda `ruta-pikachu-binder-publico.json` en «Mi unidad» con
  permiso «cualquiera con el enlace puede ver». Lleva lo mismo que el enlace «Compartir» del binder
  (cartas, cuáles tengo, imágenes de TCGdex, nombre y avatar), más la fecha. Se pone al día en
  cada sincronización si cambió. «Dejar de publicar» borra el archivo. El id va en la colección
  (átomo `pub:yo`); un aparato sin el permiso no lo pone al día, lo hace otro que sí lo tenga.
- **Seguir**: el enlace es `…/#/seguir?d=<id del archivo>`. Quien lo abre ve el binder y toca
  «Seguir»; la lista se sincroniza entre sus aparatos (átomos `follow:<id>`). Se lee con
  `GET https://www.googleapis.com/drive/v3/files/<id>?alt=media&key=<clave de API>`, sin iniciar sesión.

### Clave de API para leer binders publicados (una sola vez)

Google no deja descargar un archivo público de Drive desde el navegador sin una clave (las descargas
directas no tienen CORS). La clave es pública por diseño, como el ID de cliente, y se limita así:

1. <https://console.cloud.google.com> → proyecto de la app → **APIs y servicios** → **Credenciales**
   → **Crear credenciales** → **Clave de API**.
2. Editarla: **Restricciones de aplicaciones** → **Sitios web** → agregar `https://joha17.github.io/*`
   (y `http://localhost:5173/*` para probar). La app manda solo el origen como referente, por eso
   va el dominio y no la ruta `/ruta-pikachu/`.
3. **Restricciones de API** → **Restringir clave** → solo **Google Drive API** → **Guardar**.
4. Pegarla en `src/sync/config.ts` (`DRIVE_API_KEY_IN_CODE`) o en `VITE_GOOGLE_API_KEY` al compilar.

Y para publicar: **Google Auth Platform** → **Acceso a los datos** → **Agregar o quitar permisos** →
marcar `.../auth/drive.file` → **Actualizar** → **Guardar**. Es no sensible: no pide revisión.

## Publicar en GitHub Pages

El workflow `.github/workflows/pages.yml` prueba, construye y publica en cada push a `main`.
La ruta base se saca del nombre del repo (`/NOMBRE/`, o `/` si el repo es `USUARIO.github.io`).

1. Crear el repo en GitHub (por ejemplo `ruta-pikachu`) con esta carpeta como raíz.
2. En el repo: Settings → Pages → Source: **GitHub Actions**.
3. `git push` a `main`. La app queda en `https://USUARIO.github.io/ruta-pikachu/`.
4. En el celular: abrirla en Chrome → menú → «Instalar app». Luego conectar Google Drive o restaurar
   un respaldo (cada dirección tiene sus propios datos).

Para probar la subruta en local: `BASE=/ruta-pikachu/ npm run build && BASE=/ruta-pikachu/ npm run preview`.

### Historial de precios (tcgcsv.com)

El mismo workflow corre también cada día a las 21:30 UTC. Antes de construir, `scripts/historial.mjs`
baja los archivos diarios de precios de TCGplayer de [tcgcsv.com](https://tcgcsv.com/faq) (gratis,
desde febrero de 2024; solo Pokémon y Pokémon Japón) y deja los últimos 6 meses en
`historial/<productId % 1000>.json`. tcgcsv no deja que la app los pida desde el navegador, por eso
se hace aquí. Los días ya bajados quedan en la caché de Actions. Baja del día más nuevo al más viejo,
como mucho 50 días por corrida y con pausas; si tcgcsv responde 429 (demasiadas descargas), espera y,
si sigue, deja el resto para la próxima corrida. Para completar los 6 meses más rápido se puede correr
a mano en «Actions» → «Publicar en GitHub Pages» → «Run workflow».

La app busca el ID de producto de TCGplayer que da TCGdex y completa con esos precios los días que no
tiene guardados (nunca cambia un precio guardado ni el de hoy). Si el paso falla, la app se publica
igual. GitHub pausa los workflows programados de un repo sin actividad en 60 días: se reactivan en
«Actions».

### Alertas con la app cerrada (Telegram)

Las alertas de precio se revisan en la app al abrirla. Para que avisen también con la app cerrada,
la publicación diaria corre `scripts/alertas.mjs` justo después del historial: revisa las alertas con
los precios de tcgcsv del día (las mismas reglas de la app, `src/model/alertRules.ts`) y avisa por
Telegram. Las alertas no van al repo, que es público: la app las copia a un gist secreto de la cuenta
(`ruta-pikachu-alertas.json`) y lo avisado vuelve en `ruta-pikachu-enviadas.json`, que la app pasa a
Alertas. Los registros de Actions solo muestran cuentas.

Para activarlo (una sola vez):

1. En Telegram, `/newbot` con @BotFather; guardar el token y escribirle un mensaje al bot.
2. Crear un token de GitHub *fine-grained* con **Account permissions → Gists: Read and write**.
3. En Settings → Secrets and variables → Actions, crear `GIST_TOKEN` (ese token) y `TELEGRAM_TOKEN`
   (el del bot). `TELEGRAM_CHAT_ID` es opcional: sin él se usa el primer chat que le escribió al bot.
4. En la app, Alertas → «Avisos con la app cerrada», pegar el mismo token de GitHub.
5. Opcional: crear también `ANTHROPIC_API_KEY` (tu clave de Claude, la misma del escáner) para que cada
   alerta llegue con una línea de Claude (Haiku) que explica el movimiento del precio
   (`scripts/explicar.mjs`). El gasto del mes queda en el gist y la app lo suma a su tope mensual; de noche
   se corta en $1 al mes o en lo que le quede al tope de la app.

## Escáner

- Pestaña «Escanear»: cámara en vivo con marco de carta, o fotos de la galería. Modo ráfaga para varias seguidas.
- El texto se lee en el aparato con Tesseract.js (`src/scan/ocr.ts`): franja de abajo (número) y de arriba (nombre).
  El lector (worker, motor WebAssembly y datos de inglés, ≈ 7 MB) se copia de `node_modules` al build en `ocr/`
  (plugin en `vite.config.ts`), no se precarga al instalar y se guarda en la caché `lector-ocr` la primera vez.
- Recorte sin OpenCV (`src/scan/crop.ts`): marco guía en la cámara; en fotos, detección por bordes y ajuste a 63×88.
- Número → TCGdex (`cards?localId=…`) y filtro por el total impreso con la lista de sets (`src/scan/match.ts`,
  `src/scan/identify.ts`). Si no se lee el número, se busca por nombre en tus hojas y en TCGdex.
- Tu foto recortada solo se guarda si marcas la casilla, y solo en el aparato.

## Ayuda de Claude (opcional, de pago)

- Apagada por defecto. Se activa en «Escanear» → «🤖 Ayuda de Claude» con tu propia clave de la API de Anthropic.
- La clave vive solo en el aparato (IndexedDB, clave `claude` aparte de los ajustes): no va al repo, ni a la URL,
  ni a los respaldos.
- La llamada sale del navegador con el SDK oficial `@anthropic-ai/sdk` (`dangerouslyAllowBrowser`, que manda
  `anthropic-dangerous-direct-browser-access: true`). El SDK (≈ 80 KB gzip) se baja solo al usarlo y no se precarga.
- Modelo `claude-haiku-5-5` (esfuerzo bajo) o `claude-sonnet-5-5` (esfuerzo medio, con respaldo del lado del
  servidor `fallbacks: "default"` por si se niega). Respuesta con salida estructurada (`output_config.format`)
  `{ok, n, num, set, rar, lang, graded, tcg, match, conf, why}` (`src/scan/claude-core.ts`).
- Cada botón muestra el costo estimado y, después, lo que costó según los tokens que informa Anthropic.
  La app suma el gasto del aparato; el cobro real se ve en console.anthropic.com.
- La respuesta se cruza con tu catálogo (`match`), con el ID de TCGdex (`tcg`) o buscando nombre y número.
  Si TCGdex no la tiene (muchas japonesas), se guarda en la caja con los datos de Claude (idioma y gradeo incluidos).

## Reglas

- Las imágenes oficiales se enlazan desde `assets.tcgdex.net`; nunca se copian al repo, al build
  ni a la caché del service worker.
- Mis fotos solo viven en el aparato y en mis respaldos.
- Nada personal ni claves de API en la URL. La foto solo se envía a Anthropic cuando tocas «Preguntar a Claude».

## App Android (Capacitor)

La misma app dentro de una app Android (`android/`, paquete `io.github.joha17.rutapikachu`). La web no cambia:
lo propio de Android está en `src/native.ts` y en tres archivos Java.

- **Google** («Entrar con Google» y «Traer de Google Drive»): `GoogleAuthPlugin.java` pide el permiso con Google Play Services (el inicio de sesión
  web no funciona en un WebView) y lo renueva sin tocar nada mientras la app está abierta.
- **Compartir y descargar**: abren el menú «Compartir» de Android (`CacheFilePlugin.java` guarda el archivo temporal).
- El historial de precios se baja de la web publicada. Los enlaces compartidos también llevan a la web.
- Todavía no: notificaciones de Android ni lector de texto nativo. Los binders que siguen en Google Drive solo se
  abren en la web; los publicados con una cuenta sí se abren en la app.

Compilar (JDK 21 y SDK de Android 36, con `ANDROID_HOME`):

```bash
export RUTA_KEYSTORE=/ruta/a/ruta-pikachu.keystore RUTA_KEYSTORE_PASS=…
npm run build:android && (cd android && ./gradlew assembleRelease)
```

El APK queda en `android/app/build/outputs/apk/release/`. La firma nunca va al repo y tiene que ser siempre la
misma: con otra, Android no actualiza la app y Google no la reconoce.

Una sola vez, en el **mismo** proyecto de Google Cloud de la web: Google Auth Platform → **Clientes** → **Crear
cliente** → **Android**, con el nombre del paquete y la huella SHA-1 de la firma
(`keytool -list -v -keystore ruta-pikachu.keystore`).
