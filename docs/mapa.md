# Mapa del sistema

La vista desde arriba: qué piezas hay, qué páginas existen, quién entra a
cada una y qué parte del servidor atiende cada cosa. Para el detalle de cada
proceso paso a paso está [flujos.md](flujos.md); para saber qué tocar cuando
piden un cambio, [guia-de-cambios.md](guia-de-cambios.md).

> Los diagramas están en Mermaid. GitHub los dibuja solos. En VS Code hace
> falta la extensión **Markdown Preview Mermaid Support**
> (`bierner.markdown-mermaid`); el proyecto ya la recomienda al abrirlo.

## Las piezas

Un solo servidor Node.js atiende todo: las páginas, la API y unas pocas rutas
especiales. No hay frameworks ni paso de compilación: lo que está en
`public/` es exactamente lo que recibe el navegador.

```mermaid
flowchart LR
  nav["Navegador<br/>(17 páginas HTML + JS)"]
  wa["WhatsApp, Google<br/>(no ejecutan JS)"]

  subgraph srv["Servidor Node.js — server/index.js"]
    direction TB
    seg["Cabeceras de seguridad<br/>CSRF y sesión"]
    api["/api/* → router.js → routes/*.js"]
    fotos["/fotos/:id → álbum"]
    rut["rutas.js<br/>/eventos/12 → event.html<br/>(las viejas redirigen)"]
    seo["seo.js<br/>vista previa, robots, sitemap"]
    est["static.js → public/"]
    seg --> api
    seg --> fotos
    seg --> rut
    rut --> seo
    rut --> est
  end

  db[("SQLite<br/>data/champion.sqlite")]
  log[["data/logs/errores.log"]]
  mp["Mercado Pago<br/>Checkout Pro y avisos"]
  album["Álbum de fotos externo<br/>(Google Fotos, Drive)"]

  nav --> seg
  wa --> seg
  api --> db
  seo --> db
  fotos --> db
  api -- "crea el cobro y consulta el pago" --> mp
  mp -- "aviso: hubo un pago" --> api
  fotos -. "redirige" .-> album
  api -. "errores inesperados" .-> log
```

| Pieza | Archivo | Qué hace |
| --- | --- | --- |
| Entrada | `server/index.js` | Cabeceras, CSRF, sesión, decide a dónde va cada petición. |
| Direcciones | `server/rutas.js` | Qué dirección sin ".html" sirve cada página (`/eventos/12` → `event.html`) y a dónde redirige cada dirección vieja. |
| Router | `server/router.js` | Une cada ruta `/api/...` con su función. |
| Rutas | `server/routes/*.js` | Una por área: `auth`, `events`, `payments`, `categories`, `posts`, `admin`. |
| Reglas compartidas | `server/utils/*.js` | Sesiones, validación, categorías, equipos, CSV, límites, errores. |
| Base | `server/db.js` | Tablas y columnas nuevas (`ensureColumn`). |
| Vista previa | `server/seo.js` | Lo que ven WhatsApp y Google de cada evento. |
| Páginas | `public/*.html` + `public/js/*.js` | Un script por página más los compartidos. |
| Estilos | `public/css/01-base.css` … `16-celular.css` | 16 archivos por zona que se cargan en orden; los colores del tema claro y del oscuro están en `01-base.css`. |
| Letras | `public/fonts/` | Anton, Nunito y Oswald servidas desde el sitio (D37); se declaran en `01-base.css`. |
| Partes compartidas | `public/partes/` + `server/paginas.js` | Cabeza, encabezado y pie, una sola vez; el servidor los pone en cada página. |

## Las páginas y quién entra

```mermaid
flowchart TB
  subgraph pub["Público (sin cuenta)"]
    home["/<br/>Inicio"]
    events["/eventos<br/>Eventos"]
    event["/eventos/N<br/>Detalle e inscripción"]
    nov["/novedades<br/>Avisos y noticias"]
    post["/novedades/N<br/>Noticia"]
    legal["/privacidad<br/>/terminos"]
  end

  subgraph acc["Entrar"]
    login["/entrar"]
    reg["/registro"]
    rec["/recuperar<br/>(enlace por correo)"]
  end

  subgraph cli["Participante"]
    cuenta["/mi-cuenta<br/>Mi cuenta"]
    ok["/pago/listo<br/>/pago/cancelado"]
  end

  subgraph org["Organizador"]
    panel["/panel<br/>Panel"]
    ins["/inscritos/N<br/>Lista de un evento"]
  end

  subgraph adm["Admin"]
    admin["/admin"]
  end

  home --> events --> event
  home --> event
  nov --> post
  event -- "Inscribirme sin sesión" --> login
  login <--> reg
  login -- "vuelve a donde estaba (?next=)" --> event
  event -- "paga" --> ok --> cuenta
  panel --> ins
  admin --> ins
  admin -. "también puede usar" .-> panel
```

El menú (`public/js/nav.js`) muestra **Panel** a organizadores y admin,
**Admin** solo al admin y **Mi cuenta** a todo el que tenga sesión. El
servidor hace lo mismo con las páginas: Mi cuenta, el panel, los inscritos y
el admin (y los scripts que solo usan ellas) no salen para quien no le tocan
(`PRIVADOS` en `server/static.js`).

### Las direcciones

Las páginas se piden sin ".html", como en las webs grandes:
`/eventos/12` y no `/event.html?id=12` (desde el 28 de octubre). La única
lista está en `server/rutas.js`; de ahí la leen el servidor, la vista previa
para compartir y el sitemap. Las direcciones viejas redirigen para siempre
(301) a las nuevas, con el resto de la consulta (`?equipo=…`), así que los
enlaces que ya circulan siguen sirviendo. Como hay direcciones de dos
niveles, la cabeza de cada página lleva `<base href="/">`: `css/…`,
`js/…`, `images/…` y `api/…` se buscan siempre desde la raíz. Las
páginas de detalle leen su id de la dirección con `idDeLaRuta()`
(`public/js/api.js`).

| Dirección | Página | Script | Lo que hace |
| --- | --- | --- | --- |
| `/` | `home.html` | `home.js` | Hero de la marca (no habla de ningún evento); la próxima carrera en grande (D89) y, si hay más por venir, un carrusel; cómo funciona (tres pasos a la vista, sin botones), y una franja que lleva a Organizadores. Los realizados están en Eventos. |
| `/organizadores` | `organizadores.html` | `organizadores.js` | Para quien quiere montar su evento (D89): cinco pasos con pantallas reales (`images/organizadores/`, con una carrera de ejemplo), qué pone cada uno, por dónde pasa la plata y el formulario, que llega a Panel > Interesados. |
| `/eventos` | `events.html` | `carriles.js`, `events.js` | Lo que hicimos y lo que viene (D89): hasta cuatro realizados y el próximo en grande; debajo, los demás por venir, con filtro por disciplina, y los realizados que no caben arriba. |
| `/eventos/N` | `event.html` | `event-detail.js` | Detalle, formulario de inscripción, equipos (crear o unirse con código), fotos. |
| `/novedades`, `/novedades/N` | `novedades.html`, `post.html` | `novedades.js`, `avisos.js`, `post-detail.js` | Fichas de avisos y noticias (imagen y texto a la vista); noticia completa. |
| `/patrocinadores/N/logo`, `/patrocinadores/N/ir` | — | `patrocinadores.js` | El logo y el clic que cuenta y lleva a su enlace. La franja sale en la portada. |
| `/quejas` | `quejas.html` | `quejas.js` | Radicar una petición, queja o reclamo y consultar cómo va. |
| `/entrar`, `/registro` | `login.html`, `register.html` | `auth.js`, `password-toggle.js` | Entrar y crear cuenta. |
| `/recuperar` | `recuperar.html` | `reset.js` | Sin enlace: pedirlo por correo ("Olvidé mi contraseña"). Con el enlace: la contraseña nueva. |
| `/mi-cuenta` | `account.html` | `account.js` | Inscripciones, sala del equipo (código para invitar; después de inscribirse no cambia), datos personales, contraseña. |
| `/panel` | `dashboard.html` | `dashboard.js`, `pasos-evento.js`, `categorias.js`, `categorias-store.js`, `patrocinadores-panel.js`, `quejas-panel.js` | Mis eventos, Novedades, Patrocinadores, Categorías, Nuevo evento (y editar). El admin ve aquí lo de la organización (D76). |
| `/inscritos/N` | `inscritos.html` | `inscritos.js`, `inscripcion-manual.js` | Lista de un evento, resumen de tallas, categorías y equipos, entrega de kits, CSV. Con equipos, pestañas Personas y Equipos (pared de carteles numerados y el cartel grande del elegido con su tabla y sus cambios). |
| `/admin` | `admin.html` | `admin.js`, `charts.js` | Métricas, eventos, cuentas y ajustes (datos legales, redes y contacto). |
| (cualquier otra) | `404.html` | `no-encontrada.js` | Cualquier ruta que no existe: "Fuera del recorrido", la pista de la home cortada con la dirección pedida (tal cual, sin decodificar) y hasta tres próximos eventos reales. |
| `/pago/listo`, `/pago/cancelado`, `/privacidad`, `/terminos` | `payment-success.html`, `payment-cancel.html`, `privacidad.html`, `terminos.html` | — | Páginas fijas. |

Todas llevan la cabeza, el encabezado y el pie de `public/partes/` (con
`theme.js` y los 16 CSS), y cargan `api.js`, `nav.js` y casi todas
`events-common.js` (fechas, precios, tarjetas, avisos de categoría).

## Qué parte del servidor atiende cada página

```mermaid
flowchart LR
  subgraph paginas["Páginas"]
    p_pub["home, events, event"]
    p_auth["login, register, recuperar"]
    p_cuenta["account"]
    p_panel["dashboard"]
    p_ins["inscritos"]
    p_admin["admin"]
    p_nov["novedades, post"]
  end

  subgraph rutas["server/routes"]
    r_events["events.js<br/>eventos, inscritos, CSV, kits, QR"]
    r_pay["payments.js<br/>inscribirse, pagar, mis inscripciones"]
    r_auth["auth.js<br/>cuenta, sesión, perfil"]
    r_cat["categories.js"]
    r_posts["posts.js"]
    r_admin["admin.js"]
  end

  subgraph utils["server/utils"]
    u_cat["categories.js<br/>cupos por categoría"]
    u_teams["teams.js<br/>salas de equipo"]
    u_val["validate.js"]
  end

  p_pub --> r_events
  p_pub -- "Inscribirme" --> r_pay
  p_auth --> r_auth
  p_cuenta --> r_pay
  p_cuenta --> r_auth
  p_panel --> r_events
  p_panel --> r_cat
  p_panel --> r_posts
  p_ins --> r_events
  p_admin --> r_admin
  p_nov --> r_posts

  r_pay --> u_cat
  r_pay --> u_teams
  r_pay --> u_val
  r_events --> u_cat
  r_cat --> u_cat
  u_teams --> u_cat
```

La lista completa de rutas, con quién puede llamarlas y sus límites, está en
[api.md](api.md).

## Roles y permisos

Hay tres roles. El registro público solo crea participantes; los
organizadores los crea el admin.

| Puede… | Sin cuenta | Participante (`cliente`) | Organizador (`empresa`) | Admin (`root`) |
| --- | :---: | :---: | :---: | :---: |
| Ver eventos, novedades, legales | ✔ | ✔ | ✔ | ✔ |
| Inscribirse y pagar | — | ✔ | ✔ | ✔ |
| Mi cuenta (inscripciones, sala, datos) | — | ✔ | ✔ | ✔ |
| Crear y editar eventos | — | — | ✔ (los suyos) | ✔ (todos) |
| Categorías de competencia | — | — | ✔ (las suyas) | ✔ |
| Publicar novedades | — | — | ✔ | ✔ |
| Corregir o borrar una novedad | — | — | ✔ (las que publicó) | ✔ (las que publicó) |
| Lista de inscritos, CSV, kits, cancelar evento | — | — | ✔ (sus eventos) | ✔ (todos) |
| Métricas y cuentas (crear, suspender, enlace de contraseña) | — | — | — | ✔ |

En el servidor: `requireAuth` (cualquier sesión), `requireEmpresa`
(organizador o admin) y `requireRoot` (admin), en
`server/middleware/requireAuth.js`. Que un organizador solo toque **sus**
eventos lo comprueba `loadManagedEvent()` en `server/routes/events.js`.

## Los datos en una imagen

```mermaid
flowchart LR
  users["users<br/>personas y roles"]
  events["events<br/>eventos"]
  regs["registrations<br/>una por persona y evento"]
  teams["teams<br/>salas de equipo"]
  cats["organizer_categories<br/>JSON de categorías"]
  posts["posts<br/>novedades"]
  sess["sessions<br/>password_resets"]

  users -- "organiza" --> events
  users -- "se inscribe" --> regs
  events --> regs
  teams --> regs
  events --> teams
  users -- "arma" --> cats
  cats -. "asigna categorías a" .-> events
  users -- "publica" --> posts
  users --> sess
```

El diagrama completo, con columnas, está en
[base-de-datos.md](base-de-datos.md).
