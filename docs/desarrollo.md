# Desarrollo

El día a día con el código: arrancar, probar, sellar, respaldar y revisar
errores. Para saber qué tocar ante un pedido, [guia-de-cambios.md](guia-de-cambios.md).

## Arranque

```bash
npm install
cp .env.example .env     # en Windows: copy .env.example .env
npm run seed             # los eventos reales y las tres cuentas de prueba
npm start                # http://localhost:3000
```

Node 20.6 o más nuevo (usa `--env-file`). No hay paso de compilación.

**Live Server no sirve para probar.** La extensión de VS Code abre las páginas
en `:5500`, donde no hay API: el sitio se ve pero no carga datos. En
desarrollo, `api.js` salta solo a `localhost:3000` si el servidor está
levantado; lo normal es entrar directo a `http://localhost:3000`.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm start` | Levanta el servidor. |
| `npm run seed` | Carga 12 Horas Running, el Festival 2026 y las tres cuentas de prueba. Se puede repetir. No corre en producción. |
| `npm run create-root` | Crea la cuenta de admin (pide la contraseña). |
| `npm run contenido -- <correo>` | Carga el contenido real (`server/scripts/contenido-real.js`) a nombre de un organizador que ya exista. Para producción: no crea cuentas y no duplica. |
| `npm run assets:stamp` | Sella el `?v=` de los CSS y JS. |
| `npm run backup` | Copia de la base en caliente. |
| `npm run security:smoke` | Pruebas de la API. |
| `npm run ui:smoke` | Pruebas de la interfaz en un navegador real. |
| `npm run reparto:smoke` | El reparto con organizadores, contra un Mercado Pago de mentira. Levanta su propio servidor (3055) sobre una copia temporal de la base. |

## Producción en este PC

Mientras la web se publica desde este PC (túnel de Cloudflare), no se levanta
con `npm start` a mano: la levanta la tarea programada **Champion Sport
Events**, que corre `server/scripts/mantener-en-pie.ps1`. Ese script arranca el
servidor y, si se cae, lo vuelve a levantar a los 5 segundos. Lo que pasa queda
en `data/logs/servidor.log`. Corre sin ventana (`arranque-oculto.vbs`) y cada 5
minutos Windows revisa la tarea: si alguien la cerró, la levanta.

- **Instalarla** (una sola vez, sin permisos de administrador), desde la
  carpeta de producción:
  `powershell -ExecutionPolicy Bypass -File server\scripts\instalar-arranque.ps1`
- **Reiniciar después de un deploy:** cerrar el proceso `node` que escucha en
  el puerto 3000. El script lo levanta solo, ya con el código nuevo.
- **Apagarla a propósito:** deshabilitar la tarea en el Programador de tareas y
  detenerla; si solo se detiene, vuelve sola a los 5 minutos.
- **Límites:** arranca al iniciar sesión, así que tras un reinicio del PC la web
  vuelve cuando alguien entra a la cuenta. Si el PC se suspende, la web se cae:
  la suspensión tiene que estar en "Nunca".

## Pruebas

Dos suites. Necesitan el servidor levantado y `npm run seed` hecho al menos una
vez. Las dos crean y borran sus propios datos, salen con codigo 1 si algo falla
y se niegan a correr con `NODE_ENV=production`. **Correlas antes de cada deploy.**

```bash
npm run security:smoke   # la API: permisos, inyeccion, sesiones, reglas de negocio
npm run ui:smoke         # la interfaz: usa el sitio como lo haria una persona
```

**`security:smoke`** habla directo con la API: cabeceras, sesion, control de
acceso por rol, inyeccion, XSS, comprobantes ajenos, recorrido de rutas,
archivos ocultos o de otro tipo, zonas privadas (paginas y scripts por rol), CSRF,
redireccion abierta, reglas de negocio, cuestionario, categorias y equipos,
edicion de eventos, fotos y su QR, novedades (editar y borrar), entrega de
kits, vista previa al compartir, robots y sitemap, cuentas, recuperacion de
contrasena, cancelacion, entradas malformadas (cookies, cuerpos, URL),
contraseñas comunes y fuerza bruta contra el login (bloqueo por cuenta y tiempo
parejo exista o no el correo). Son 331 comprobaciones (30 de octubre de 2026).

Las pruebas que gastan intentos con tope (login, crear eventos, cambiar la
clave) salen desde `127.0.0.2`, otra IP de loopback, para no comerse el cupo
de la IP principal: en CI la suite de interfaz corre justo despues contra el
mismo servidor. Linux y Windows la tienen sin configurar nada; en macOS hay que
agregarla (`sudo ifconfig lo0 alias 127.0.0.2`).

**`ui:smoke`** abre Edge o Chrome de verdad, hace clic, escribe y comprueba el
resultado: el hero de la marca y el carrusel de proximos eventos, menu de celular, login con y sin error, registro, el
cuestionario, una inscripcion por equipos con su nombre, un evento gratis de
punta a punta, el editor de categorias y su tablero de arrastrar, un cobro que falla,
comprobantes, cancelar una inscripcion, permisos por rol, publicar eventos y
novedades (y corregirlas y borrarlas), lista de inscritos con la entrega de
kits y su buscador, y las acciones del admin. Son 145 comprobaciones (29 de octubre de 2026). Existe porque revisar
capturas de pantalla no detecta que un boton no guarde nada. Cada corrida
publica sus propios eventos, asi que se repite sin volver a sembrar. Si el
navegador esta en otra ruta: `EDGE_PATH=... npm run ui:smoke`.

Las dos suites distinguen un fallo real de un **429 del rate limit**: si la
corres muchas veces seguidas dicen "Prueba INCONCLUSA" y salen con codigo 2 en
vez de inventar errores. Reinicia el servidor para vaciar los contadores.

**Antes de correrlas, reiniciar el servidor**, y otra vez entre una suite y
la otra: los límites por IP son en memoria y entre las dos suman muchas
peticiones. En Windows:

```powershell
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*server/index.js*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
npm start
```

## Caché de CSS y JS

```bash
npm run assets:stamp
```

Reescribe el `?v=` de cada hoja de estilo y cada script con el hash de su
contenido. **Correlo siempre que toques algo de `public/css` o `public/js`.**

Antes ese numero se subia a mano; el dia que se olvida, en produccion la gente
se queda con el CSS viejo y el sitio se ve roto sin que nadie sepa por que: en
produccion un CSS o JS sellado se guarda **un año** en el navegador
(`Cache-Control: public, max-age=31536000, immutable`, `server/static.js`),
porque el sello cambia cuando cambia el archivo. Fotos e iconos, una hora; las
paginas, nunca. Cada archivo lleva su propio hash, asi
que tocar el CSS no invalida la cache de los scripts. La comprobacion esta en
CI: si el sellado no esta al dia, el push sale en rojo.

## Integración continua

`.github/workflows/pruebas.yml` levanta el servidor, siembra los datos y corre
las dos suites en cada push y cada pull request, ademas de comprobar el sellado
de los assets. Antes dependia de que alguien se acordara.

## Copias de seguridad

```bash
npm run backup
```

Usa la copia en caliente de SQLite: se puede correr **con el servidor levantado
y con gente inscribiendose**, sin cortar nada. Copiar el `.sqlite` a mano
mientras el servidor escribe puede dejarlo corrupto; esto no.

Guarda en `data/backups/`, comprueba que la copia se abre y pasa
`integrity_check` antes de dar el visto bueno, y conserva las ultimas 14
(`BACKUP_KEEP` lo cambia). En produccion conviene engancharlo a una tarea
programada diaria y **llevarse las copias a otra maquina**: un respaldo en el
mismo disco no salva de que muera el disco.

## Registro de errores

Un error inesperado responde un mensaje generico y queda en
`data/logs/errores.log`: una linea JSON con la fecha, la ruta, el mensaje y
la pila, sin datos de la peticion (ahi van contrasenas y datos de salud). Al
pasar de 5 MB se renombra a `errores.log.1`. `LOG_DIR` cambia la carpeta. En
el hosting, esa carpeta tiene que estar en un disco que sobreviva a los
reinicios, igual que la base.
