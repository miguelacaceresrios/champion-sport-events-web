# Arquitectura

## En una frase

Un servidor Node.js sin frameworks (módulo `http` nativo) que sirve las
páginas estáticas de `public/` y una API JSON en `/api/*`, con SQLite como base
de datos (`better-sqlite3`) y Mercado Pago (Checkout Pro) para cobrar.

El diagrama de las piezas está en [mapa.md](mapa.md#las-piezas) y el
recorrido de una petición, paso a paso, en
[flujos.md](flujos.md#1-cómo-viaja-una-petición).

## Dependencias

| Paquete | Para qué |
| --- | --- |
| `better-sqlite3` | Base de datos. API síncrona: cada consulta bloquea el proceso un instante, cosa que con SQLite local es más rápida que una llamada asíncrona. |
| `qrcode-generator` | El QR de las fotos de cada evento, en SVG, sin servicios externos. |
| `puppeteer-core` (dev) | Suite de pruebas de interfaz con el Edge instalado. |

Node ≥ 20.6 (usa `--env-file`). No hay paso de compilación: lo que está en
`public/` es lo que se sirve. Mercado Pago y el correo (Brevo) se llaman con
`fetch`, sin sus librerías.

## Carpetas

```
server/
  index.js          Arranque: cabeceras de seguridad, CSRF, router y estáticos.
  router.js         Router mínimo con parámetros (/api/events/:id).
  static.js         Sirve public/ (sin salirse de la carpeta), las zonas privadas y el 404.
  paginas.js        Pone las partes compartidas en cada página al servirla.
  seo.js            Vista previa al compartir (og: de cada evento y novedad),
                    robots.txt y sitemap.xml.
  config.js         Único lugar donde se lee process.env.
  db.js             Conexión, tablas y migraciones (ensureColumn).
  middleware/       requireAuth, requireEmpresa, requireRoot.
  routes/           Un archivo por área: auth, events, payments, admin, posts, categories.
  utils/            Sesiones, cookies, hash de contraseñas, validación, CSV,
                    rate limit, categorías, equipos, Mercado Pago, correos,
                    fotos subidas, enlaces de Novedades y el registro de
                    errores (errorLog.js → data/logs/errores.log).
  scripts/          seed, contenido real (contenido-real.js), create-root, backup, stamp-assets y la suite de seguridad.
public/
  *.html            17 páginas (ver abajo).
  partes/           Cabeza, encabezado y pie: una sola vez para las 17 páginas.
  css/              16 archivos numerados que se cargan en orden (01-base … 16-celular).
  js/*.js           Un script por página más los compartidos.
  images/           Logo, foto del festival y afiches de Novedades.
tests/ui-smoke.js   Suite de interfaz (Puppeteer).
data/               La base (champion.sqlite), sus copias (backups/) y el registro de
                    errores (logs/). No va al repositorio.
docs/               Esta documentación.
```

## Cómo viaja una petición

1. `server/index.js` pone las cabeceras de seguridad (CSP, X-Frame-Options,
   HSTS en producción…).
2. Si cambia datos (POST, PUT, DELETE) y trae un `Origin` de otro sitio, se
   corta (defensa CSRF además de la cookie `SameSite=Lax`). El aviso de
   Mercado Pago está exento: no se le cree nada, el pago se consulta a su API.
3. `getUserFromRequest` lee la cookie de sesión, busca el hash del token en
   `sessions` y deja el usuario en `ctx.user` (o `null`).
4. Si la ruta empieza por `/api/`, el router busca el handler; si no, se
   sirve el archivo de `public/`. Las páginas con cuenta y sus scripts
   (`PRIVADOS` en `server/static.js`) solo salen para el rol que les toca.
5. Los errores que lanzamos a propósito (`AppError`) viajan con su mensaje al
   cliente. Cualquier otro se registra en el servidor y se responde con un 500
   genérico, sin detalles internos.

## Sesiones y cuentas

- Sesión: token aleatorio de 32 bytes en una cookie `HttpOnly`,
  `SameSite=Lax` y `Secure` en producción. En la base solo se guarda su hash
  SHA-256, así que una copia de la base no sirve para entrar. Dura 7 días.
- Contraseñas con `scrypt` y sal por usuario (`server/utils/hash.js`).
- Cambiar la contraseña cierra las demás sesiones. Suspender una cuenta corta
  su sesión en la siguiente petición.
- Recuperar una contraseña: el admin genera un enlace de un solo uso (se
  guarda el hash del token, con vencimiento).
- Roles: `cliente` (participante), `empresa` (organizador) y `root` (admin).
  El registro público solo crea clientes; los organizadores los crea el admin.

## Límites por IP (rate limit)

En memoria (`server/utils/rateLimit.js`), por IP y acción. Con un solo proceso
funciona; con varias instancias del servidor habría que llevarlo a un almacén
compartido. Detrás de un proxy hay que fijar `TRUST_PROXY`. Los topes de cada
endpoint están en [api.md](api.md).

## Pagos

`POST /api/events/:id/register` valida el formulario, reserva el cupo y la
categoría en una transacción y crea el cobro en Mercado Pago (una
preferencia). La inscripción queda `pending` y pasa a `paid` cuando el
servidor consulta el pago a la API de Mercado Pago y está aprobado, por el
aviso o al volver la persona a `/pago/listo`. Un pago a medias ocupa cupo 30
minutos; uno en proceso, hasta que se resuelva. Los eventos gratis se
confirman al instante.

## Frontend

HTML estático con JavaScript propio, sin frameworks ni compilación. Cada
página carga `theme.js` (en el `<head>`, antes de pintar), `api.js`, `nav.js`
y su script. Todo el DOM dinámico se arma con `createElement` y
`textContent`: la suite de seguridad revisa que nadie use `innerHTML` con
datos.

Qué script carga cada página, y para qué sirve, está en
[mapa.md](mapa.md#las-páginas-y-quién-entra).

Compartidos: `events-common.js` (fechas, precios, tarjetas, iconos), `nav.js`
(menú según la sesión), `theme.js` (claro/oscuro), `api.js` (llamadas a la
API con tiempo límite y, en desarrollo, el salto desde Live Server a
`localhost:3000`).

**Caché de CSS y JS.** Los enlaces llevan `?v=<hash>`. Después de cambiar un
`.css` o `.js` hay que correr `npm run assets:stamp`; la integración continua
falla si se olvida.

Reglas que rompen cosas si se olvidan (la lista completa de choques está en
[guia-de-cambios.md](guia-de-cambios.md#3-puntos-de-choque)):

- **Un solo espacio de nombres**: los scripts son clásicos, así que dos
  `const` de nivel superior con el mismo nombre en la misma página la rompen.
- **CSP sin nada en línea**: ni `<script>` ni `style="…"` en el HTML. Los
  estilos que cambian se ponen con `el.style.x = …`.
- **Arrastrar** (tablero de categorías, subcategorías) usa Pointer Events con
  `setPointerCapture`, no el arrastre de HTML5, para que funcione con el dedo.
  Siempre hay una vía sin arrastrar (selector o botón).
- **Partes compartidas**: cabeza, encabezado y pie están en `public/partes/` y
  el servidor los pone en cada página (`<!-- parte: encabezado activo=events.html -->`).
  Los scripts siguen en cada página: así, abierta con Live Server, `api.js`
  todavía puede llevar a `localhost:3000`.
- **CSS en orden**: 16 archivos numerados; con el mismo selector gana el que
  va después, y las reglas de celular van todas en `16-celular.css`.
- Colores en variables de `:root` (`public/css/01-base.css`) con su versión
  oscura. Todo cambio visual se mira en claro, oscuro y celular (320–390 px).

## Seguridad implementada

- Contrasenas con `scrypt` y sal individual (`crypto` nativo). Se rechazan las
  mas comunes y las que repiten el correo (`esClaveDebil` en
  `server/utils/validate.js`); la del admin (`create-root`) pide 12 o mas.
- Sesiones en cookie `HttpOnly`, `SameSite=Lax` y `Secure` en produccion, con
  el prefijo `__Host-` (ningun subdominio puede plantarla ni pisarla). En la
  base solo se guarda el hash del token: una copia no permite suplantar a nadie.
- Validacion de entrada en el servidor para todo endpoint que recibe datos. El
  cuerpo tiene que ser un objeto JSON; las URL de imagen y de album, https sin
  espacios, comillas ni usuario y clave.
- Rate limiting por IP en login, registro, cambio de contrasena, recuperacion,
  inscripcion, comprobantes y creacion de contenido. Cada contador vive lo que
  dura su ventana.
- Login: 10 fallos con un mismo correo en 15 minutos, desde cualquier IP,
  bloquean ese correo hasta que pase la ventana. Siempre se calcula un hash,
  exista o no la cuenta, para que el tiempo de respuesta no diga cuales existen.
- Respuestas de la API con `Cache-Control: no-store`; los comprobantes tambien,
  y las imagenes se abren con CSP `sandbox`.
- SQLite con `secure_delete`: lo borrado se sobrescribe en el archivo.
- Tiempos maximos del servidor: 20 s para las cabeceras y 2 min por peticion.
- CSRF: ademas de `SameSite=Lax`, se rechaza lo que venga con `Origin` de otro sitio.
- Redireccion tras el login restringida al mismo sitio.
- Los errores internos no llegan al cliente: mensaje generico y detalle en el log.
- Comprobantes validados por la firma real del archivo, no por lo que declara el
  navegador.
- Reserva de cupo atomica: no se sobrevende aunque varias personas paguen a la vez.
- Cabeceras: `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`,
  `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` y
  `Strict-Transport-Security` en produccion.
- Estaticos servidos solo desde `public/`, con proteccion contra path traversal.
  Solo las extensiones de la lista (`MIME_TYPES`) y nada que empiece con punto:
  lo demas responde 404 aunque este en la carpeta.
- Zonas privadas (`PRIVADOS` en `server/static.js`): `account.html`,
  `dashboard.html`, `inscritos.html` y `admin.html`, con los scripts que solo
  usan ellas, no se sirven a quien no le tocan. Sin sesion, la pagina manda a
  entrar (`login.html?next=`); con otro rol, al inicio; el script responde 404
  con `no-store` para que Cloudflare no guarde ese 404. En produccion esos
  scripts salen como `private`, nunca en la cache de Cloudflare. Es una capa
  para no mostrar el panel por dentro: los permisos reales siguen en la API.
- El aviso de Mercado Pago no se cree: el pago se consulta a su API. Una firma
  que no cuadra no lo frena, solo queda a la vista (D70).
- Los enlaces de Novedades los va a buscar el servidor solo a direcciones
  públicas https (nunca la red de la casa ni este PC), con tiempo y tamaño
  limitados (`server/utils/enlaces.js`).
- Enlaces de recuperacion de un solo uso, con vencimiento y guardados como hash.
- El cliente usa siempre `textContent`/`createElement`, nunca `innerHTML`, para
  mostrar datos del servidor.

## Pruebas

Dos suites, `npm run security:smoke` (la API) y `npm run ui:smoke` (la
interfaz en Edge con Puppeteer). Cómo correrlas y qué revisa cada una:
[desarrollo.md](desarrollo.md#pruebas).
