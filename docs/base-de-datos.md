# Base de datos

Hoy es **SQLite** en un solo archivo, `data/champion.sqlite`, con
`better-sqlite3`. El esquema vive en `server/db.js`: crea las tablas que
falten al arrancar (`CREATE TABLE IF NOT EXISTS`) y agrega las columnas nuevas
con `ensureColumn` (un `ALTER TABLE ADD COLUMN` si no existe). No hay carpeta
de migraciones.

Modo WAL (lecturas y escrituras a la vez) y claves foráneas activadas
(`PRAGMA foreign_keys = ON`).

## Relaciones

```mermaid
erDiagram
  users ||--o{ sessions : "abre"
  users ||--o{ events : "organiza"
  users ||--o{ registrations : "se inscribe"
  users ||--o{ posts : "publica"
  users ||--o{ patrocinadores : "agrega"
  users ||--o{ quejas : "radica"
  users ||--o{ password_resets : "recupera"
  users ||--o| organizer_categories : "arma"
  users ||--o{ teams : "capitanea"
  events ||--o{ registrations : "recibe"
  events ||--o{ teams : "agrupa"
  teams ||--o{ registrations : "reúne"
  teams ||--o{ team_changes : "registra"

  users {
    INTEGER id PK
    TEXT email UK
    TEXT role "cliente, empresa o root"
    TEXT document_number "obligatorio para inscribirse"
    TEXT gender "femenino, masculino, otro, prefiero_no_decir"
    TEXT birth_date "AAAA-MM-DD"
    TEXT disabled_at "con fecha = suspendida"
  }
  events {
    INTEGER id PK
    INTEGER organizer_id FK
    TEXT starts_at "ISO en UTC"
    INTEGER price_cents "centavos"
    INTEGER capacity "personas, NULL sin límite"
    INTEGER registration_open "0 = anunciado"
    INTEGER time_confirmed "0 = hora por confirmar"
    TEXT status "published o cancelled"
    TEXT photos_url "álbum del QR"
  }
  registrations {
    INTEGER id PK
    INTEGER event_id FK
    INTEGER user_id FK
    TEXT status "pending, paid o cancelled"
    TEXT division_id "categoría elegida"
    TEXT division_label "copia del nombre"
    INTEGER team_id FK
    TEXT kit_delivered_at "entrega del kit"
    BLOB proof_data "comprobante"
  }
  teams {
    INTEGER id PK
    INTEGER event_id FK
    INTEGER captain_id FK
    TEXT name
    TEXT code UK "6 caracteres"
    INTEGER size
  }
  organizer_categories {
    INTEGER organizer_id PK
    TEXT data "JSON con categorías y asignaciones"
  }
  posts {
    INTEGER id PK
    INTEGER author_id FK
    TEXT title
    TEXT status
  }
  patrocinadores {
    INTEGER id PK
    INTEGER author_id FK
    TEXT nombre
    INTEGER clics
  }
  quejas {
    INTEGER id PK
    TEXT radicado UK "PQR-2026-0001"
    TEXT estado "abierta o respondida"
  }
  sessions {
    TEXT token PK "hash, nunca el token"
    INTEGER user_id FK
    TEXT expires_at
  }
  password_resets {
    INTEGER id PK
    INTEGER user_id FK
    TEXT token_hash UK
    TEXT expires_at
    TEXT used_at
  }
```

Solo van las columnas que más se usan; la lista completa de cada tabla está
abajo.

Al borrar un usuario se borran en cascada sus sesiones, eventos (con sus
inscripciones y equipos), inscripciones, noticias, enlaces de recuperación y
categorías. Un equipo cuyo capitán se borra se queda sin capitán
(`captain_id` a `NULL`); una inscripción cuyo equipo se borra se queda sin
equipo (`team_id` a `NULL`).

## Tablas

### `users`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | INTEGER PK | Autoincremental. |
| `name` | TEXT | Obligatorio. |
| `email` | TEXT | Único. Se guarda en minúsculas. |
| `password_hash` | TEXT | `scrypt` con sal: `sal:hash` en hexadecimal. |
| `role` | TEXT | `cliente`, `empresa` o `root`. |
| `document_type`, `document_number` | TEXT | CC, TI, CE, PPT o PA; el número sin puntos ni espacios. Las cuentas de antes pueden no tenerlo. |
| `phone`, `birth_date` (`AAAA-MM-DD`), `gender`, `city` | TEXT | Datos del registro. |
| `shirt_size` | TEXT | Talla de camiseta (XS a XXL), **opcional**: la agrega cada uno en Mi cuenta. Al crear la columna se trajo la de su inscripción más reciente. |
| `privacy_accepted_at`, `terms_accepted_at` | TEXT | Cuándo aceptó la política de datos y los términos. |
| `recordatorios` | INTEGER 0/1 | 0 = la persona apagó los recordatorios por correo (D77). |
| `disabled_at` | TEXT | Con fecha, la cuenta está suspendida. |
| `created_at` | TEXT | `datetime('now')`. |

### `sessions`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `token` | TEXT PK | **Hash SHA-256** del token de la cookie, nunca el token. |
| `user_id` | INTEGER → users | |
| `created_at`, `expires_at` | TEXT | Duran 7 días. |

### `events`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `organizer_id` | INTEGER → users | |
| `title`, `description`, `location` | TEXT | |
| `starts_at` | TEXT | ISO 8601 en UTC (`2026-12-12T17:00:00.000Z`). |
| `ends_at` | TEXT | Hora de fin, opcional (D81), igual que `starts_at`. |
| `time_confirmed` | INTEGER 0/1 | 0 = la web dice "Hora por confirmar". |
| `registration_open` | INTEGER 0/1 | 0 = anunciado: sin precio a la vista y el servidor no inscribe. |
| `inscripciones_hasta` | TEXT | Último día para inscribirse, AAAA-MM-DD en Colombia (D73). Vacío: hasta que empiece el evento. Pasado, solo entran los compañeros de un equipo ya pago. |
| `recordatorios` | INTEGER 0/1 | 0 = el evento no manda recordatorios por correo (D73). |
| `price_cents` | INTEGER | En centavos: $60.000 COP = 6.000.000 (a Mercado Pago se le mandan pesos). |
| `currency` | TEXT | `cop`. |
| `capacity` | INTEGER | Personas. `NULL` = sin límite. |
| `category` | TEXT | Disciplina: running, crossfit, funcional, yoga, baile, ciclismo, otro. |
| `includes` | TEXT | Qué incluye la inscripción, una cosa por línea. |
| `status` | TEXT | `published` o `cancelled` (`draft` existe en el esquema pero no se usa). |
| `image_url` | TEXT | https:// o una ruta del propio sitio. |
| `photos_url` | TEXT | Álbum externo de fotos (https). Lo abre `/fotos/:id`, el enlace del QR. |
| `poliza_cents`, `poliza_cubre` | | Valor por equipo de la póliza deportista opcional y lo que cubre (D71). Con 0 no se ofrece. |
| `created_at` | TEXT | |

### `registrations`

Una fila por persona y evento (`UNIQUE (event_id, user_id)`).

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `event_id` → events, `user_id` → users | INTEGER | |
| `status` | TEXT | `pending`, `paid` o `cancelled`. Un `pending` de menos de 30 minutos ocupa cupo. |
| `amount_cents`, `currency` | | Lo que costaba la plaza al inscribirse. |
| `poliza_cents` | INTEGER | La póliza deportista que pagó el capitán (D71), aparte de la plaza. 0 si no la agregó. |
| `stripe_session_id` | TEXT | De cuando se cobraba con Stripe; sin uso. |
| `mp_preference_id`, `mp_payment_id` | TEXT | El cobro de Mercado Pago que se abrió y el pago que lo cubrió (D49). |
| `mp_status` | TEXT | Estado del último pago de Mercado Pago (`approved`, `in_process`, `rejected`...). En proceso guarda el cupo (D52). |
| `mp_cuenta_id` → mp_cuentas | INTEGER | En qué cuenta se cobró. Vacío: la de Champion. También en `shirt_orders`. |
| `comision_cents` | INTEGER | Lo que recibió Champion por ese pago (D88): por atleta, así que un equipo de 5 lleva cinco. |
| `emergency_name`, `emergency_phone`, `medical_notes` | TEXT | Cuestionario. Las indicaciones médicas son datos sensibles. |
| `shirt_size` | TEXT | Ya no se escribe (desde el 28 de octubre la talla es de la cuenta: `users.shirt_size`). Queda la de las inscripciones viejas. |
| `division_id`, `division_label` | TEXT | Categoría elegida. `division_label` es una copia del nombre al inscribirse. |
| `team_id` → teams, `team_name` | | Equipo. `team_name` es una copia para la lista y el CSV. |
| `team_moved_at` | TEXT | Última vez que se salió o se cambió de equipo, de cuando se podía (D35). Desde D50 nadie la escribe. |
| `rules_accepted_at` | TEXT | Cuándo aceptó el reglamento del evento, si el evento tiene (D43). |
| `waiver_accepted_at` | TEXT | Aceptó el deslinde. |
| `paid_at` | TEXT | Cuándo se confirmó el pago. |
| `spots` | INTEGER | Cuántos cupos ocupa (D67): 1 por persona, todos los del equipo para el capitán y 0 para sus compañeros. `events` cuenta `registered_count` sumando esto. |
| `recordatorio_semana_at`, `recordatorio_manana_at` | TEXT | Cuándo salió el recordatorio por correo de una semana antes y el de la víspera (D63). Con fecha, no se vuelve a mandar. |
| `proof_filename`, `proof_mime`, `proof_data` (BLOB), `proof_uploaded_at` | | Comprobante subido por la persona, **dentro de la base** (hasta 5 MB). |
| `kit_delivered_at` | TEXT | Cuándo recogió su kit el día del evento (null si todavía no). Se marca desde la lista de inscritos. |
| `created_at` | TEXT | Se reinicia en cada reintento de pago: la reserva de 30 minutos corre desde ahí. |

### `teams`

| Columna | Tipo | Notas |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `event_id` → events, `captain_id` → users | INTEGER | |
| `name` | TEXT | Único entre los equipos activos del evento (sin distinguir mayúsculas). |
| `code` | TEXT | Único. 6 caracteres sin letras confundibles. |
| `division_id`, `division_label` | TEXT | Categoría del equipo; se copia a cada integrante. |
| `size` | INTEGER | Tamaño al crearlo. |
| `name_changed_at` | TEXT | Último cambio de nombre, de cuando se podía (D35). Desde D50 nadie la escribe. |
| `created_at` | TEXT | |

Un equipo está "activo" mientras tenga al menos una inscripción pagada o
pendiente de menos de 30 minutos. No hay una columna para eso: se calcula.
Su número en el evento (01, 02…) tampoco se guarda: es el orden de creación
entre los equipos con alguien inscrito.

### `ajustes`

Lo que la organización cambia sola (D69), como clave y valor: `legal:<dato>` para los datos de privacidad y términos, `red:<red>` para los enlaces de las redes (D73) y `camiseta:<evento>` (JSON) con si recibe pedidos y sus tallas agotadas (los precios viejos que guardaba pasaron a `camiseta_modelos`). Desde D81 también `portada:<texto>` (los textos de la portada; vacío, el de siempre), `avisos:correo` (a dónde llegan los avisos de fallas), `aviso-enviado:<tipo>` (cuándo salió el último aviso de cada tipo) y `aviso-pendiente:caida` (la falla que apagó la web, que se avisa al volver). `migracion:aviso-12-horas` y `migracion:camisetas-12-horas` marcan lo que ya se pasó a la base. Se lee en cada uso, sin caché: `server/utils/ajustes.js`.

### `shirt_orders`

Pedidos de la camiseta oficial (D66): evento, quién, modelo, talla, cantidad, monto y moneda, con el mismo estado y los mismos campos de Mercado Pago que una inscripción (`mp_preference_id`, `mp_payment_id`, `mp_status`, `paid_at`). `delivered_at` es la hora de entrega. `model` es la `clave` del modelo en `camiseta_modelos`. `aviso_pago_at` es cuándo salió el correo para terminar un pago a medias (D81).

### `camiseta_modelos` y `camiseta_fotos`

Los modelos de la camiseta de cada evento (D81): `event_id`, `clave` (lo que guarda cada pedido; no cambia), `nombre`, `detalle`, `color` (el fondo de la vitrina), `precio_cents`, `tallas` (JSON) y `orden`. `UNIQUE (event_id, clave)`. Sus fotos van en `camiseta_fotos`: `modelo_id` y `lado` (`frente` o `espalda`) como llave, `mime`, `data` (BLOB), `ancho`, `alto` y `huella`.

### `mensajes`

Lo que la organización les escribe a los inscritos de un evento (D81): `event_id`, `autor_id`, `asunto`, `mensaje`, `personas` (a cuántas les llegó) y `created_at`.

### `team_requests`

Quien pide entrar a un equipo con el código (D67). Una por persona y evento. No es una inscripción: no ocupa cupo. Guarda lo que llenó (contacto de emergencia, indicaciones médicas, cuándo aceptó deslinde y reglamento) y, cuando el capitán la acepta, eso pasa a `registrations` y la fila se borra.

### `event_rules`

El reglamento de cada evento (D43): `event_id` (PK) → events, `filename`,
`data` (BLOB, el PDF, hasta 10 MB) y `uploaded_at`. Se sirve en
`/eventos/<id>/reglamento`.

### `event_images`

La imagen de un evento subida desde el panel (D47): `event_id` (PK) → events,
`mime` (image/jpeg, image/png o image/webp), `data` (BLOB, hasta 3 MB; llega
achicada por el navegador) y `uploaded_at`. Se sirve en
`/eventos/<id>/imagen?v=<huella>`, que es lo que queda en `events.image_url`.

### `team_changes`

Lo que pasó en cada equipo después de armarlo, de cuando se podía cambiar
(D35). Desde D50 el equipo no cambia y nadie la escribe; Inscritos sigue
mostrando lo de antes:
`event_id` → events, `team_id` → teams, `user_id` → users (`SET NULL` si
borra su cuenta: su nombre no queda aquí), `kind` (`nombre`, `nuevo`,
`entrada`, `salida`, `capitan`), `detail` (en un cambio de nombre, "antes →
después") y `created_at`.

### `organizer_categories`

Un **documento JSON** por organizador (`organizer_id` PK, `data` TEXT,
`updated_at`): sus categorías, subcategorías y a qué eventos las asigna. Se
lee y se escribe entero. La forma está en `server/utils/categories.js`:

```json
{
  "version": 1,
  "categories": [{
    "id": "cat_…", "name": "Open", "description": "…", "color": "azul",
    "mode": "equipos", "team_size": 5, "men": 3, "women": 2,
    "subcategories": [{ "id": "sub_…", "name": "Equipos mixtos", "branch": "mixta",
                        "age_min": null, "age_max": null, "capacity": 30 }]
  }],
  "assignments": { "<id de evento>": ["cat_…"] },
  "updated_at": "…"
}
```

`men` y `women` son la composición que pide una categoría por equipos (o
`null`). No bloquea a nadie: la sala del equipo y la lista de inscritos
muestran cuántos van de cada uno y avisan si no cuadra.

### `posts`

Novedades: `author_id` → users, `title`, `excerpt`, `body`, `image_url`,
`link_url` (la publicación de una red o la página de un negocio que abre la
ficha, D55; con enlace, `body` puede ir vacío), `status` (`published` o
`draft`) y `created_at`. Para que haga de aviso (D73): `etiqueta` (va en vez de
la fecha), `evento_id` → events (la ficha abre ese evento), `hasta` (AAAA-MM-DD:
después de ese día sale del tablero) y `destacada_at` (cuándo se puso primero;
vacía, va por su fecha).

### `patrocinadores`

Los patrocinadores de la web (D73, D78): `author_id` → users, `nombre`, `enlace`
(https, opcional), `mime`, `logo` (BLOB, hasta 3 MB), `huella` (la que lleva la
dirección del logo), `visible`, `orden`, `clics` y `created_at`. Se sirve en
`/patrocinadores/<id>/logo?v=<huella>`. `event_id` y `toda_la_web` quedan de cuando
se conectaban con eventos, sin uso; la tabla `patrocinador_eventos` se borró (D78).

### `interesados`

Quien escribió en `/organizadores` para montar su evento (D89): `nombre`, `telefono`,
`evento`, `cuando`, `personas` y `atendido_at`, la fecha en que se marcó como atendido.

### `quejas`

Peticiones, quejas y reclamos (D79): `radicado`, `tipo` (`peticion`, `queja`,
`reclamo`, `retracto`), `nombre`, `correo`, `telefono`, `user_id` si había sesión, `evento_id`
opcional, `mensaje`, `estado` (`abierta`, `respondida`), `respuesta`, `respondida_at`,
`respondida_por` y `created_at`.

### `visitas`

Una suma por día (D79): `dia`, `ruta`, `origen` (Instagram, Facebook, TikTok, Google,
Directo u Otro; desde D82 también WhatsApp, Afiche, Correo y Compartido, de los enlaces
marcados) y `n`. No guarda nada de quien entró.

### `mp_cuentas` y `mp_conexiones`

El reparto con organizadores de afuera (D88). `users.cobro_propio` dice a quién le cae la
plata de sus eventos: 0, a Champion; 1, a su propia cuenta.

`mp_cuentas` tiene la cuenta de Mercado Pago de cada organizador: `mp_user_id` (única),
`nombre`, `access_token` y `refresh_token` **cifrados** con `MP_CLAVE_CIFRADO`, `vence_at`,
`activa` (una por organizador) y `caida_at` (Mercado Pago ya no acepta el permiso). Al
desconectarla no se borra: hace falta para devolver lo que ya cobró.

`mp_conexiones` guarda 15 minutos cada intento de conectar: el hash del `state` y el
verificador de PKCE. Se borra al usarse.

### `registrations`: lo agregado a mano

`registrado_por` es quien la agregó (vacío: se inscribió la persona) y `metodo_pago` es
`efectivo`, `transferencia` o `cortesia` (vacío: Mercado Pago o entró a un equipo). En
`amount_cents` va lo que se recibió de verdad (D79). `aviso_pago_at` es cuándo salió el
correo para terminar un pago a medias o rechazado (D81): uno solo por inscripción.

### `post_images`

La foto de una novedad subida desde el panel o traída de su enlace (D55),
igual que `event_images`: `post_id` (PK) → posts, `mime`, `data` (BLOB,
hasta 3 MB) y `uploaded_at`. Se sirve en `/novedades/<id>/imagen?v=<huella>`,
que es lo que queda en `posts.image_url`.

### `password_resets`

Enlaces de recuperación: `user_id`, `token_hash` (único, nunca el token),
`expires_at`, `used_at`, `created_by` (el admin que lo generó; `NULL` si lo
pidió la persona con "Olvidé mi contraseña") y `created_at`.

## Índices

`events(starts_at)`, `registrations(user_id)`, `registrations(event_id)`,
`registrations(team_id)`, `teams(event_id)`, `posts(created_at)`,
`sessions(expires_at)`, `password_resets(expires_at)`, más los de las
claves únicas.

## Lo que es propio de SQLite

Esto es lo que hay que tener en cuenta al pasar a otra base:

- **Acceso síncrono.** Cerca de 65 consultas preparadas
  (`db.prepare(...).get/all/run`) en 9 archivos de `server/routes` y
  `server/utils`, más los scripts. Con un driver de servidor todas pasan a
  ser asíncronas.
- **Transacciones con bloqueo global.** `reserveSpot` (cupo, categoría y
  equipo) corre en `db.transaction`. En SQLite solo escribe uno a la vez, así
  que nadie se cuela por el último cupo. En otra base hay que bloquear la
  fila del evento (`SELECT … FOR UPDATE`) o subir el aislamiento.
- **Fechas como texto, en dos formatos.** Las que pone la base con
  `datetime('now')` quedan `2026-10-15 18:00:00`; las que pone el código con
  `toISOString()` quedan `2026-10-15T18:00:00.000Z` (`starts_at`,
  `expires_at` de sesiones y enlaces). Las consultas comparan cadenas, y
  mezclar los dos formatos da resultados raros. Por ejemplo, la limpieza de
  sesiones vencidas tarda hasta un día más de la cuenta. Al migrar, todo pasa
  a un tipo de fecha real (`timestamptz`).
- **Funciones de fecha:** `datetime('now', '-30 minutes')`,
  `datetime('now', '-30 days')`, `date('now', '-29 days')`, `date(…)`.
- **Booleanos como 0/1** (`registration_open`, `time_confirmed`). El frontend compara `=== 0`: si la nueva base devuelve
  `true/false`, hay que convertirlos en la API o ajustar esas comparaciones.
- **`lastInsertRowid` y `.changes`** después de un INSERT o UPDATE.
- **`ON CONFLICT … DO UPDATE`** (upserts de categorías y del seed).
- **`COLLATE NOCASE`** para ordenar nombres.
- **El JSON de categorías** se guarda como texto y se parsea en el código.
- **Los comprobantes son BLOB** dentro de la tabla de inscripciones.
- **Copias:** `npm run backup` usa la copia en caliente de SQLite
  (`db.backup`) y `PRAGMA integrity_check`.
- **Las pruebas** (`security-smoke.js` y `ui-smoke.js`) abren el archivo de
  SQLite directamente para limpiar lo que crean.
