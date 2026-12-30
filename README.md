[![Champion Sport Events: inscribe, cobra y corre](docs/banner.jpg)](https://championsportevents.com)

# Champion Sport Events

Plataforma de eventos deportivos en Colombia: publicar un evento, inscribirse
solo o en equipo, pagar en línea y llevar la lista de inscritos hasta la
entrega de kits.

**Sitio:** [championsportevents.com](https://championsportevents.com)

Hecha con Node.js y su módulo `http`, SQLite y HTML, CSS y JavaScript sin
frameworks ni paso de compilación. Los pagos van por Mercado Pago.

## Qué hace

| Quién | Qué puede hacer |
| --- | --- |
| **Participante** | Crear su cuenta, inscribirse, pagar, armar su equipo con un código y ver sus inscripciones. |
| **Organizador** | Publicar eventos, categorías y novedades, ver los inscritos, marcar la entrega de kits y descargar la lista en CSV. |
| **Administrador** | Ver las métricas, gestionar las cuentas y cambiar los ajustes del sitio. |

Las cuentas de organizador las crea el administrador: no hay registro público
para ese rol.

## Correrlo en tu máquina

Necesitas Node.js 20.6 o más nuevo.

```bash
npm install
cp .env.example .env     # en Windows: copy .env.example .env
npm run seed             # contenido inicial y cuentas locales
npm start                # http://localhost:3000
```

`npm run seed` muestra en la terminal las cuentas para entrar con cada rol. Es
solo para desarrollo: no corre con `NODE_ENV=production`.

Abre el sitio en `localhost:3000` y no con Live Server, que no tiene la API.

## Cómo está organizado

```text
server/
  index.js       la entrada: cabeceras, sesión y a dónde va cada petición
  rutas.js       las direcciones de las páginas
  router.js      une cada /api/... con su función
  routes/        la API, un archivo por área
  utils/         reglas compartidas: validación, equipos, pagos, correos
  middleware/    permisos por rol
  db.js          las tablas de la base
  scripts/       datos iniciales, copias y tareas de mantenimiento
public/          páginas, estilos, scripts, letras e imágenes
tests/           pruebas de interfaz en un navegador real
docs/            documentación técnica
```

```mermaid
flowchart LR
  nav["Navegador"] --> idx["server/index.js"]
  idx -- "/api/..." --> api["router.js → routes/"]
  api --> db[("SQLite")]
  idx -- "páginas" --> pag["rutas.js → static.js"]
  pag --> nav
```

## Pruebas

Con el servidor levantado, y reiniciado antes de cada una:

```bash
npm run security:smoke   # la API: permisos, sesiones y reglas de negocio
npm run ui:smoke         # la interfaz, en Edge o Chrome
```

GitHub Actions corre las dos en cada push. Después de cambiar algo en
`public/css` o `public/js` hay que correr `npm run assets:stamp`.

## Documentación

| Para… | Documento |
| --- | --- |
| Entender el sitio, con diagramas | [mapa.md](docs/mapa.md) |
| Seguir un proceso paso a paso | [flujos.md](docs/flujos.md) |
| Hacer un cambio sin romper otra cosa | [guia-de-cambios.md](docs/guia-de-cambios.md) |
| Trabajar en el proyecto: comandos y pruebas | [desarrollo.md](docs/desarrollo.md) |
| Consultar la API | [api.md](docs/api.md) |
| Consultar la base de datos | [base-de-datos.md](docs/base-de-datos.md) |

El índice completo está en [docs/README.md](docs/README.md).
