# API

Todo responde JSON (salvo el CSV y los comprobantes), con
`Cache-Control: no-store`. Los errores llegan como
`{ "error": "mensaje para mostrar" }` con su código HTTP. Las rutas que
cambian datos exigen que el `Origin`, si viene, sea el del sitio. Un cuerpo que
no es un objeto JSON responde 400.

**Quién:** *público* = sin sesión; *sesión* = cualquier usuario con sesión;
*organizador* = rol `empresa` o `root`; *dueño* = el organizador del evento o
el admin; *admin* = `root`.

## Cuenta y sesión — `server/routes/auth.js`

| Método | Ruta | Quién | Límite por IP | Qué hace |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/register` | público | 15 / hora | Crea un participante. Exige documento, términos y autorización de datos. Rechaza contraseñas comunes o que repiten el correo (también al cambiarla, al recuperarla y cuando el admin crea una cuenta). |
| POST | `/api/auth/login` | público | 20 / minuto, y 10 fallos / 15 min por cuenta | Abre sesión (cookie). Tras 10 fallos seguidos con un mismo correo, desde cualquier IP, responde 429 por 15 minutos. Tarda lo mismo exista o no el correo. |
| POST | `/api/auth/logout` | público | — | Cierra la sesión de la cookie, si hay. |
| GET | `/api/auth/me` | público | — | `{ user }` o `{ user: null }`. |
| POST | `/api/auth/change-password` | sesión | 10 / hora | Cambia la contraseña y cierra las otras sesiones. |
| POST | `/api/auth/forgot-password` | público | 10 / hora por IP, 3 correos / hora por dirección | "Olvidé mi contraseña": manda el enlace por correo si la cuenta existe. Responde siempre lo mismo. |
| POST | `/api/auth/reset-password` | público | 10 / hora | Nueva contraseña con el token del enlace (del correo o del admin). |
| GET | `/api/account/profile` | sesión | — | Datos personales. |
| PUT | `/api/account/profile` | sesión | 30 / hora | Guarda datos personales (incluido el documento). |
| POST | `/api/account/email` | sesión | 10 / hora | `{ email, password }`: cambia el correo para entrar, cierra las otras sesiones y avisa al correo de antes. |
| PUT | `/api/account/ajustes` | sesión | 30 / hora | `{ recordatorios }`: si le llegan los recordatorios por correo. |
| POST | `/api/account/sesiones/cerrar` | sesión | 10 / hora | Cierra las demás sesiones de la cuenta. |
| GET | `/api/account/datos` | sesión | 20 / hora | Descarga en JSON los datos de la persona, sus inscripciones y sus camisetas. Sin la contraseña. |

## Eventos — `server/routes/events.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/events` | público | — | Próximos publicados, del más cercano al más lejano, con `registered_count` (pagados). |
| GET | `/api/events/past` | público | — | Realizados, del más reciente al más viejo. |
| GET | `/api/events/mine` | organizador | — | Los eventos del organizador. El admin, los de la organización (D76). |
| GET | `/api/events/:id` | público | — | Detalle con sus categorías (`divisions`). |
| POST | `/api/events` | organizador | 20 / hora | Crea un evento. Acepta `registration_open` y `time_confirmed` (por defecto `true`), `photos_url` (https), `inscripciones_hasta` (AAAA-MM-DD, no después del evento) y `recordatorios` (por defecto `true`). |
| PUT | `/api/events/:id` | dueño | 60 / hora | Edita el evento (los mismos campos que al crear). El cupo no puede quedar por debajo de los pagados. `ends_at` (opcional, D81) tiene que ser después del inicio y a menos de una semana. |
| POST | `/api/events/:id/rules` | dueño o admin | 20 / hora | Sube o reemplaza el reglamento del evento (PDF en base64, hasta 10 MB). Se lee en `/eventos/:id/reglamento`. |
| DELETE | `/api/events/:id/rules` | dueño o admin | — | Quita el reglamento. |
| POST | `/api/events/:id/image` | dueño o admin | 30 / hora | Sube o reemplaza la imagen del evento (JPG, PNG o WebP en base64, hasta 3 MB; se mira el contenido). Responde `image_url`: `/eventos/:id/imagen?v=<huella>`. |
| DELETE | `/api/events/:id/image` | dueño o admin | — | Quita la imagen subida (y la del evento, si era esa). |
| POST | `/api/events/:id/status` | dueño | — | `published` o `cancelled`. Cancelar uno que no ha pasado les avisa por correo a quienes tienen algo pagado (D80). |
| GET | `/api/events/:id/registrations` | dueño | — | Inscritos con datos personales, de emergencia y médicos, y `kit_delivered_at`. Trae también `divisions` (las categorías del evento) para avisar de rama, edad y composición que no cuadran, `recaudo` (`inscripciones`, `polizas` y `camisetas`), `vende_camisetas` y `event.team_size`. |
| GET | `/api/events/:id/registrations.csv` | dueño | — | Los pagados en CSV (fórmulas neutralizadas para Excel), con la hora de entrega del kit. |
| POST | `/api/events/:id/registrations/:regId/kit` | dueño | 600 / hora | `{ delivered: true \| false }` marca o desmarca la entrega del kit. Solo inscripciones pagadas de ese evento (409 si no está pagada). |
| GET | `/api/events/:id/afiche-qr.svg` | dueño | — | QR para el afiche: lleva al evento con `?origen=afiche` (D82). |
| GET | `/api/events/:id/photos-qr.svg` | dueño | — | QR de las fotos del evento en SVG. Apunta a `/fotos/:id`. |

Fuera de `/api`: **`GET /fotos/:id`** redirige (302) al álbum de fotos del
evento (`photos_url`), o a su página si no tiene álbum, o a `/eventos` si
el evento no existe o está cancelado. Es el enlace que lleva el QR: el álbum se
puede cambiar sin reimprimirlo. Se resuelve en `server/index.js` antes de los
estáticos.

También fuera de `/api`, en `server/seo.js`:

- **`/eventos/N`** y **`/novedades/N`** llegan con el `<title>`, la
  descripción y las etiquetas `og:` de ese evento o novedad ya escritas
  (fecha, lugar, imagen). Es lo que muestran WhatsApp, Instagram y Facebook al
  pegar el enlace, porque no ejecutan JavaScript. Sin `id` válido llega la
  página normal. La portada, `events.html` y `novedades.html` reciben la
  imagen de la marca (`images/icono-512.png`).
- **`/robots.txt`** aparta los paneles y la API, y apunta al sitemap.
- **`/sitemap.xml`** lista las páginas públicas, los eventos publicados (no
  los cancelados) y las novedades.

Las direcciones absolutas salen de `APP_URL`: en producción tiene que ser el
dominio real.

## Inscripciones y pagos — `server/routes/payments.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| POST | `/api/events/:id/register` | sesión | 60 / 10 min | Inscribe (o reintenta) y devuelve `{ url }` de la página de pago de Mercado Pago, o `{ free: true }`. Con `poliza: true`, el capitán que crea un equipo agrega la póliza del evento, si la ofrece (D71). 503 si no hay `MP_ACCESS_TOKEN`; 502 si Mercado Pago no responde. Equipos: `team_action` `crear` o `unirme` con `team_code`. 409 si las inscripciones no están abiertas, si no hay cupo o si falta el documento. |
| GET | `/api/events/:id/teams/:code` | público | 60 / 10 min | Vista previa de una invitación: nombre del equipo, cuántos van y nombre de pila del capitán. |
| GET | `/api/account/registrations` | sesión | — | Las inscripciones propias; las de equipo traen la sala (código e integrantes). |
| POST | `/api/account/registrations/:id/cancel` | sesión | — | Cancela una propia que siga pendiente. |
| PUT | `/api/account/registrations/:id/emergencia` | sesión (dueña) | 30 / hora | Corrige el contacto de emergencia y las indicaciones médicas hasta que empiece el evento. |
| POST | `/api/account/registrations/:id/proof` | sesión | 20 / hora | Sin uso desde D77: Mi cuenta ya no lo ofrece. Sube el comprobante (imagen o PDF ≤ 5 MB, se revisa la firma del archivo). |
| GET | `/api/account/registrations/:id/proof` | sesión (dueña) o admin | — | Descarga el comprobante, con `no-store` y, si es imagen, con CSP `sandbox`. |
| POST | `/api/webhooks/mercadopago` | Mercado Pago | 600 / 10 min | Aviso de un pago. No se cree: el pago se consulta a la API y solo si está aprobado, en pesos y por el precio, la inscripción queda pagada. Una firma (`x-signature`) que no cuadra con `MP_WEBHOOK_SECRET` no lo frena: queda en Estado de la web y en el registro (D70). |
| POST | `/api/pagos/confirmar` | sesión (quien se inscribió) | 30 / 10 min | `{ payment_id }` al volver de Mercado Pago. Consulta el pago y responde `estado`: `pagada`, `pendiente`, `rechazada` o `revisar`. |

## Cobros — `server/routes/cobros.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/cobros` | organizador | — | `{ propio: false }` si cobra Champion. Si no, su cuenta, la comisión y lo recaudado. Nunca los tokens. |
| POST | `/api/cobros/conectar` | organizador de afuera | 30 / hora | Responde `{ url }`: la página de Mercado Pago donde autoriza. |
| GET | `/api/cobros/vuelta` | quien empezó | 30 / hora | Regreso de Mercado Pago. Siempre redirige a `/panel?cobro=<resultado>#cobros`. |
| POST | `/api/cobros/desconectar` | organizador de afuera | 30 / hora | Deja de recibir cobros nuevos. Lo ya pagado se puede devolver. |
| GET / PUT | `/api/admin/comision` | admin | — | La comisión por atleta, en pesos. |
| POST | `/api/admin/users/:id/cobro` | admin | — | `{ propio }`: a quién le cae la plata de ese organizador. |

## Categorías — `server/routes/categories.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/organizer/categories` | organizador | — | El documento de categorías del organizador. |
| PUT | `/api/organizer/categories` | organizador | 600 / 10 min | Guarda el documento entero (el editor guarda solo tras cada cambio). Descarta asignaciones a eventos ajenos. |

## Novedades — `server/routes/posts.js`

Salen en la web de Champion: a un organizador de afuera (D88) todo lo que publica o
cambia le responde 403. Lo mismo con los patrocinadores.

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/posts` | público | — | Publicadas: primero las que se pusieron adelante y luego de la más nueva a la más vieja. Sin las que ya pasaron su `hasta`. `evento_id` sale vacío si el evento ya no está publicado. |
| GET | `/api/posts/mine` | organizador | — | Las del organizador, con el texto completo (para editarlas). El admin, las de la organización (D76). |
| GET | `/api/posts/:id` | público | — | Una nota. |
| POST | `/api/posts` | organizador | 20 / hora | Publica una nota. Con `link_url` (https) o `evento_id` (uno de sus eventos) el texto es opcional y la ficha abre eso (D55, D73). Acepta `etiqueta` y `hasta` (AAAA-MM-DD). |
| PUT | `/api/posts/:id` | quien la publicó | 60 / hora | Corrige título, resumen, imagen, contenido, `etiqueta`, `evento_id` y `hasta`. |
| POST | `/api/posts/:id/destacar` | quien la publicó | 60 / hora | `{ destacada: true \| false }`: la pone primero o la devuelve a su fecha (D73). |
| DELETE | `/api/posts/:id` | quien la publicó | 60 / hora | La borra. |
| POST | `/api/posts/enlace` | organizador | 40 / 10 min | `{ url }` → `{ fuente, titulo, imagen }`: lo que la red deja leer del enlace; `imagen` es un data: URL o `null`. Solo direcciones públicas https. |
| POST | `/api/posts/:id/image` | quien la publicó | 30 / hora | `{ data }` (base64, JPG, PNG o WebP, hasta 3 MB): la foto de la novedad, en `/novedades/<id>/imagen?v=<huella>`. |
| DELETE | `/api/posts/:id/image` | quien la publicó | 30 / hora | Deja la novedad sin imagen. |

## Patrocinadores — `server/routes/patrocinadores.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/patrocinadores` | público | — | Los visibles, en orden. Trae `logo` y `con_enlace`: el enlace no sale, el logo pasa por el contador. |
| GET | `/api/patrocinadores/mine` | organizador | — | Los suyos (el admin, todos) con `clics` y `visible`. |
| POST | `/api/patrocinadores` | organizador | 30 / hora | `{ nombre, enlace, data }`: `data` es el logo en base64 (JPG, PNG o WebP, hasta 3 MB; se mira el contenido). |
| PUT | `/api/patrocinadores/orden` | organizador | 120 / hora | `{ ids }` en el orden nuevo. Solo los suyos. |
| PUT | `/api/patrocinadores/:id` | quien lo agregó o admin | 120 / hora | Los mismos campos. Sin `data`, conserva el logo. |
| POST | `/api/patrocinadores/:id/visible` | quien lo agregó o admin | 120 / hora | `{ visible: true \| false }`. Oculto conserva sus datos y sus clics. |
| DELETE | `/api/patrocinadores/:id` | quien lo agregó o admin | 120 / hora | Lo borra. |

Fuera de `/api`, en `server/index.js`: **`GET /patrocinadores/:id/logo?v=<huella>`**
sirve el logo y **`GET /patrocinadores/:id/ir`** suma un clic (uno por IP y por
hora) y redirige a su enlace, o a la portada si está oculto o no tiene.

## Quejas y reclamos — `server/routes/quejas.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| POST | `/api/quejas` | público | 5 / hora | `{ tipo, nombre, correo, telefono, evento_id, mensaje }`, con `tipo` `peticion`, `queja`, `reclamo` o `retracto`. Devuelve `radicado` y `creada`, y avisa por correo a la persona y a la organización. |
| POST | `/api/quejas/consultar` | público | 20 / 10 min | `{ radicado, correo }`: los dos tienen que coincidir. Devuelve el estado y la respuesta. |
| GET | `/api/quejas` | organizador | — | Las de sus eventos y, si es la organización principal, las que no son de un evento. El admin, todas. |
| POST | `/api/quejas/:id/responder` | organizador | 60 / hora | `{ respuesta }`. Una sola vez; le llega por correo. |

## Interesados — `server/routes/interesados.js`

Quien quiere montar su evento (D89). Un organizador de afuera no los ve.

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| POST | `/api/interesados` | público | 5 / hora | `{ evento, nombre, telefono, cuando, personas }`; los dos últimos son opcionales. Avisa por correo a la organización. |
| GET | `/api/interesados` | Champion | — | Todos, primero a quienes falta escribirles, y en `organizadores` lo que le falta a cada uno de afuera (D102). |
| POST | `/api/interesados/:id/cuenta` | admin | 60 / hora | `{ correo }`: le crea la cuenta de organizador y devuelve `{ url }` para poner su contraseña (3 días, un uso). Si ya la tiene sin contraseña, hace otro enlace. |
| POST | `/api/interesados/:id/atendido` | Champion | 120 / hora | `{ atendido: true \| false }`. |
| DELETE | `/api/interesados/:id` | Champion | 120 / hora | Borra sus datos. |

## Visitas — `server/routes/visitas.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| POST | `/api/visita` | público | 600 / 10 min | `{ ruta, referente, origen }`: suma una visita a una página pública. `origen` es el de un enlace marcado (`whatsapp`, `instagram`, `facebook`, `tiktok`, `afiche`, `correo`, `compartido`, D82); otro valor no cuenta y se usa el referente. Responde 204. No cuenta a quien organiza ni rutas privadas. |

## Inscripciones a mano — `server/routes/inscritos.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/events/:id/persona?correo=` | dueño | 200 / hora | Si ese correo ya tiene cuenta: su nombre. |
| POST | `/api/events/:id/inscripciones` | dueño | 200 / hora | Inscribe a alguien: `correo`, sus datos si no tiene cuenta, emergencia, `division_id` y `team_name` (o `team_code` para entrar a un equipo), `metodo` (`efectivo`, `transferencia`, `cortesia`), `monto` en pesos, `poliza` y `autorizo`. |
| POST | `/api/events/:id/registrations/:rid/mover` | dueño | 200 / hora | `{ team_code }` o `{ division_id }`. Respeta cupo y edad; al capitán no se le cambia de equipo. |
| POST | `/api/events/:id/registrations/:rid/anular` | dueño | 200 / hora | Solo lo agregado a mano o un integrante. Lo pagado por Mercado Pago se devuelve con `devolver`. |
| POST | `/api/events/:id/registrations/:rid/devolver` | dueño | 200 / hora | Devuelve todo lo pagado por Mercado Pago (D81). Responde `{ estado }`: `devuelta` o `en-proceso`. Sin Mercado Pago conectado, 503; si Mercado Pago no la acepta, 502 con el motivo en palabras simples. |
| GET | `/api/events/:id/numeros?desde=` | dueño | 300 / hora | Los números del evento (D82): `camino` (unidad, meta, total, días para el cierre y la serie acumulada por día), `embudo`, `visitas` (14 días y orígenes de 30), `plata` (por forma de pago, por semana y lo devuelto), `participantes` y `nuevo` desde `desde` (como mucho una semana; sin él, 24 horas). |
| GET | `/api/events/:id/pagos.csv` | dueño | 60 / hora | Los cobros del evento: fecha (hora de Colombia), concepto, documento, inscripción, póliza, camiseta, total, forma de pago, pago de Mercado Pago y si se devolvió. |
| GET | `/api/events/:id/mensajes` | dueño | — | A cuántas personas les llegaría un correo y los últimos 20 mensajes enviados (D81). |
| POST | `/api/events/:id/mensajes` | dueño | 10 / hora | `{ asunto, mensaje }`: un correo a cada inscrito pagado. Responde `{ personas }`. |

## Administración — `server/routes/admin.js`

| Método | Ruta | Quién | Qué hace |
| --- | --- | --- | --- |
| GET | `/api/admin/stats` | admin | Totales (con quienes repiten), ingresos, inscripciones pagadas por semana (12, desde el lunes, hora de Colombia) y perfiles. |
| GET | `/api/admin/users` | admin | Cuentas con sus inscripciones pagadas. |
| POST | `/api/admin/users` | admin | Crea una cuenta (también organizadores). |
| POST | `/api/admin/users/:id/suspend` | admin | Suspende (corta su sesión). |
| POST | `/api/admin/users/:id/reactivate` | admin | Reactiva. |
| POST | `/api/admin/users/:id/reset-link` | admin | Genera un enlace de recuperación de un solo uso. |
| GET, PUT | `/api/admin/redes` | admin | Los enlaces de Instagram, Facebook y TikTok (solo https). Vacío, queda el de siempre (D73). |
| GET, PUT | `/api/admin/portada` | admin | Los textos de la portada (D81). Van escapados en `{{portada:clave}}`; vacío vuelve el de siempre. |
| GET | `/api/admin/pagos.csv` | admin | Los cobros de todos los eventos, para el contador (D82). |
| GET, PUT | `/api/admin/avisos` | admin | `{ correo }`: a dónde llegan los avisos de fallas (D81). Con un correo nuevo manda uno de prueba y responde `prueba: true` o `false`. |

## Camiseta oficial — `server/routes/camisetas.js`

| Método | Ruta | Quién | Límite | Qué hace |
| --- | --- | --- | --- | --- |
| GET | `/api/events/:id/camisetas` | público | — | Los modelos con sus dos fotos, si se puede pedir y el máximo por pedido. |
| POST | `/api/events/:id/camisetas` | sesión | 30 / 10 min | Abre el cobro de un pedido: `{ modelo, talla, cantidad }`. |
| GET | `/api/events/:id/camisetas/pedidos` | dueño | — | Pedidos, cuántas por modelo y talla, todos los modelos (también los que no tienen fotos), `tallas` posibles y `se_puede_vender`. |
| PUT | `/api/events/:id/camisetas/ajustes` | dueño | — | `{ recibe_pedidos }`. El precio y las agotadas son de cada modelo (D81). |
| POST | `/api/events/:id/camisetas/modelos` | dueño | 60 / hora | Crea un modelo (D81): `nombre`, `detalle`, `precio` en pesos, `color`, `tallas` y las dos fotos (`frente` y `espalda`: `{ data, ancho, alto }`, JPG, PNG o WebP hasta 3 MB). Hasta 6 por evento. |
| PUT | `/api/events/:id/camisetas/modelos/:mid` | dueño | 60 / hora | Lo mismo más `agotadas`; las fotos son opcionales. Una talla con pedidos no se quita. |
| DELETE | `/api/events/:id/camisetas/modelos/:mid` | dueño | 60 / hora | Quita un modelo sin pedidos. |
| POST | `/api/camisetas/:id/entrega` | dueño | — | Marca o desmarca la entrega. |
| POST | `/api/camisetas/:id/devolver` | dueño | 200 / hora | Devuelve el pedido por Mercado Pago (D81), igual que una inscripción. |

Las fotos se sirven en `/camisetas/:mid/frente` y `/camisetas/:mid/espalda` (`?v=<huella>`, caché de un año).
