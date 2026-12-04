# Aurora Móvil

Reproductor IPTV personal para **iPhone**, como web app instalable (PWA). Es la versión móvil de Aurora TV, para Samsung Tizen. Es una página estática: no tiene servidor propio ni guarda datos en internet. Las credenciales se quedan solo en el teléfono.

Dirección: **http://tv.pistomio.com** (en `http`, ver más abajo por qué).

## Funciones

- **Cuentas:**
  - Xtream Codes y listas M3U/M3U8.
  - Varios perfiles y modo demostración.
- **En vivo:** categorías, lista rápida de miles de canales, favoritos y recientes. Cambio de canal, lista de canales y guía en el reproductor.
- **Películas y Series:** portada destacada, filas deslizables por categoría y "Ver todo" en cuadrícula. Ficha con sinopsis, temporadas y episodios, "Continuar viendo" y siguiente episodio automático.
- **Reproductor táctil:**
  - Tocar para mostrar los controles; doble toque a los lados para ±10 s.
  - Barra para adelantar o retroceder.
  - Audio, subtítulos internos y externos (`.srt`/`.vtt`) e imagen en imagen.
- **Buscar** en todo o por sección. Se puede dictar con el micrófono del teclado.
- **Ajustes:** idiomas, tamaño de subtítulos, control parental con PIN y cambio de perfil.

## Formatos en iPhone

| Formato | ¿Se reproduce? |
|---|---|
| TV en vivo (HLS) | ✅ Reproductor nativo de Safari |
| MP4 | ✅ Con adelantar y retroceder |
| MKV / AVI | ⚠️ Safari no abre estos formatos. La app intenta reproducirlo igual, porque a veces el archivo es en realidad MP4. Si no puede, ofrece la **versión MP4** de la misma película (si existe en la lista) o abrirlo en **VLC** o **Infuse**, apps gratis del App Store. |

El modo compatible (convertir MKV en el teléfono) existe en el código. Solo funciona si el servidor del proveedor permite CORS para los videos, y el proveedor actual no lo permite.

## Por qué `http` y no `https`

El proveedor solo funciona con `http://`. Si la app se abre por `https://`, Safari bloquea el contenido `http` del proveedor ("contenido mixto"). Por eso:
- La app se publica en `http://tv.pistomio.com`.
- `index.html` redirige a `http` si alguien la abre por `https`.

## Publicar en tv.pistomio.com (GitHub Pages + Cloudflare)

1. **Repositorio:** crea en GitHub un repositorio (por ejemplo `Zehuxx/aurora-movil`) y sube este proyecto. El archivo `CNAME` ya contiene `tv.pistomio.com`.
2. **GitHub Pages:** en el repositorio ve a **Settings → Pages**.
   - **Source:** *Deploy from a branch*. Rama `main`, carpeta `/ (root)`.
   - **Custom domain:** `tv.pistomio.com`.
   - **Enforce HTTPS:** déjalo **desmarcado**.
3. **Cloudflare (DNS de pistomio.com):** crea el registro:
   - **Type:** `CNAME`
   - **Name:** `tv`
   - **Target:** `zehuxx.github.io`
   - **Proxy status:** **Proxied** (nube naranja)
4. **Cloudflare → Rules → Redirect Rule.** Safari en iOS fuerza `https` cuando el sitio tiene certificado, así que hay que mandarlo de vuelta a `http`:
   - **Expresión:** `(http.host eq "tv.pistomio.com" and ssl)`
   - **Type:** Dynamic
   - **URL:** `concat("http://tv.pistomio.com", http.request.uri.path)`
   - **Código:** 302, marcando *Preserve query string*
   - Opcional: una *Configuration Rule* para `tv.pistomio.com` con *SSL: Off* y *Automatic HTTPS Rewrites: Off*.
5. Espera unos minutos y abre **http://tv.pistomio.com** en Safari.
5. **Instalar en el iPhone:** en Safari, toca **Compartir → Agregar a pantalla de inicio**. Se abre a pantalla completa, como una app.

## Probar en la PC

Requiere [Node.js](https://nodejs.org).

1. Copia `.env.example` como `.env` y complétalo. El `.env` nunca se sube.
2. Ejecuta:
   ```powershell
   node herramientas/servidor-local.js
   ```
3. Abre `http://127.0.0.1:8765`. En Chrome, usa las herramientas de desarrollador en modo iPhone.

La app entra sola con el perfil del `.env`. El servidor local también tiene `/diagnostico-cors?url=…`, que revisa si un video del proveedor permite CORS. Solo devuelve las cabeceras, nunca la URL.

## Estructura

| Ruta | Contenido |
|---|---|
| `index.html`, `css/app.css`, `manifest.webmanifest`, `img/` | Interfaz, PWA e íconos |
| `js/views.js`, `js/ui.js`, `js/app.js` | Pantallas, navegación y arranque |
| `js/player.js`, `js/player-view.js` | Reproductor y su pantalla |
| `js/providers.js`, `js/storage.js`, `js/util.js`, `js/subtitles.js` | Compartidos con Aurora TV: proveedores, datos, subtítulos |
| `js/mkv.js`, `js/mp4mux.js`, `js/mseplayer.js` | Modo compatible MKV (ManagedMediaSource) |
| `herramientas/servidor-local.js` | Servidor para pruebas en la PC |

## Licencia

MIT © 2026 Zehuxx. Solo es un reproductor: no incluye ni distribuye contenido.
