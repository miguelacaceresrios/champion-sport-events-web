# Guía de cambios

Para cuando alguien pide un cambio. Hay muchas piezas que se tocan entre sí:
un cambio "pequeño" en una página puede mover otras cinco. Esta guía dice
dónde vive cada cosa, con qué choca y qué revisar antes de entregar.

1. [Recibir el pedido](#1-recibir-el-pedido)
2. [Zonas del sistema](#2-zonas-del-sistema)
3. [Puntos de choque](#3-puntos-de-choque)
4. [Si piden… se toca…](#4-si-piden-se-toca)
5. [Lista de chequeo antes de entregar](#5-lista-de-chequeo-antes-de-entregar)
6. [Cuando un pedido choca con lo acordado](#6-cuando-un-pedido-choca-con-lo-acordado)

---

## 1. Recibir el pedido

```mermaid
flowchart TD
  a["Llega un pedido"] --> b["Anotarlo con la plantilla"]
  b --> c{"¿Contradice algo ya<br/>acordado?"}
  c -- "sí" --> d["Hablarlo antes de programar:<br/>qué se decidió, por qué y qué implica cambiarlo"]
  d --> e{"¿Se cambia?"}
  e -- "no" --> z["Se queda como está"]
  e -- "sí" --> f["Anotar la decisión nueva<br/>y marcar la vieja como reemplazada"]
  c -- "no" --> g{"¿Ya está en los pendientes?"}
  f --> g
  g -- "sí" --> h["Usar su prioridad"]
  g -- "no" --> i["Darle prioridad S, A, B o C"]
  h --> j["Ubicar la zona (sección 2)<br/>y sus choques (sección 3)"]
  i --> j
  j --> k["Hacer el cambio"]
  k --> l["Lista de chequeo (sección 5)"]
  l --> m["Entregar y actualizar la documentación"]
```

Plantilla para anotar cada pedido (en el chat, en un issue o en una nota):

```text
Pedido:        (lo que dijo, con sus palabras)
Dónde:         (página o pantalla; una captura ayuda)
Para quién:    participante / organizador / admin / todos
¿Choca?:       (decisión acordada que contradice, o "no")
Zona:          (sección 2)
Prioridad:     S / A / B / C
Hecho cuando:  (cómo sabemos que quedó bien)
```

Reglas que ahorran choques:

- **Un cambio, una zona.** Si un pedido toca dos zonas, se parte en dos
  cambios. Es más fácil de revisar y de deshacer.
- **Primero preguntar, después programar** cuando el pedido es vago ("que se
  vea más bonito", "que sea más fácil"). Una captura con lo que no gusta
  ahorra una vuelta entera.
- **Solo contenido real.** Nada de fechas, precios, horarios ni textos
  inventados para "rellenar": si falta un dato, la web dice "por confirmar".

---

## 2. Zonas del sistema

Cada zona tiene sus archivos propios. En el centro está lo que **todas
comparten**: cualquier cambio ahí se nota en todo el sitio.

```mermaid
flowchart TB
  subgraph zonas_a[" "]
    direction LR
    z1["Sitio público<br/>inicio, eventos, novedades"]
    z10["Compartir y buscadores"]
    z2["Cuentas<br/>login, registro, contraseña"]
    z9["Admin"]
  end

  subgraph comun["Compartido por todo: tocarlo se nota en todo el sitio"]
    direction LR
    css["css/01 … 16<br/>(se cargan en orden)"]
    common["events-common.js<br/>(10 páginas)"]
    marco["public/partes/<br/>cabeza, encabezado, pie"]
    nav["nav.js · theme.js · api.js"]
    db["server/db.js"]
  end

  subgraph zonas_b["Zonas que se tocan entre sí"]
    direction LR
    z3["Inscripción y pago"]
    z4["Equipos"]
    z5["Categorías"]
    z6["Panel del organizador"]
    z7["Inscritos y día del evento"]
    z8["Mi cuenta"]
  end

  zonas_a --- comun
  comun --- zonas_b
  z1 --- z10
  z3 --- z4
  z3 --- z5
  z4 --- z5
  z5 --- z6
  z5 --- z7
  z4 --- z7
  z4 --- z8
  z3 --- z8
```

Las líneas entre zonas son **choques conocidos**: tocar una suele obligar a
revisar la otra. Todas las zonas usan lo compartido del medio.

| Zona | Páginas | Frontend | Servidor | Datos |
| --- | --- | --- | --- | --- |
| Sitio público | `home`, `events`, `event` (detalle), `novedades`, `post` | `home.js`, `events.js`, `event-detail.js`, `novedades.js`, `avisos.js`, `post-detail.js`, `patrocinadores.js` | `routes/events.js`, `routes/posts.js`, `routes/patrocinadores.js` | `events`, `posts`, `patrocinadores` |
| Cuentas | `login`, `register`, `recuperar` | `auth.js`, `reset.js`, `password-toggle.js` | `routes/auth.js`, `utils/session.js`, `utils/hash.js`, `utils/validate.js` | `users`, `sessions`, `password_resets` |
| Inscripción y pago | `event`, `payment-*` | `event-detail.js` (formulario), `pago.js` (vuelta de Mercado Pago) | `routes/payments.js`, `utils/mercadopago.js`, `utils/avisos.js` | `registrations` |
| Equipos | `event`, `account`, `inscritos` | `event-detail.js`, `account.js`, `inscritos.js` | `utils/teams.js`, `routes/payments.js` | `teams`, `registrations.team_id` |
| Categorías | `dashboard#categorias`, `event` | `categorias.js`, `categorias-store.js`, `event-detail.js` | `utils/categories.js`, `routes/categories.js` | `organizer_categories` |
| Panel del organizador | `dashboard` | `dashboard.js`, `pasos-evento.js` (Nuevo evento por pasos), `patrocinadores-panel.js` | `routes/events.js`, `routes/posts.js`, `routes/patrocinadores.js` | `events`, `posts`, `patrocinadores` |
| Inscritos y día del evento | `inscritos` | `inscritos.js` | `routes/events.js` (lista, CSV, kits, QR) | `registrations` |
| Quejas y reclamos | `quejas`, `dashboard` | `quejas.js`, `quejas-panel.js` | `routes/quejas.js`, `utils/avisos.js` | `quejas` |
| Organizadores e interesados | `organizadores`, `dashboard` | `organizadores.js`, `interesados-panel.js` | `routes/interesados.js`, `utils/avisos.js` | `interesados` |
| Visitas | `admin` | `nav.js` (la cuenta), `admin.js` | `routes/visitas.js` | `visitas` |
| Inscripciones a mano | `inscritos` | `inscripcion-manual.js` | `routes/inscritos.js` | `registrations` |
| Mi cuenta | `account` | `account.js` | `routes/payments.js`, `routes/auth.js` | `users`, `registrations` |
| Admin | `admin` | `admin.js`, `charts.js` | `routes/admin.js` | todas |
| Compartir y buscadores | (todas las públicas) | — | `server/seo.js` | `events`, `posts` |

El detalle de cada proceso, con diagrama, está en [flujos.md](flujos.md).

---

## 3. Puntos de choque

Lo que se rompe sin avisar. Revisar esta lista antes de tocar algo.

| # | Qué | Qué pasa si se olvida | Cómo evitarlo |
| --- | --- | --- | --- |
| 1 | **Los estilos son 16 archivos que se cargan en orden** (`public/css/01-base.css` … `16-celular.css`). Hay clases que usan muchas páginas (`.btn`, `.field`, `.table--card`, `.summary-chip`, `.section`, `.tab`…), y con el mismo selector gana el archivo que va después. Todas las reglas de celular están en `16-celular.css`, al final. | Se arregla una página y se desacomoda otra; una regla nueva "no hace nada" porque otra posterior le gana. | Buscar la clase en todo `public/` antes de cambiarla. Para algo de una sola pantalla, una clase nueva con prefijo (`.kit-`, `.cat-`, `.reg-`) en el archivo de su zona. Lo de celular, en `16-celular.css`. |
| 2 | **`events-common.js`** lo cargan 10 páginas: fechas, precios, tarjetas de evento, nombres de disciplinas, avisos de categoría. | Cambiar cómo se escribe una fecha la cambia en inicio, eventos, detalle, Mi cuenta, panel, inscritos y admin. | Si el cambio es para una sola página, hacerlo en el script de esa página. |
| 3 | **Partes compartidas:** la cabeza (letras, iconos, tema y los 16 CSS), el encabezado y el pie viven una sola vez en `public/partes/`; cada página tiene una marca (`<!-- parte: pie -->`) y el servidor la reemplaza (`server/paginas.js`). | Un cambio ahí se ve en las 17 páginas a la vez. Abierta con Live Server (sin el servidor), la página sale sin ellas. | Cambiar la parte, no las páginas. Mirar el sitio en `localhost:3000`. Los enlaces que dependen del rol los pone `nav.js`. |
| 4 | **Todos los scripts comparten el mismo espacio de nombres.** | Dos `const` con el mismo nombre en scripts de la misma página la rompen entera (consola: "already been declared"). | Antes de crear una función o constante de nivel superior, buscar el nombre en `public/js`. |
| 5 | **Categorías gemelas:** `public/js/categorias-store.js` y `server/utils/categories.js` normalizan igual. | Un tope cambiado en uno solo: el editor muestra una cosa y el servidor guarda otra. | Cambiar los dos en el mismo cambio. |
| 6 | **`reserveSpot`** en `routes/payments.js` es la única puerta de una inscripción (cupo, categoría y equipo en una transacción). | Una regla puesta antes o fuera de la transacción deja colarse a dos personas por el último lugar. | Toda regla nueva de quién entra va ahí adentro. |
| 7 | **Copias al inscribirse:** cada inscripción guarda el nombre de su categoría (`division_label`) y de su equipo (`team_name`). | Renombrar una categoría no cambia a los ya inscritos (a propósito). | Si piden "cambiar el nombre para todos", hay que actualizar también las inscripciones. |
| 8 | **Dos formatos de fecha** en la base: `toISOString()` y `datetime('now')`. | Comparaciones que dan resultados raros. | Ver [base-de-datos.md](base-de-datos.md#lo-que-es-propio-de-sqlite). |
| 9 | **Las pruebas buscan ids y algunos textos** (`#register-btn`, `#post-title`, el texto "Entregado"…). | El sitio funciona pero la prueba falla, o al revés. | Cambiar la prueba en el mismo cambio que el id o el texto. |
| 10 | **Sellado de CSS y JS** (`?v=<hash>`). | Los navegadores siguen con la versión vieja hasta una hora; CI en rojo. | `npm run assets:stamp` después de tocar `public/css` o `public/js`. |
| 11 | **CSP estricta**: nada de `<script>` en línea ni `style="…"` en el HTML. | El navegador lo bloquea sin error visible en la página. | Estilos dinámicos con `el.style.x = …`; scripts en archivos. |
| 12 | **Nada de `innerHTML` con datos.** | `security:smoke` falla (riesgo de XSS). | `createElement` + `textContent`. |
| 13 | **Límites por IP en memoria.** | Al probar mucho seguido sale 429 y las pruebas dicen "INCONCLUSA". | Reiniciar el servidor antes de cada suite. |
| 14 | **`APP_URL`** arma las direcciones absolutas. | Vista previa en WhatsApp y sitemap apuntando a localhost. | En producción, el dominio real con `https://`. |
| 15 | **Zonas privadas** (`PRIVADOS` en `server/static.js`): las páginas con cuenta y los scripts que solo usan ellas. | Un script nuevo en `dashboard.html` (u otra privada) queda a la vista de cualquiera; uno que también use una página pública, si se cierra, la rompe. | Agregar a `PRIVADOS` los scripts que solo cargan páginas privadas. `security:smoke` (Zonas privadas) avisa si falta uno. |
| 16 | **Solo se sirven las extensiones de `MIME_TYPES`** (`server/static.js`). | Un archivo nuevo de otro tipo (`.gif`, `.avif`, `.pdf`) en `public/` responde 404. | Agregar su tipo a `MIME_TYPES` antes de usarlo. |

---

## 4. Si piden… se toca…

| Si piden… | Se toca | Ojo con | Probar |
| --- | --- | --- | --- |
| Cambiar un texto o un botón | El `.html` de la página o el `.js` que lo pinta (muchos textos se arman en JS: buscar el texto en todo `public/`). | Pruebas que buscan ese texto (#9). | `ui:smoke` |
| Colores, letra, espacios | `css/01-base.css` (variables en `:root` y su versión oscura) y el archivo de la zona; lo de celular en `16-celular.css`. | Todas las páginas (#1). | Claro, oscuro y celular 320–390 px. |
| El menú o el pie | `public/partes/encabezado.html` o `pie.html`; los enlaces según el rol, en `nav.js`. | #3. | `security:smoke` (Partes compartidas). |
| Algo del inicio | `home.html`, `home.js`. | El hero es el de la marca y no habla de eventos (D02). | `ui:smoke` (Inicio). |
| Un dato nuevo del evento (distancia, recorrido…) | `db.js` (`ensureColumn`), `routes/events.js` (`parseEventBody`, INSERT y UPDATE), `dashboard.html` + `dashboard.js` (formulario, editar, vista previa; el campo va dentro del `.paso` que le toque, y si es obligatorio `pasos-evento.js` ya lo frena), `event-detail.js` o `events-common.js` (mostrarlo), `seo.js` si va al compartir. | Documentar en `base-de-datos.md` y `api.md`. | Las dos suites. |
| Una pregunta nueva al inscribirse | `db.js`, `validate.js` (`parseRegistrationForm`), `payments.js` (INSERT y UPDATE de la inscripción), `event.html` + `event-detail.js`, `inscritos.js` y el CSV (`routes/events.js`). | Si es un dato personal o de salud: textos legales y quién lo ve. | `security:smoke` (Cuestionario), `ui:smoke`. |
| Quién puede entrar, cupos, edades | `reserveSpot` en `payments.js`, `eventDivisions` en `utils/categories.js`, `ACTIVA` en `utils/teams.js`. El último día para inscribirse, en `createCheckout` (`payments.js`) y `inscripcionesCerradas` (`utils/fechas.js` y `events-common.js`). | #6. Decisión vigente: composición, rama y edad **avisan, no bloquean**. Cerradas las inscripciones, el código de un equipo ya pago sigue sirviendo. | `security:smoke` (Categorías, Equipos). |
| Categorías y subcategorías | `categorias.js`, `categorias-store.js` y `utils/categories.js`. | #5 y #7. | `ui:smoke` (Categorias). |
| Equipos | `utils/teams.js`, `payments.js`, `account.js` (sala), `event-detail.js` (crear o unirse), `inscritos.js`. | Cada atleta paga lo suyo: el equipo solo agrupa. | `security:smoke` (Equipos). |
| La lista de inscritos o el CSV | `routes/events.js` (`listRegistrants`, `registrantsCsv`), `inscritos.js`. | Datos sensibles: solo el organizador del evento y el admin. | `security:smoke` (Inscritos). |
| Precios o moneda | `config.js` (`CURRENCY`), `events-common.js` (`formatPrice`, `ZERO_DECIMAL_DISPLAY`), `payments.js`. | Los precios se guardan en centavos. | Las dos suites. |
| Cambiar la pasarela de pago | `payments.js` (`createCheckout` y el webhook), `utils/mercadopago.js`, `config.js`, `.env`, `payment-success.html`, `pago.js`. | La CSP si la pasarela carga su propio script; la prueba que simula el webhook. | Las dos suites + un pago real de prueba. |
| Mandar correos | No existe todavía: módulo nuevo + proveedor + `.env`. | Recuperar contraseña ([flujos.md §10](flujos.md#10-recuperar-una-contraseña)) ya está listo para usarlo. | — |
| Una página nueva | Copiar una existente: su `<head>` propio (título y descripción) con `<!-- parte: cabeza -->`, las marcas de encabezado y pie, `api.js` y `nav.js` y su propio script; `assets:stamp`; `seo.js` (`robots.txt` si es privada, sitemap si es pública); si es privada, ella y su script en `PRIVADOS` de `server/static.js`; `nav.js` si va en el menú. | #3, #10, #11, #15. | `ui:smoke` (Movil), `security:smoke` (Zonas privadas). |
| Roles o permisos | `middleware/requireAuth.js`, `nav.js`, `loadManagedEvent` en `routes/events.js`, `PRIVADOS` en `server/static.js`. En el Panel el admin actúa como la organización: `organizacionDe` (`utils/organizacion.js`). | Documentar en [mapa.md](mapa.md#roles-y-permisos). | `security:smoke` (Control de acceso). |
| Lo que sale al compartir un enlace | `server/seo.js`. | #14; WhatsApp guarda la vista previa un tiempo. | `security:smoke` (Vista previa). |
| Novedades o avisos | Lo hace la organización en Panel → Novedades: etiqueta, evento, fecha para esconderse y Poner primero (D73). Un video propio, en `public/js/avisos.js`. | Solo el video es un despliegue. | `ui:smoke` (Novedades). |
| Patrocinadores | Lo hace la organización en Panel → Patrocinadores. En el código: `routes/patrocinadores.js`, `patrocinadores-panel.js`, `patrocinadores.js`. | Sus logos cargan al acercarse. Son de la web: no se conectan con un evento (D78). | Las dos suites (Patrocinadores). |
| Una red o el enlace de contacto | Lo hace el admin en Admin → Ajustes. Un enlace nuevo en una página: `{{red:clave}}` y su fila en `DATOS_REDES` (`utils/ajustes.js`). | Se reemplaza en `server/paginas.js`, también en el pie. | `security:smoke` (Ajustes). |
| Textos legales | `privacidad.html`, `terminos.html`, deslinde en `event.html`. | Que lo revise un abogado. | — |
| Imágenes | `public/images/` (WebP), original en `media-original/`. | Evento y novedad aceptan `https://` o `images/...`. | Mirar en celular. |

---

## 5. Lista de chequeo antes de entregar

```text
[ ] node --check en cada .js tocado (no hay compilación que lo avise)
[ ] npm run assets:stamp si se tocó public/css o public/js
[ ] Reiniciar el servidor y npm run security:smoke
[ ] Reiniciar el servidor y npm run ui:smoke
[ ] Mirarlo en claro, en oscuro y en celular (320–390 px, sin scroll de lado)
[ ] Probarlo con el rol que lo va a usar (participante, organizador, admin)
[ ] Documentación al día:
      api.md            si cambió o se agregó una ruta
      base-de-datos.md  si cambió una tabla o columna
      flujos.md         si cambió cómo funciona un proceso
      registro interno  decisiones con el cliente y pendientes
[ ] Commit con un mensaje que diga qué cambió y por qué
```

---

## 6. Cuando un pedido choca con lo acordado

Pasa seguido: algo que se pidió hace dos semanas y algo que se pide hoy no
pueden ser los dos ciertos. Antes de programar:

1. **Buscar la decisión** en el registro interno: qué se acordó,
   cuándo y por qué.
2. **Mostrar cómo funciona hoy**, con el diagrama de [flujos.md](flujos.md)
   o una captura. Muchas veces el choque es un malentendido.
3. **Dar las opciones con su costo:**
   - dejarlo como está;
   - cambiarlo (qué más se mueve, según la sección 3 y 4 de esta guía);
   - dejarlo para después (va a los pendientes con su
     prioridad).
4. **Anotar lo que se elija** en el registro interno, con fecha.
   Si reemplaza una decisión vieja, marcarla como reemplazada en vez de
   borrarla: así se sabe por qué se cambió.
