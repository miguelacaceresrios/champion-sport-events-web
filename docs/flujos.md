# Flujos

Cada proceso del sitio paso a paso, con su diagrama y los archivos que lo
llevan. Sirve para dos cosas: entender qué pasa antes de tocar algo, y
explicarle a quien pide el cambio cómo funciona hoy.

| Flujo | Quién | Dónde vive |
| --- | --- | --- |
| [1. Cómo viaja una petición](#1-cómo-viaja-una-petición) | todos | `server/index.js` |
| [2. Crear cuenta y entrar](#2-crear-cuenta-y-entrar) | participante | `register.html`, `login.html`, `routes/auth.js` |
| [3. Inscribirse y pagar](#3-inscribirse-y-pagar) | participante | `event-detail.js`, `routes/payments.js` |
| [4. Estados de una inscripción](#4-estados-de-una-inscripción) | — | `registrations.status` |
| [5. Equipos: capitán y código](#5-equipos-capitán-y-código) | participantes | `utils/teams.js`, `account.js` |
| [6. Vida de un evento](#6-vida-de-un-evento) | organizador | `dashboard.js`, `routes/events.js` |
| [7. Categorías: del editor a la inscripción](#7-categorías-del-editor-a-la-inscripción) | organizador | `categorias*.js`, `utils/categories.js` |
| [8. Día del evento: entrega de kits](#8-día-del-evento-entrega-de-kits) | organizador | `inscritos.js` |
| [9. Fotos con un solo QR](#9-fotos-con-un-solo-qr) | organizador, atletas | `/fotos/:id` |
| [10. Recuperar una contraseña](#10-recuperar-una-contraseña) | admin, participante | `admin.js`, `recuperar.html` |
| [11. Compartir un enlace](#11-compartir-un-enlace) | cualquiera | `server/seo.js` |
| [12. Publicar y corregir una novedad](#12-publicar-y-corregir-una-novedad) | organizador | `dashboard.js`, `routes/posts.js` |

---

## 1. Cómo viaja una petición

Todo pasa por `server/index.js`. El orden importa: si una ruta nueva no
aparece, casi siempre es porque otra la atendió antes.

```mermaid
flowchart TD
  a["Llega una petición"] --> b["Cabeceras de seguridad<br/>(CSP, HSTS, X-Frame-Options…)"]
  b --> c{"¿Empieza por /api/?"}
  c -- "no" --> m{"¿GET o HEAD?"}
  m -- "no" --> m405["405"]
  m -- "sí" --> d{"¿Qué ruta?"}
  d -- "/fotos/:id" --> d1["Redirige al álbum"]
  d -- "/robots.txt, /sitemap.xml" --> d2["seo.js los arma"]
  d -- "/, home, events, novedades,<br/>event.html?id, post.html?id" --> d3["seo.js escribe la vista previa<br/>en el HTML"]
  d -- "cualquier otra" --> d4["static.js sirve public/"]
  c -- "sí" --> e{"¿Cambia datos<br/>y el Origin es de otro sitio?"}
  e -- "sí" --> e403["403 (CSRF)"]
  e -- "no" --> f["Lee la cookie de sesión<br/>ctx.user o null"]
  f --> g{"¿El router conoce la ruta?"}
  g -- "no" --> g404["404"]
  g -- "sí" --> h["requireAuth / requireEmpresa / requireRoot<br/>y rateLimit"]
  h --> i["Función de la ruta<br/>(server/routes/*.js)"]
  i -- "AppError (a propósito)" --> j["Responde con su mensaje y código"]
  i -- "error inesperado" --> k["500 genérico<br/>+ data/logs/errores.log"]
  i -- "todo bien" --> l["JSON"]
```

---

## 2. Crear cuenta y entrar

```mermaid
flowchart TD
  a["Alguien pulsa Inscribirme<br/>sin sesión"] --> b["/entrar?next=/eventos/N"]
  b --> c{"¿Tiene cuenta?"}
  c -- "no" --> d["register.html<br/>nombre, correo, documento, teléfono, nacimiento,<br/>género, ciudad, contraseña dos veces"]
  d --> e["Acepta términos y autorización de datos<br/>(dos casillas separadas)"]
  e --> f["POST /api/auth/register<br/>crea un participante y abre sesión"]
  c -- "sí" --> g["POST /api/auth/login"]
  f --> h["Vuelve a ?next<br/>(solo si es de este mismo sitio)"]
  g --> h
```

- El registro público **solo crea participantes**. Los organizadores los crea
  el admin desde `admin.html`.
- La sesión es una cookie de 7 días; en la base solo queda el hash del token.
- El documento es obligatorio. Las cuentas viejas sin documento no pueden
  inscribirse hasta completarlo en *Mi cuenta* (el servidor responde 409).

---

## 3. Inscribirse y pagar

El corazón del sitio. La parte delicada es `reserveSpot` en
`server/routes/payments.js`: comprueba el cupo del evento, el de la categoría
y el equipo **dentro de una transacción**, para que dos personas no se queden
con el último lugar.

```mermaid
sequenceDiagram
  autonumber
  actor P as Participante
  participant W as event.html
  participant S as Servidor (payments.js)
  participant DB as SQLite
  participant MP as Mercado Pago

  P->>W: Inscribirme
  W->>S: GET /api/auth/me y /api/account/profile
  alt sin sesión
    W-->>P: va a login.html?next=…
  else sin documento
    W-->>P: aviso con enlace a Mi cuenta
  end
  P->>W: categoría, emergencia, deslinde
  W->>S: POST /api/events/N/register
  S->>S: ¿evento publicado, futuro, inscripciones abiertas, documento?
  S->>DB: reserveSpot (transacción): cupo del evento, cupo de la categoría, equipo
  DB-->>S: inscripción en estado pending
  alt evento gratis
    S->>DB: pasa a paid al instante
    S-->>W: { free: true }
    W-->>P: payment-success.html
  else evento de pago
    S->>MP: crea la preferencia (precio, external_reference)
    MP-->>S: url de pago
    S-->>W: { url }
    W-->>P: página de pago de Mercado Pago
    P->>MP: paga (tarjeta, PSE o transferencia)
    MP->>S: aviso /api/webhooks/mercadopago (id del pago)
    S->>MP: GET del pago: ¿aprobado, en pesos, por el precio?
    S->>DB: pasa a paid y guarda paid_at
    MP-->>P: /pago/listo, que vuelve a consultar el pago
  end
```

Lo que se rechaza y con qué mensaje (todo con 409 salvo que diga otra cosa):

| Situación | Dónde se corta |
| --- | --- |
| El evento ya pasó, está cancelado o con inscripciones cerradas | `createCheckout` |
| La cuenta no tiene documento | `createCheckout` |
| Falta la categoría o el nombre del equipo (400) | `createCheckout` |
| Ya está pagado | `reserveSpot` |
| No queda cupo en el evento o en la categoría | `reserveSpot` / `checkDivisionCapacity` |
| Código de equipo inexistente (404), equipo lleno o apagado | `reserveSpot` |
| Nombre de equipo repetido en el evento | `reserveSpot` |

> **Pasarela de pago.** Mercado Pago Checkout Pro, directo a la cuenta de
> Champion (D49). El aviso y la dirección de vuelta no
> se creen: el pago siempre se consulta a la API de Mercado Pago.

---

## 4. Estados de una inscripción

Una fila por persona y evento. Un `pending` **ocupa cupo solo 30 minutos**
(`RESERVATION_WINDOW` en `server/utils/categories.js`): así un pago abandonado
no bloquea un lugar para siempre.

```mermaid
stateDiagram-v2
  state "pending (ocupa cupo)" as pendiente
  state "pending con más de 30 min (no ocupa cupo)" as vencida
  state "paid" as pagada
  state "cancelled" as cancelada
  state "paid + kit_delivered_at" as kit_entregado
  [*] --> pendiente: Inscribirme
  pendiente --> pagada: pago aprobado en Mercado Pago o evento gratis
  pendiente --> cancelada: la persona la cancela en Mi cuenta
  pendiente --> vencida: pasan 30 minutos sin pagar
  vencida --> pendiente: vuelve a intentarlo
  cancelada --> pendiente: vuelve a intentarlo
  pagada --> kit_entregado: el organizador marca Entregar
  kit_entregado --> pagada: Deshacer
  pagada --> [*]
```

- "Vencida" no es un estado guardado: es un `pending` viejo. Se calcula al
  contar cupos. Un `pending` con el pago en proceso en Mercado Pago
  (`mp_status`) no vence: guarda el cupo hasta que se apruebe o se rechace
  (D52).
- **Una pagada no se cancela desde la web**, a propósito: bajaría los ingresos
  sin que exista una devolución. Las devoluciones se hacen a mano en la
  pasarela.
- Reintentar reutiliza la misma fila: vuelve a `pending` con la hora de ahora.

---

## 5. Equipos: capitán y código

**El capitán paga el equipo completo** (D67). Cada integrante tiene su
inscripción con sus datos, pero no paga: pide entrar con el código y el capitán
lo acepta.

```mermaid
sequenceDiagram
  autonumber
  actor C as Capitán
  actor A as Compañero
  participant W as Web
  participant S as Servidor

  C->>W: categoría por equipos, Crear equipo, nombre
  W->>S: POST /register con team_action crear
  S->>S: crea la sala (tabla teams) con código de 6 caracteres
  S-->>C: paga el equipo completo y ocupa todos sus cupos
  C->>W: Mi cuenta, Invitar
  W-->>C: mensaje con /eventos/N?equipo=CODIGO
  C-->>A: lo manda por WhatsApp
  A->>W: abre el enlace
  W->>S: GET /api/events/N/teams/CODIGO
  S-->>W: nombre del equipo, cuántos van, nombre de pila del capitán
  W-->>A: "Te invitaron a …" con el código ya puesto
  A->>W: emergencia, deslinde
  W->>S: POST /register con team_action unirme
  S->>S: ¿el capitán pagó y hay lugar? Guarda la solicitud (team_requests)
  S-->>C: correo: alguien pidió entrar
  C->>W: Mi cuenta, Aceptar
  W->>S: POST /api/account/solicitudes/N/aceptar
  S->>S: crea la inscripción sin cobro, con la categoría y el nombre del equipo
  S-->>A: correo de inscripción confirmada
```

```mermaid
stateDiagram-v2
  state "esperando el pago del capitán" as espera
  state "activo (admite gente)" as activo
  state "lleno (no admite más)" as lleno
  state "apagado (el nombre queda libre)" as apagado
  state "cancelado (se cae el equipo)" as cancelado
  [*] --> espera: el capitán crea el equipo
  espera --> activo: el capitán paga
  espera --> apagado: venció la reserva
  activo --> lleno: el capitán acepta hasta completar N
  activo --> cancelado: devolución al capitán
  lleno --> cancelado: devolución al capitán
```

Después de inscribirse, el equipo no cambia (D50): nadie cambia el nombre,
se sale ni se cambia de equipo. El capitán corrige el nombre solo mientras su
pago sigue pendiente, al reintentar la inscripción.

- "Activo" se calcula: integrantes pagados o con pago a medias de menos de 30
  minutos. No hay columna.
- El cupo de una categoría por equipos **cuenta equipos, no personas**.
- La composición ("3 hombres y 2 mujeres") **solo avisa**: la sala dice qué
  falta y la lista de inscritos marca los equipos que no cuadran. No bloquea a
  nadie (decisión del cliente).

---

## 6. Vida de un evento

```mermaid
stateDiagram-v2
  state "Anunciado — Inscripciones muy pronto, puede decir Hora por confirmar" as anunciado
  state "Inscripciones abiertas" as abierto
  state "Cupo lleno" as lleno
  state "Realizado — sale en Eventos realizados" as realizado
  state "Cancelado — fuera de los listados" as cancelado
  [*] --> anunciado: Nuevo evento con inscripciones cerradas
  [*] --> abierto: Nuevo evento con inscripciones abiertas
  anunciado --> abierto: Editar evento, marcar Inscripciones abiertas
  abierto --> lleno: pagados igual al cupo
  lleno --> abierto: se libera un lugar
  abierto --> realizado: pasa la fecha
  lleno --> realizado: pasa la fecha
  anunciado --> cancelado: Cancelar evento
  abierto --> cancelado: Cancelar evento
  cancelado --> abierto: Reactivar
  realizado --> realizado: se agrega el álbum de fotos
```

| En la base | Qué significa | Lo que se ve |
| --- | --- | --- |
| `registration_open = 0` | Anunciado, sin inscripciones | "Inscripciones muy pronto", sin precio ni cupos; el servidor responde 409. |
| `time_confirmed = 0` | Sin hora | "Hora por confirmar". |
| `status = 'cancelled'` | Cancelado | Sale de los listados y no admite inscripciones. |
| `starts_at` en el pasado | Realizado | Pasa a *Eventos realizados*; no se puede pagar. |
| `photos_url` | Tiene álbum | Botón "Ver y descargar fotos" y QR en el panel. |

12 Horas Running está hoy en **anunciado**: ya tiene hora (7:00 p. m. a 7:00
a. m.), falta lugar y precio.

---

## 7. Categorías: del editor a la inscripción

Cada organizador tiene **un documento JSON** con todas sus categorías y a qué
evento va cada una. Se guarda entero cada vez.

```mermaid
flowchart TD
  subgraph navegador["Panel del organizador (/panel#categorias)"]
    ed["Editor: plantillas, generador,<br/>subcategorías, composición"]
    tab["Tablero Asignar a eventos<br/>(arrastrar o elegir)"]
    store["categorias-store.js<br/>normaliza y guarda solo"]
    ed --> store
    tab --> store
  end

  store -- "0,5 s después del cambio<br/>PUT /api/organizer/categories" --> norm
  norm["server/utils/categories.js<br/>vuelve a normalizar con los mismos topes<br/>y quita eventos ajenos"]
  norm --> doc[("organizer_categories<br/>un JSON por organizador")]

  doc --> div["eventDivisions(evento)<br/>categorías del evento + cupos tomados"]
  div --> det["GET /api/events/N<br/>selector de categoría en event.html"]
  det --> aviso["Aviso si la rama o la edad<br/>no le corresponden (no bloquea)"]
  det --> reserva["POST /register<br/>reserveSpot revisa el cupo de la categoría"]
  reserva --> copia["La inscripción guarda una copia del nombre<br/>(division_label)"]
  div --> lista["inscritos.html<br/>resumen por categoría, equipos que no cuadran"]
```

**Ojo, dos archivos gemelos.** `public/js/categorias-store.js` y
`server/utils/categories.js` normalizan igual (topes de texto, cupos,
edades). Si se cambia uno, se cambia el otro.

Como cada inscripción guarda una copia del nombre de su categoría, renombrar o
borrar una categoría **no** cambia lo que dice la lista de quienes ya se
inscribieron.

---

## 8. Día del evento: entrega de kits

```mermaid
flowchart TD
  a["/inscritos/N<br/>en la mesa de entrega"] --> b["Llega el atleta"]
  b --> c["Buscar: nombre, documento, equipo,<br/>correo o teléfono (sin tildes ni mayúsculas)"]
  c --> d{"¿Está pagado?"}
  d -- "no" --> e["La columna Kit dice —<br/>se resuelve a mano"]
  d -- "sí" --> f["Entregar"]
  f --> g["POST /api/events/N/registrations/R/kit<br/>guarda kit_delivered_at"]
  g --> h["Entregado · 7:42 a. m.<br/>contador Kits entregados X de Y"]
  h --> i["El buscador se limpia<br/>para el siguiente"]
  i --> b
  h -. "si fue un error" .-> j["Deshacer"]
```

La lista también resume las tallas de quienes pagaron (la de su cuenta, para encargar camisetas), categorías
y equipos. El CSV trae la hora de entrega de cada kit.

---

## 9. Fotos con un solo QR

```mermaid
flowchart LR
  a["Organizador sube las fotos<br/>a Google Fotos o Drive"] --> b["Editar evento:<br/>pega el enlace del álbum"]
  b --> c["Aparece el QR<br/>(SVG para imprimir, PNG para compartir)"]
  c --> d["El QR apunta a<br/>/fotos/N"]
  e["Atleta escanea"] --> d
  d --> f{"¿Evento con álbum?"}
  f -- "sí" --> g["Redirige al álbum"]
  f -- "no" --> h["Página del evento"]
  f -- "no existe o cancelado" --> i["Lista de eventos"]
```

Como el QR apunta a `/fotos/N` y no al álbum, **se puede cambiar el álbum sin
reimprimir el QR**.

---

## 10. Recuperar una contraseña

La persona lo pide sola y le llega por correo (D41). El admin puede generar
el mismo enlace a mano, de respaldo.

```mermaid
sequenceDiagram
  autonumber
  actor P as Persona
  participant W as /recuperar
  participant S as Servidor
  participant B as Brevo
  P->>W: escribe su correo
  W->>S: POST /api/auth/forgot-password
  S-->>W: siempre el mismo mensaje (exista o no la cuenta)
  S->>S: si existe: enlace nuevo (vence en 1 hora, sirve una vez)
  S->>B: correo con el enlace (sin esperar la respuesta)
  B-->>P: "Crea tu nueva contraseña de Champion Sport Events"
  P->>W: abre /recuperar?token=… y escribe la nueva
  W->>S: POST /api/auth/reset-password
  S->>S: guarda la contraseña y cierra todas sus sesiones
  S-->>P: entra con la nueva
```

Respaldo: `/admin` > Cuentas > **Enlace de acceso** da el mismo enlace para
pasarlo por chat.

---

## 11. Compartir un enlace

WhatsApp, Instagram y Google leen el HTML sin ejecutar JavaScript. Por eso el
servidor escribe en la página el título, la fecha, el lugar y la foto antes de
mandarla.

```mermaid
sequenceDiagram
  participant WA as WhatsApp
  participant S as Servidor (seo.js)
  participant DB as SQLite
  WA->>S: GET /eventos/N
  S->>DB: título, fecha, lugar, descripción, foto
  S-->>WA: event.html con title y etiquetas og: ya escritas
  Note over WA: Muestra la tarjeta con título, fecha y foto
```

- Sin foto propia sale el ícono de la marca (`images/icono-512.png`).
- Las direcciones salen de `APP_URL`: en producción tiene que ser el dominio
  real o la vista previa apunta a localhost.
- WhatsApp guarda la vista previa un tiempo: si se cambia la foto de un evento
  ya compartido, puede tardar en verse.

---

## 12. Publicar y corregir una novedad

```mermaid
flowchart LR
  a["Panel, pestaña Novedades"] --> b["Título, resumen, imagen, contenido"]
  b --> c["Publicar<br/>POST /api/posts"]
  c --> d["Sale en novedades.html<br/>y en el sitemap"]
  d --> e["Editar en la tabla<br/>(mismo formulario)"]
  e --> f["PUT /api/posts/N"]
  d --> g["Borrar (pide confirmación)<br/>DELETE /api/posts/N"]
```

Solo quien la publicó la corrige o la borra. La imagen puede ser un enlace
`https://` o una foto propia del sitio (`images/...`).

Un **aviso** de la galería (como el de 12 Horas Running) es una novedad más, con
etiqueta, evento y fecha para esconderse (D73). Solo un video propio sigue en
`public/js/avisos.js`, y cambiarlo es un despliegue.

## El reparto con un organizador de afuera

```mermaid
sequenceDiagram
  participant O as Organizador
  participant W as Web
  participant M as Mercado Pago
  participant A as Atleta
  O->>W: Panel > Cobros > Conectar Mercado Pago
  W->>M: Lo manda a autorizar (state y PKCE)
  M->>W: Vuelve con un código de un solo uso
  W->>M: Cambia el código por el permiso y lo guarda cifrado
  A->>W: Se inscribe
  W->>M: Abre el cobro en la cuenta del organizador, con marketplace_fee
  A->>M: Paga
  M->>O: Le cae la plata, menos la tarifa y la comisión
  M->>W: Avisa. La web consulta el pago y confirma la inscripción
```

La comisión es por atleta y no toca la póliza ni las camisetas. Un pago solo vale si entró
a la cuenta de quien organiza ese evento (`collector_id`). Los eventos de Champion se
cobran como siempre, sin comisión.
