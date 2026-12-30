# Funcionalidades

Cómo funciona cada cosa del sitio, desde el punto de vista de quien lo usa y
de quien lo mantiene. Los diagramas de cada proceso están en
[flujos.md](flujos.md). Los códigos como D49 son decisiones del proyecto, en
un registro interno.

- **Panel:** [mesa de control](#mesa-de-control) ·
  [estado de la web y ajustes](#estado-de-la-web-y-ajustes) ·
  [patrocinadores](#patrocinadores)
- **Eventos:** [publicar paso a paso](#publicar-un-evento-paso-a-paso) ·
  [anunciar antes de abrir inscripciones](#anunciar-un-evento-antes-de-abrir-inscripciones) ·
  [último día para inscribirse](#último-día-para-inscribirse) ·
  [qué incluye](#qué-incluye-la-inscripción) · [moneda](#moneda) ·
  [fotos con QR](#fotos-de-un-evento-con-un-solo-qr) ·
  [vista previa al compartir](#vista-previa-al-compartir-y-buscadores)
- **Inscripciones:** [pagos](#pagos-con-mercado-pago) ·
  [boleta y tarjeta para historias](#la-boleta-y-la-tarjeta-para-historias) ·
  [recordatorios](#recordatorios-por-correo) · [camiseta oficial](#camiseta-oficial) · [póliza deportista](#póliza-deportista) ·
  [cancelar](#cancelar-una-inscripción) ·
  [categorías](#categorías-de-competencia) · [equipos](#equipos-como-sala-capitán-y-código) ·
  [antes del evento](#antes-del-evento-lista-de-inscritos) · [métricas](#métricas-del-admin) ·
  [entrega de kits](#entrega-de-kits)
- **Cuentas y datos:** [reglamento](#reglamento-de-cada-evento) ·
  [recuperar contraseña](#recuperar-una-contraseña) ·
  [cuentas de organizador](#cuentas-de-organizador) · [Mi cuenta](#mi-cuenta) ·
  [datos personales y textos legales](#datos-personales-y-textos-legales) ·
  [copias de la base](#copias-de-la-base)
- **Contenido y apariencia:** [dónde va cada cosa](#dónde-va-cada-cosa) ·
  [avisos en Novedades](#avisos-ocasionales-en-novedades) · [imágenes](#imágenes) ·
  [tema claro y oscuro](#tema-claro-y-oscuro)

---

## Panel

### Mesa de control

Es lo primero que ve el organizador en el panel
(D68): el evento más cercano, cuánto falta,
equipos pagados, personas adentro, lo recaudado (inscripciones, camisetas y
pólizas por aparte), las camisetas y la barra de cupos. Debajo, **Por hacer**: lo que falta
del evento (inscripciones cerradas, lugar u hora por confirmar, imagen,
reglamento) y lo que hay que mover (equipos pagados incompletos, pagos sin
terminar, gente esperando a su capitán), cada cosa con su botón. Sin pendientes
dice "Todo al día". Los datos salen de `GET /api/events/:id/mesa`.

Desde D82 también dice **lo nuevo desde la última entrada** (el navegador recuerda
cuándo fue; la primera vez, las últimas 24 horas), el **camino a la meta** ("7 de 30
equipos. Faltan 23 en 37 días: unos 5 por semana", con la gráfica y el ritmo que
falta), las visitas de 14 días con el camino de la visita al pago y los **enlaces para
compartir**. Eso sale de `GET /api/events/:id/numeros`.

### Cómo va (Inscritos)

La tercera pestaña de Inscritos (D82), en `/inscritos/:id#numeros`: el camino a la meta,
de la visita al pago (quien se inscribió por su cuenta: el capitán o quien va solo, con
los rechazados, a medias y agregados a mano), de dónde llegan a la página del evento, la
plata por forma de pago y por semana con lo devuelto, quiénes van (género, edad el día del
evento y ciudad), los enlaces para compartir y **Descargar pagos** para el contador. Las
gráficas se dibujan con la pestaña a la vista y se vuelven a dibujar si cambia el ancho.
Una gráfica con una sola barra se cambia por una frase.

### Enlaces para compartir

En la mesa de control y en Cómo va (D82): **WhatsApp** abre el chat con el mensaje y el
enlace; **Copiar para Instagram, Facebook y TikTok** copian el enlace de cada red; **QR
para el afiche** descarga el QR. Cada uno lleva `?origen=` y sus visitas salen con su
nombre en "De dónde llegan". La página quita el `?origen=` de la barra al abrir.

### Estado de la web y ajustes

Solo para el admin (D69).

- **Admin > Resumen > Estado de la web:** si Mercado Pago está conectado y a qué
  cuenta cobra, cómo llegó el último aviso de pago (si la clave secreta está mal
  copiada, aquí se ve), si salen los correos, la última copia de la base y
  cuándo salen los recordatorios. Los avisos se recuerdan desde el último
  reinicio.
- **Admin > Ajustes:** NIT, dirección, correo, teléfono, vigencia y las frases de
  devoluciones y autorización de menores. Salen en privacidad y términos, donde el
  HTML trae `{{legal:dato}}`. Un dato sin llenar dice "[por completar]"; una frase
  opcional no sale.
- **Admin > Ajustes > Textos de la portada (D81):** el título grande, el texto de
  abajo, la frase de Próximos eventos y los tres pasos. El formulario trae lo que
  dice hoy; borrado, vuelve el de siempre. En `home.html` van como
  `{{portada:clave}}`, escapados.
- **Admin > Ajustes > Avisos de fallas (D81):** el correo que recibe un aviso cuando
  algo falla: un error de la web, un pago de Mercado Pago que no cuadra o que no se
  puede consultar, un cobro que no abre, una devolución que Mercado Pago no acepta,
  un correo que no sale, la copia diaria, o un reinicio por una falla (este llega
  cuando la web vuelve). Uno por tipo cada hora, contado en la base. Al guardarlo
  llega uno de prueba. Estado de la web dice a dónde llegan. Si el computador entero
  se apaga, no llega nada: para eso, UptimeRobot.
- **Admin > Ajustes > Redes (D73):** los enlaces de Instagram,
  Facebook y TikTok. Salen en el pie, en la página de cada evento,
  en Recuperar contraseña y en los correos, donde el HTML trae `{{red:clave}}`.
  Vacío, queda el enlace de siempre.
- **Inscritos > Camiseta oficial > Modelos (D81):** agregar un modelo con sus dos
  fotos, cambiarle el precio, las tallas o las agotadas, y recibir pedidos o no. Lo
  ya pedido no cambia.
- **Editar evento > Nota para los recordatorios:** sale como "Importante" en los
  dos correos.
- **Editar evento > Mandar recordatorios por correo (D73):** desmarcado, ese
  evento no manda ninguno.

### Patrocinadores

**Panel > Patrocinadores** (D73, D78): el logo, el nombre y un enlace opcional. Son de
la web, no de un evento. La lista deja subir, bajar, editar, ocultar y borrar, y dice
cuántos clics lleva cada uno: uno por persona y por hora, sin guardar datos de nadie.
Oculto conserva sus datos y sus clics. Cada organizador maneja los suyos y el admin
todos.

En la web (`public/js/patrocinadores.js`) van en una sola cinta blanca al final de la
portada, todos del mismo tamaño y a la vista. Sin ninguno no sale. El logo se achica
en el navegador a 640 px; no se aceptan SVG.

### Quejas y reclamos

**`/quejas`**, enlazada desde el pie junto a la Superintendencia de Industria y
Comercio (D79). Cualquiera, con cuenta o sin ella, hace una petición, queja o reclamo
y recibe un radicado con fecha y hora, también por correo. Con ese número y su correo
consulta cómo va. Le llega a la organización en **Panel > Quejas**, con la fecha límite
(15 días hábiles, sin descontar festivos), y sale en Por hacer. Si Admin > Ajustes tiene
Correo de contacto, también le llega ahí. La respuesta sale por correo y queda en el
radicado.

La opción **Retracto o devolución** (D80) tiene otro plazo: lo que proceda se devuelve
en Mercado Pago en máximo 15 días calendario, y el panel dice cuándo procede. Los
Términos llevan a esa opción ya marcada, y también el correo que sale al cancelar un
evento: **Cancelar evento**, en Inscritos, le avisa a cada persona con una inscripción
o una camiseta pagada, salvo que el evento ya haya pasado.

### Visitas

La web cuenta sus visitas sin cookies (D79): una suma por día, página y origen.
**Admin > Resumen** muestra los últimos 30 días (o desde el 2 de noviembre, cuando se
empezaron a contar), con una frase que dice qué pasó, de dónde llegan y **el recorrido**:
portada, lista de eventos, página de un evento, empezaron a inscribirse y pagaron (D84); la mesa de control, las visitas del evento. WhatsApp no dice de dónde viene un
enlace: por eso los enlaces para compartir del panel llevan su origen (D82). Lo que llega
sin uno entra en Directo. Quien tiene sesión de organizador no se cuenta.

### Inscripciones a mano

**Inscritos > Agregar inscripción** (D79), para quien pagó en efectivo o por
transferencia, o para una cortesía: crea un equipo como capitán, entra a uno ya pago o
se inscribe en una categoría individual. Valor recibido es lo que suma en Recaudado.
Respeta el cupo y la edad, aunque las inscripciones ya hayan cerrado. Si no tiene
cuenta se la crea, y le llega un correo para poner su contraseña. En Inscritos se ve la
forma de pago y lo recibido fuera de Mercado Pago, y el CSV trae la columna.

**Cambiar**, en cada fila de Inscritos, sirve para corregir errores: pasar a alguien a
otro equipo con puestos libres, cambiar la categoría (la del equipo, desde su capitán)
y anular lo agregado a mano o a un integrante. Anular a un capitán agregado a mano
tumba su equipo. Quien se inscribe sigue sin poder cambiarse solo (D50).

**Devolver el pago** (D81), dentro de **Cambiar**: lo pagado por Mercado Pago se
devuelve completo, al mismo medio de pago, con la API de devoluciones. La inscripción
se cancela; si es el capitán, sale todo su equipo. A cada uno le llega un correo. Con
el evento cancelado, la fila dice **Devolver** en vez de Cambiar. En **Panel > Quejas**,
un retracto muestra lo que esa persona pagó por Mercado Pago, cada cosa con su botón
**Devolver**. Si Mercado Pago no la acepta (sin saldo o ya devuelta), el panel lo dice
y llega un aviso de falla.

**Escribir a los inscritos** (D81), arriba en Inscritos: asunto y mensaje, y le llega
un correo a cada persona con inscripción pagada, aunque haya apagado los
recordatorios. El correo lleva también la fecha, el lugar y un botón al evento.
Debajo quedan los ya enviados: qué se dijo, quién y a cuántos.

### El admin en el Panel

La cuenta de admin entra al Panel como la organización (D76): ve y cambia sus
eventos, novedades, categorías y patrocinadores, y lo que publica queda a nombre de
ella (`server/utils/organizacion.js`). Con varios organizadores es el de más eventos;
los demás se ven en Admin > Eventos.

---

## Eventos

### Publicar un evento paso a paso

**Hora de fin (D81).** En *Fecha y lugar*, opcional: la página del evento, Google y
los correos dicen "7:00 p. m. a 7:00 a. m. del domingo", y la mesa de control lo
cuenta "En curso" hasta esa hora.

*Nuevo evento* (panel del organizador) se llena por bloques, uno a la vez:
**1 Lo básico** (título, disciplina, descripción) → **2 Fecha y lugar** →
**3 Inscripción** (abiertas o no, precio, cupo, qué incluye) → **4 Categorías**
→ **5 Imagen y fotos** → *Publicar evento*. Arriba va una barra con los cinco
pasos (se puede saltar a cualquiera; los que ya están bien muestran ✓) y la
vista previa de la tarjeta queda fija al lado.

- **Siguiente** o **Enter** en un campo pasan al bloque que sigue, pero no
  si falta algo obligatorio del bloque: dice "Falta: Título." y marca el campo.
- **Publicar** solo aparece en el último bloque. Si al publicar falta algo de
  otro bloque, lleva a ese bloque.
- Aquí solo se frena lo que falta (o un número negativo). El precio no tiene
  que ir de mil en mil: eso lo revisa el servidor.
- **El precio no arranca en 0** (D48): con *Inscripciones abiertas* es
  obligatorio; si el evento solo se anuncia, puede quedar vacío.
- **La imagen se sube desde el celular o el computador** (D47): en *Imagen y
  fotos* se elige la foto o el afiche, se ve en chico antes de guardar y se
  sube al publicar, ya achicada. Al editar se ve la que tiene, con *Quitar la
  imagen*. Quien ya la tenga en internet puede pegar el enlace https:// (o
  una ruta del sitio, `images/...`); si se eligen las dos, manda la subida.
- **Editar evento** usa el mismo formulario: sin el bloque de categorías (tienen
  su botón en la tabla), con *Guardar cambios* en todos los bloques y los
  bloques con ✓ desde el principio.
- Sin JavaScript se ve el formulario completo, de corrido.

Código: `public/js/pasos-evento.js` decide qué bloque se ve y valida por
bloque; `dashboard.js` sigue enviando, editando y pintando la vista previa.

### Anunciar un evento antes de abrir inscripciones

Diagrama: [flujos.md §6](flujos.md#6-vida-de-un-evento).

Un evento se puede publicar con su fecha antes de tener todo (columnas
`events.registration_open` y `events.time_confirmed`). Mientras las
inscripciones esten cerradas la web no inventa nada: en vez del precio dice
"Inscripciones muy pronto", no muestra cupos y el servidor responde 409 a
quien intente inscribirse. Sin hora confirmada dice "Hora por confirmar".
Todo se completa despues con **Editar evento** (`PUT /api/events/:id`, solo
quien lo organiza o el admin), que usa el mismo formulario de *Nuevo evento*.

El aviso de Novedades se esconde solo despues del 12 de diciembre.

### Último día para inscribirse

Con el evento lleno o las inscripciones cerradas a mano pasa lo mismo que aquí (D78):
no entra gente nueva y los compañeros de un equipo ya pago siguen entrando con el
código.

**Editar evento > Último día para inscribirse** (D73). Ese día todavía se puede;
desde el siguiente, en hora de Colombia, la tarjeta dice "Inscripciones cerradas",
la página del evento dice "Cerradas" y el servidor responde 409 a quien intente
entrar. Vacío, las inscripciones siguen hasta que empiece el evento.

El capitán ya pagó la plaza de su equipo: sus compañeros siguen entrando con el
código. En un evento con equipos el botón pasa a ser "Tengo un código de equipo" y
el formulario solo pide el código. Lo que ya se pagó no cambia, y un pago que
estaba abierto se puede terminar.

### Qué incluye la inscripción

El formulario del organizador tiene un campo **"Que incluye la inscripcion"**:
una linea por cosa (camiseta, hidratacion, seguro...). Se ve como una lista de
una columna con filetes, como la lista de un kit, en la pagina del evento,
debajo de la descripcion.

Es la duda numero uno de quien esta a punto de pagar, y esa columna del detalle
antes se quedaba casi vacia. El campo es opcional: sin el, la seccion no
aparece.

### Moneda

Los precios se guardan en **centavos de peso colombiano**: un evento de
$60.000 COP es `6000000` (a Mercado Pago se le mandan pesos). El formulario pide pesos enteros y
el servidor multiplica por 100. Se muestran sin centavos: "$ 60.000".

Para cambiar de moneda, `CURRENCY=usd` en el `.env` (solo afecta a los eventos
nuevos; cada evento guarda la suya). Si la nueva moneda se escribe con centavos,
quitala de `ZERO_DECIMAL_DISPLAY` en `public/js/events-common.js`.

### Fotos de un evento con un solo QR

Diagrama: [flujos.md §9](flujos.md#9-fotos-con-un-solo-qr).

Las fotos viven en un álbum externo (Google Fotos, Drive…) compartido para que
cualquiera con el enlace pueda verlo. En *Mis eventos* > **Editar evento** se
pega el enlace en "Fotos del evento". Desde ahí:

- La página del evento muestra **Ver y descargar fotos**.
- Al editar el evento aparece su **QR**, para descargar en SVG (imprimir) o
  PNG (compartir). El QR lleva a `/fotos/<id>`, que redirige al álbum: si
  cambian el álbum, el mismo QR impreso sigue sirviendo.

### Vista previa al compartir y buscadores

Diagrama: [flujos.md §11](flujos.md#11-compartir-un-enlace).

WhatsApp, Instagram y Facebook no ejecutan JavaScript, asi que antes todo
enlace de un evento salia como "Evento — Champion Sport Events". Ahora el
servidor (`server/seo.js`) escribe en el HTML de `/eventos/N` y
`/novedades/N` el titulo, la fecha, el lugar, la descripcion y la foto de
ese evento o novedad. Sin foto propia sale el icono de la marca
(`images/icono-512.png`). Tambien sirve `/robots.txt` (aparta paneles y API)
y `/sitemap.xml` (paginas publicas, eventos publicados y novedades). Las
direcciones absolutas salen de `APP_URL`: en produccion tiene que ser el
dominio real o las vistas previas apuntaran a localhost.

Para Google (D42):

- **Una sola direccion.** En produccion, `www.` y `demo.` (cualquier
  subdominio del de `APP_URL`) redirigen con 301 a
  `https://championsportevents.com` con la misma ruta
  (`server/rutas.js`, `redireccionDeHost`). Con tres copias iguales Google
  repartia la importancia entre ellas.
- **Direccion oficial (canonical)** en la portada, Eventos y Novedades, y en
  cada evento y novedad.
- **Datos de Evento (schema.org/Event)** en la pagina de cada evento: nombre,
  fecha (solo el dia si la hora no esta confirmada), lugar, descripcion,
  foto, organizador y, si las inscripciones estan abiertas, el precio. Con
  eso Google puede mostrar el evento con su fecha y lugar en los resultados.
  Van en un bloque `application/ld+json` que no se ejecuta, con los `<`
  escapados.

Lo que no esta en el codigo: registrar el sitio en **Google Search Console**
(verificar el dominio y enviar `/sitemap.xml`) y, para busquedas locales,
el **Perfil de Empresa en Google**.

WhatsApp no siempre muestra la vista previa con una imagen `.webp`. Por eso
una foto del sitio (`images/<nombre>.webp`) que tenga copia en
`images/compartir/<nombre>.jpg` se comparte con esa copia (1200 px, sacada
del original de `media-original/`). Hoy la tienen 12 Horas Running y el
festival 2026. Si se agrega la foto de un evento nuevo, conviene ponerle su
copia JPG con el mismo nombre.

---

## Inscripciones

### Pagos con Mercado Pago

Diagrama: [flujos.md §3](flujos.md#3-inscribirse-y-pagar).

1. La persona pulsa "Inscribirme" y llena el formulario.
2. El servidor aparta el cupo (inscripcion `pending`) y crea el cobro en
   Mercado Pago.
3. Paga en la pagina de Mercado Pago con tarjeta, PSE o transferencia (sin
   efectivo, D52).
4. Mercado Pago avisa a `POST /api/webhooks/mercadopago`; el servidor consulta
   el pago y, si esta aprobado, la inscripcion pasa a `paid` y sale el correo
   de "Inscripcion confirmada" (D53).
5. Los eventos gratis se confirman sin pasar por Mercado Pago.
6. **Si el pago queda a medias o se lo rechazan** (D81), una hora después, de día
   (8 a. m. a 9 p. m.), le llega un solo correo para terminarlo, con el enlace al
   evento (o a la camiseta). Solo si el evento sigue recibiendo inscripciones y tiene
   cupo, si no hay un pago en proceso y si la persona no apagó los avisos. Se miran
   los de la última semana. A las cuentas de la organización no les llega.

En local (sin `https://`) Mercado Pago no avisa ni devuelve solo: se vuelve con
"Volver al sitio" y `/pago/listo` consulta el pago.

### La boleta y la tarjeta para historias

- **Antes de pagar** (D56, D67): debajo del precio va a cuanto sale por
  persona, quien paga ("$ 160.000 por persona · equipo de 5 · paga el capitán")
  y con que se paga. Mientras se llena el formulario se arma una boleta con el evento, la
  categoria, el equipo y el total; el boton dice "Pagar $ 800.000" y lleva a
  Mercado Pago.
- **Al volver** (`/pago/listo`): la misma boleta, con un sello que cae cuando
  el servidor confirma el pago ("Pagado", "En proceso" o "Confirmada"). En un
  equipo, su cartel con el codigo e "Invitar a mi equipo" mientras queden
  puestos.
- **Tarjeta para historias** (D58): en la confirmacion y en cada inscripcion
  pagada de *Mi cuenta*, una imagen de 1080 × 1920 con la imagen del evento, el
  sello "Inscrito", el nombre, el equipo, la categoria y la fecha. En el
  celular se comparte directo a Instagram; en el computador se descarga. Se
  dibuja en el navegador (`public/js/tarjeta-historia.js`): nada sale a otro
  servidor.

### Recordatorios por correo

Una semana antes del evento y la víspera, desde las 9 de la mañana (hora de
Colombia), a cada inscrito pagado le llega un correo con la fecha, el lugar,
la categoría, el equipo, lo que incluye la inscripción y la nota que haya puesto
el organizador (D69). Si a su equipo le faltan integrantes, se lo dice; al
capitán, con el código (D63). Se apagan por evento al editarlo (D73). El servidor
revisa cada hora (`server/utils/avisos.js`) y cada recordatorio sale una sola
vez. Quien pagó en las últimas 24 horas no lo recibe: le acaba de llegar la
confirmación con lo mismo. En 12 Horas Running salen el sábado 5 y el viernes
11 de diciembre.

### Póliza deportista

Es opcional y va por equipo (D71). El organizador
la activa en el formulario del evento, paso **Inscripción y precio**, con su valor
y lo que cubre; vacía, no se ofrece.

- **Capitán:** al crear el equipo marca **Agregar póliza deportista**. Sube el total
  de la boleta y del botón, y va en el mismo pago de Mercado Pago. Se agrega solo
  al inscribirse.
- **Integrantes:** entran con el código sin pagar nada. En Mi cuenta, en el correo
  y en la boleta se ve que el equipo tiene póliza.
- **Organizador:** en Inscritos, la línea **Pólizas** dice cuántos equipos la
  pagaron y lo recaudado; cada equipo dice *Con póliza*, y el CSV trae la columna
  **Póliza** en cada integrante: es la lista para la aseguradora. Ese dinero suma
  en **Recaudado** y sale por aparte en su detalle (D78). Contratarla es de la
  organización: la web solo cobra y lista.
- **Devolución:** si se le devuelve el pago al capitán, se cae el equipo y deja de
  contar. Con una devolución parcial el equipo sigue marcado con póliza.

### Camiseta oficial

Se compra aparte de la inscripción (D66). La
vitrina va en la página del evento, debajo de todo: la prenda recortada, de
frente y de espalda, sobre una franja del color del modelo. Se elige modelo,
talla y cantidad (hasta 5), y **Pagar** lleva a Mercado Pago. Hace falta tener
cuenta, pero no estar inscrito. Sin sesión, el botón lleva a entrar.

Mientras se pueda pedir, al terminar la inscripción la página de pago y el correo la
ofrecen (D75); su enlace `/eventos/N#camiseta` baja hasta la vitrina. En celular, la
barra de inscripción se esconde cuando la camiseta ocupa media pantalla. Quien tiene
su talla en Mi cuenta la encuentra marcada (D77).

- **12 Horas Running:** larga (azul cian) a $ 60.000 y corta (esqueleto azul) a
  $ 50.000, tallas S, M, L y XL. Los pedidos cierran cuando empieza el
  evento y se entregan ese día.
- **Al volver de Mercado Pago** se cae en la misma página (`?camiseta=listo`):
  se consulta el pago y sale una boleta con su sello. Llega un correo y el
  pedido queda en *Mi cuenta*.
- **Organizador:** en Inscritos, debajo de todo, la sección **Camiseta oficial**
  dice cuántas van por modelo y talla, lo recaudado y la lista con **Entregar**. Lo
  recaudado por camisetas no suma en el Resumen del admin; en la mesa de control
  sale por aparte.
- **Modelos (D81):** en la misma sección. **Agregar modelo** pide nombre, un detalle
  ("Camiseta azul cian"), el precio, el color detrás de la camiseta, las tallas que
  se venden y las fotos de frente y de espalda (mejor PNG con el fondo transparente;
  el navegador las achica a 1000 px en WebP). **Editar** cambia todo eso y marca las
  agotadas. Una talla con pedidos no se quita y un modelo con pedidos no se borra.
  Hasta 6 modelos por evento. La camiseta de 12 Horas pasó sola a la base.
- **Devolución (D81):** **Devolver** en la lista de pedidos, por Mercado Pago. El
  pedido se cancela y a quien compró le llega un correo. Si se devuelve desde
  Mercado Pago, pasa lo mismo.

### Cancelar una inscripción

Diagrama: [flujos.md §4](flujos.md#4-estados-de-una-inscripción).

Desde *Mi cuenta* se cancela una inscripcion **pendiente** (un checkout a
medias) y el cupo queda libre al instante. Si Mercado Pago tiene su pago en
proceso no se cancela ni se paga de nuevo: la tarjeta dice "En proceso" y el
cupo queda guardado hasta que se resuelva (D52). El organizador ve esos pagos
aparte en Inscritos, como "Pagos en proceso".

Las **pagadas no se cancelan desde la web**, a proposito: cambiarles el estado
bajaria los ingresos del evento sin que haya existido ninguna devolucion. La
organizacion devuelve el pago desde su cuenta de Mercado Pago y, con la
devolucion completa, la inscripcion se cancela sola y libera el cupo (D51). La
del capitan cancela el equipo entero (D67).

### Categorías de competencia

Diagrama: [flujos.md §7](flujos.md#7-categorías-del-editor-a-la-inscripción).

Cada organizador arma sus propias categorias en `/panel#categorias`
y quien se inscribe a un evento elige una de las que ese evento tiene
asignadas. Sirven para cualquier disciplina:

- **Una categoria sola**, sin subcategorias: se elige tal cual. Ojo: el cupo
  vive en las subcategorias, asi que una categoria sin ellas no tiene tope
  propio (lo pone el cupo del evento).
- **Con subcategorias**, cada una con nombre, rama, rango de edad y cupo
  ("Carrera 10K" > "Libre femenina 18-39"). Se elige la subcategoria. Si tiene
  cupo y se llena, ya no se puede elegir. **El rango de edad se cumple**
  (D46): con la edad que la persona tiene el dia del evento, nadie fuera del
  rango se puede inscribir en esa subcategoria. La rama solo avisa (D13).
- **Modalidad**: individual, parejas o equipos de N. En parejas y equipos el
  equipo funciona como una **sala** (ver abajo) y el cupo de la subcategoria
  cuenta equipos, no personas.

El caso simple se resuelve sin salir del formulario de **Nuevo evento**: en
"Nueva categoria" se escribe "Open", se elige "Equipos de 5", se pulsa Agregar
y queda marcada para ese evento. Para dividirla en subcategorias esta la
pestana Categorias, con plantillas (Open por equipos, ruta, trail, ciclismo,
funcional, equipos, relevos, infantil), un generador que cruza ramas con
edades o niveles ("18-29, 30-39, 40+" por femenina y masculina = 6), orden con
flechas o arrastrando y deshacer al borrar.

**Asignarlas a los eventos.** Arriba del editor esta el tablero *Asignar a
eventos*: una caja por cada proximo evento. Se arrastra una categoria de la
lista (por su agarre ⠿) hasta la caja del evento, o se elige en "Agregar
categoria…" de esa caja; la × de cada pastilla la quita. Funciona con mouse y
con el dedo (Pointer Events). Tambien se asignan desde la tabla de *Mis
eventos* o al publicar.

**Composicion, rama y edad.** Una categoria por equipos puede pedir una
composicion ("3 hombres y 2 mujeres"). **La composicion se cumple** (D81): no entra
un cuarto hombre ni una tercera mujer, y quien marco "otro" o "prefiero no decir" en
su genero entra solo si sobra un puesto (con 3 + 2 en equipos de 5, no sobra). Vale
al crear el equipo, al pedir entrar con el codigo, cuando el capitan acepta y cuando
la organizacion agrega o mueve a alguien; el mensaje dice por que. La rama solo
avisa y la edad se cumple (D46). Ademas, la web avisa: la sala del equipo dice cuantos van de cada uno y que falta; la lista
de inscritos marca los equipos que no cuadran ("3/5 · 1H 1M") y las personas
cuya subcategoria pide otra rama u otra edad ("No corresponde: rama y edad",
con la edad que tendran el dia del evento); al inscribirse, la persona ve el
mismo aviso con su perfil. Quien marco "otro" o "prefiero no decir" cuenta
aparte.

Lo que eligio cada persona sale en la lista de inscritos (columnas Categoria y
Equipo, y un resumen por categoria), en el CSV, en *Mi cuenta* y en el
comprobante de Mercado Pago. Se guarda una copia del nombre al inscribirse: si despues el
organizador renombra o borra la categoria, la lista sigue diciendo en que se
inscribio cada uno.

**Como se guardan.** Un documento JSON por organizador en la tabla
`organizer_categories` (`GET` y `PUT /api/organizer/categories`). El editor
guarda solo medio segundo despues de cada cambio y la linea de estado del
panel dice "Guardando…", "Todo guardado" o el error con un boton para
reintentar. El servidor rearma el documento campo por campo
(`server/utils/categories.js`, con los mismos topes que
`public/js/categorias-store.js`) y descarta las asignaciones a eventos que no
son del organizador.

### Equipos como sala (capitán y código)

Diagrama: [flujos.md §5](flujos.md#5-equipos-capitán-y-código).

**El capitan paga el equipo completo** (D67).
Cada integrante tiene su inscripcion, con sus datos, pero no paga nada.

1. **El capitan crea el equipo.** En una categoria por equipos o parejas elige
   "Crear equipo", le pone el nombre (hasta 60 caracteres, sin repetir dentro
   del evento) y paga el precio por persona multiplicado por el tamaño del
   equipo. Al pagar, el equipo ocupa todos sus cupos. El servidor crea la sala
   (tabla `teams`) con un **codigo de 6 caracteres** sin letras confundibles
   (ni 0/O ni 1/I/L).
2. **Invita.** En *Mi cuenta* la tarjeta del evento muestra la sala: quienes
   estan, los puestos libres y, solo para el capitan y cuando ya pago, el
   codigo y un boton **Invitar** (en celular abre WhatsApp y compañia; en
   computador copia el mensaje con el enlace `/eventos/…?equipo=CODIGO`).
3. **Los compañeros piden entrar.** Con el enlace, el evento dice "Te invitaron
   a *equipo*" y el formulario ya viene en "Tengo un codigo". Sin el enlace,
   eligen "Tengo un codigo" y lo escriben; al completar los 6 caracteres el
   formulario dice a que equipo entran y cuantos van. La categoria y el nombre
   los pone el equipo. Cada uno llena su contacto de emergencia, acepta el
   deslinde y el reglamento, y toca **Pedir entrada al equipo**. Queda
   esperando en *Mi cuenta* y lo puede retirar.
4. **El capitan acepta.** Le llega un correo y en *Mi cuenta* ve quien pidio
   entrar, con **Aceptar** y **Rechazar**. Al aceptar, la persona queda inscrita
   y le llega la confirmacion; si la rechaza, le llega un aviso.

**Reglas.** Mientras el capitan no pague el codigo no sirve. Un integrante
cuenta si ya esta aceptado; el capitan, tambien mientras tiene el pago a medias
desde hace menos de 30 minutos (la misma reserva del cupo del evento). Un
equipo lleno no admite a nadie mas; si el capitan abandona el pago, el equipo
se apaga y su nombre queda libre. El codigo de un evento no sirve en otro. Si
se le devuelve el pago al capitan, se cancelan todos sus compañeros. La vista previa de la invitacion (`GET /api/events/:id/teams/:codigo`)
no pide sesion pero solo muestra el equipo, cuantos van y el nombre de pila
del capitan, y tiene tope de 60 consultas cada 10 minutos por IP.

**Como se ve.** Cada equipo es un cartel oscuro (D36): su numero en el evento (01, 02..., por orden de creacion) enorme en su
tinta, el nombre en mayuscula, los puestos como barras (llenas las pagadas) y
la alineacion numerada con el capitan marcado. En Mi cuenta el cartel va
arriba de la sala y debajo, en papel claro, el codigo para invitar (como el
talon de una boleta).

**Despues de inscribirse, el equipo no cambia** (D50, Art. 12 del reglamento de 12 Horas Running). Nadie cambia el nombre, se
sale ni se cambia de equipo: la sala no tiene esos botones. El formulario de
inscripcion lo avisa al poner el nombre del equipo y al entrar con codigo. El
capitan corrige el nombre solo mientras su pago sigue pendiente, al
reintentar. Los cambios hechos antes de esta regla siguen en la tabla
`team_changes` y el organizador los ve en Inscritos.

**Organizador.** Arriba, una linea dice cuantos equipos estan completos ("6
de 9") y cuantos no cuadran con la composicion. Con equipos, Inscritos tiene
dos pestañas: **Personas** (la lista de siempre, agrupada por equipo, con el
numero del equipo y el capitan marcado) y **Equipos**: a la izquierda una
pared de carteles chicos, uno por equipo (numero en su tinta, nombre, barras
de puestos y, en ambar, si algo falta), con "Sin equipo" al final si alguien
quedo suelto; a la derecha el cartel grande del elegido (subcategoria,
hombres y mujeres, que falta o no cuadra, el codigo y sus ultimos cambios:
"Nombre: A → B · hace 3 h", "Luis se salio · hace 2 h") con la tabla de
integrantes pegada debajo: documento, telefono para llamar, edad, genero,
talla, pago y kit. En celular la pared es una tira que se desliza de lado. El buscador filtra
personas y equipos. El CSV trae la columna "Rol en el equipo".

#### 12 Horas Running

Sabado 12 de diciembre, de 7:00 p. m. a 7:00 a. m. del domingo, en la **Pista
atlética Simón Bolívar, Saravena, Arauca**. Relevos con un solo atleta en la
pista: gana el equipo que sume mas kilometros. 30 equipos de 5 (3 hombres y 2
mujeres) = 150 atletas.

En produccion (evento 743) las inscripciones estan abiertas desde el 30 de
octubre hasta la salida: **$ 800.000 por equipo** ($ 160.000 por persona), que
paga el capitan de una vez, como dice el reglamento. Incluye el chip que
marca los kilometros del equipo; en este no hay camiseta.

`npm run seed` lo carga sin lugar ni precio, asi que en desarrollo sale con
"Lugar por confirmar" e "Inscripciones muy pronto", y el servidor no deja
inscribirse. Para crearlo desde cero, el organizador lo hace desde su panel:

1. *Categorias* > plantilla **Open por equipos** (equipos de 5). Agregarle una
   subcategoria, por ejemplo "Equipos mixtos", rama mixta, **cupo 30**: ese
   cupo cuenta equipos.
2. *Nuevo evento*: 12 Horas Running, 12 de diciembre a las 7:00 p. m., disciplina
   Running, **cupo 150** (personas), la categoria Open marcada e
   **"Inscripciones abiertas"** desmarcada. La imagen es su logo 2026.
3. Cuando haya lugar y precio: *Mis eventos* > **Editar evento**,
   completarlos y marcar "Inscripciones abiertas".

### Antes del evento (lista de inscritos)

En Inscritos, encima de la lista, la hoja **Antes del evento** junta lo que
hay que mover antes de la salida (D45). Cada
dato ya estaba en la lista, pero repartido fila por fila:

- **Pagos sin terminar:** quien empezo a inscribirse y no pago, del mas viejo
  al mas nuevo, con su telefono y un enlace a WhatsApp (solo para celulares
  de Colombia: 10 digitos que empiezan por 3, con o sin el 57).
- **Equipos por revisar:** a cuales les falta gente, cuantos no han pagado o
  no cuadran con la composicion, con el telefono del capitan, y quien pago
  en una categoria por equipos pero quedo sin equipo. Recuerda que los que
  faltan entran con el codigo y que despues de inscritos no hay cambios.
- **Menores de edad:** quien tiene menos de 18 años el dia del evento (no
  hoy), para revisar que el reglamento lo permita.
- **Indicaciones medicas:** las de los inscritos pagados, con su contacto de
  emergencia, para el equipo de salud. "Ninguna", "N/A", "no" y parecidos no
  cuentan (tampoco salen en rojo en la tabla).

Solo sale lo que tiene algo; con mas de cinco filas, "Ver los N" abre el
resto. Cuando el evento ya empezo o esta cancelado, la hoja no sale.

### Métricas del admin

El Resumen del admin (D44 y D45): arriba
ingresos, inscripciones pagadas, participantes, eventos proximos y
**Repiten** (personas con 2 o mas eventos pagados). Debajo, las inscripciones
pagadas por semana (las ultimas 12, de lunes a domingo, en hora de
Colombia) y los repartos por genero, disciplina, edad y ciudad. Las tallas
no van aqui: se encargan por evento, en Inscritos. Las cuentas suspendidas
salen en la cuenta de la pestaña Cuentas ("40 cuentas · 1 suspendida").

### Entrega de kits

Diagrama: [flujos.md §8](flujos.md#8-día-del-evento-entrega-de-kits).

En la lista de inscritos (`inscritos.html`) cada inscripcion pagada tiene
**Entregar** en la columna Kit. En la mesa de entrega se busca a la persona
por nombre, documento, equipo, correo o telefono (sin importar tildes ni
mayusculas), se pulsa Entregar y el buscador se limpia para la siguiente.
Queda la hora ("Entregado · 7:42 a. m.") y el contador "Kits entregados: X de
Y". **Deshacer** lo desmarca si fue un error. El CSV trae la hora de entrega.

**Día del evento.** En Inscritos, la vista **Día del evento** es la mesa de
entrega (D68): un solo buscador y una fila por persona con su kit y sus
camisetas, con botones grandes para usarla en el celular. Sale también quien
compró camiseta sin correr. Al terminar con una persona que se buscó, el buscador
se limpia para la siguiente. Se llega con el botón de la mesa de control
(`/inscritos/<id>#dia`).

---

## Cuentas y datos

### Reglamento de cada evento

Cada evento puede tener su reglamento en PDF (D43):

- **Organizador:** en Nuevo evento (o al editar uno), paso **Imagen y fotos**,
  campo **Reglamento del evento (PDF)**. Se sube al guardar (hasta 10 MB; el
  servidor comprueba que de verdad sea un PDF). Al editar, el campo dice si ya
  tiene uno, con un enlace para verlo, y deja **Quitar el reglamento**.
- **Pagina del evento:** junto al precio, encima de "Inscribirme", va
  **Reglamento del evento · Léelo antes de inscribirte · PDF**. Se ve aunque
  las inscripciones no esten abiertas. Abre `/eventos/<id>/reglamento`.
- **Inscripcion:** el formulario pide **"Leí y acepto el reglamento del
  evento"**, con el enlace al PDF. Sin esa casilla el servidor no inscribe, y
  la inscripcion guarda cuando lo acepto (`rules_accepted_at`), que sale en el
  CSV como "Aceptó el reglamento el".

### Recuperar una contraseña

Diagrama: [flujos.md §10](flujos.md#10-recuperar-una-contraseña).

La persona lo hace sola, por correo (D41):

1. En **Iniciar sesion**, el enlace "¿Olvidaste tu contraseña?", justo debajo
   de la contraseña, lleva a `/recuperar`.
2. Escribe el correo con el que se registro. La respuesta es siempre la misma
   ("Listo: si ese correo tiene una cuenta, te llegará un enlace..."), exista o no la
   cuenta, y llega sin esperar el envio: no sirve para averiguar que correos
   estan registrados.
3. Si la cuenta existe y no esta suspendida, le llega un correo de "Champion
   Sport Events" ("Crea tu nueva contraseña...") con un boton y el enlace `/recuperar?token=...` escrito.
4. Lo abre, escribe su contrasena nueva y entra.

El correo sale por la API de Brevo (`server/utils/correo.js`) desde
`CORREO_REMITENTE`, con `BREVO_API_KEY` en el `.env`. Sin esas dos variables:
en desarrollo el correo se escribe en `data/logs/correos-dev.log` (para
probar sin cuenta; la suite de seguridad saca de ahi el enlace) y en
produccion el formulario responde que la recuperacion por correo todavia no
esta activa y manda a escribir por Instagram. Topes: 10 pedidos por hora por
IP y 3 correos por hora a una misma direccion (despues responde igual pero no
envia).

**Respaldo del admin:** en `/admin` > pestana **Cuentas** > boton **"Enlace de
acceso"** genera el mismo tipo de enlace para pasarlo por chat, por si el
correo no llega.

Los dos enlaces vencen en una hora, sirven una sola vez y al usarlos cierran
todas las sesiones de esa cuenta (si la contrasena se perdio, la sesion
abierta puede no ser la del dueno). En la base solo queda el hash del token.
Un enlace nuevo anula el anterior, y el admin no puede generarse uno a si
mismo ni a otro admin.

### Mi cuenta

Lo del cliente, en tres pestañas (D77):

- **Inscripciones:** cada una dice cuánto se pagó y el número de pago de Mercado
  Pago; quien entró con código ve que lo pagó su capitán. Hasta que empiece el evento
  se corrige ahí el contacto de emergencia y las indicaciones médicas, y la
  organización lo ve al instante. Un pago a medias se termina o se cancela; si ya
  cerraron las inscripciones, solo se cancela. Los pagos devueltos por Mercado Pago
  salen en su propio grupo.
- **Mis datos:** los del documento, contacto y talla.
- **Ajustes:** cambiar el correo con el que se entra (pide la contraseña, cierra las
  otras sesiones y avisa al correo de antes), la contraseña, apagar los recordatorios,
  cerrar los demás dispositivos y descargar todos sus datos en un archivo.

Al inscribirse a otro evento, el contacto de emergencia de la última inscripción ya
viene escrito. Las indicaciones médicas no: son de cada inscripción, como dice la
política de privacidad. Para borrar la cuenta se escribe al correo de la política: hay
registros de pago que se deben conservar. Los comprobantes ya no se piden; quien
subió uno lo sigue viendo.

### Cuentas de organizador

Por invitacion (D59): no hay formulario para
pedirla. La crea el admin en `/admin` > **Cuentas** > **Nueva cuenta**, con el
rol Organizador. Al crearla sale un enlace para mandarle, con el que pone su
contraseña; vence en 1 hora y se puede sacar otro con **Enlace de acceso** (D69). El pie de cada pagina invita sin caja ni boton: "¿Organizas
eventos? Usa nuestro sistema.", con el enlace a `/organizadores`. Mientras todos los cobros lleguen a una sola cuenta de Mercado Pago
(D49), asi se habla primero con quien va a cobrar por la web.

### Datos personales y textos legales

El cuestionario guarda telefonos, fechas de nacimiento y, si la persona los
escribe, datos medicos. Solo los ven ella, el organizador de ese evento y el
admin; los listados publicos no los incluyen.

- **`public/privacidad.html`**: politica de tratamiento de datos (Ley 1581 de
  2012 y Decreto 1377 de 2013). NIT, direccion, correo, telefono y fecha de
  vigencia se llenan en **Admin > Ajustes** (D69).
- **`public/terminos.html`**: terminos y condiciones. Describe lo que el sitio
  hace hoy (cupo de 30 minutos mientras se paga, el capitan paga el equipo, nombres
  de equipo, cancelaciones, menores, fotos). Los datos de la empresa, lo adicional
  sobre devoluciones y como se entrega la autorizacion de un menor salen de
  **Admin > Ajustes**. El retracto y las devoluciones van fijos porque los manda la
  ley (D80).
- **Deslinde de responsabilidad**: en el formulario de inscripcion, plegado, para
  que se lea justo antes de aceptarlo. Cubre los riesgos propios del deporte, no la
  culpa de la organizacion (D80).
- Crear cuenta exige aceptar los terminos y la autorizacion de datos, por
  separado; el servidor valida las dos y guarda las fechas en
  `users.terms_accepted_at` y `users.privacy_accepted_at`. El deslinde queda en
  `registrations.waiver_accepted_at`.
- **Documento de identidad** (`users.document_type` y `document_number`):
  obligatorio al crear la cuenta. Tipos: CC, TI, CE, PPT y pasaporte. Se guarda
  sin puntos ni espacios (solo digitos, o letras y digitos en pasaporte). Si no
  sirve, el mensaje dice por que: que lleva letras, o cuantos digitos tiene y
  cuantos deberia tener (entre 5 y 12; un pasaporte, entre 5 y 15 caracteres).
  Sale en la lista de inscritos y en el CSV, para el kit, el cronometraje y el
  seguro.
  Las cuentas creadas antes no lo tienen: *Mi cuenta* les muestra un aviso y el
  servidor no las deja inscribirse (409) hasta que lo completen.

### Copias de la base

En produccion el servidor hace solo una copia de la base al dia
(D57, `server/utils/copias.js`): en caliente,
comprobada y guardando las ultimas 14 en `data/backups/`. `npm run backup`
hace una a mano (se corre antes de subir cambios). Con `BACKUP_COPIA_DIR` y
`BACKUP_CLAVE` en el `.env`, cada copia va tambien a otra carpeta (Google
Drive), cifrada con AES-256-GCM. `npm run abrir-copia` la abre.

---

## Contenido y apariencia

### Dónde va cada cosa

- **Inicio**: el hero de la marca (fijo, no habla de ningun evento: ver
  D02), el carrusel de proximos eventos, como
  funciona y el ultimo evento realizado: el titulo de esa seccion es el
  nombre del evento ("Último evento realizado" encima; debajo, el dia, la
  fecha y el lugar). Al lado de su foto, un cartel oscuro cuenta "Como fue"
  con el primer parrafo de la novedad que lo nombra en su titulo (sin
  novedad, la descripcion del evento), una hoja de datos (disciplina, lo que
  incluyo, lugar) y los enlaces "Leer la nota", "Ver el evento" y "Ver las
  fotos" si tiene album. Las anteriores, hasta cinco, van en una lista corta
  (fecha, nombre, lugar) con un enlace al archivo completo de la pagina
  Eventos. Asi el inicio no repite las tarjetas de Eventos
  (D40).
- **Como funciona** (inicio): tres pasos a la vista, sin nada que abrir ni
  que contar (D34): numero grande, titulo y una
  frase por paso, unidos por una linea con la meta al final, sin botones ni
  enlaces: la seccion es limpia. Al llegar a ella la pista se corre una vez,
  lenta (unos 5 s): los pasos entran en gris oscuro, la linea avanza tramo por tramo y
  cada numero se enciende en blanco cuando ella llega (la linea de tiempo
  esta comentada en `css/14-secciones.css`). Con "menos movimiento" se ve
  completa y quieta. Hasta el 27 de octubre era el avance de cada persona,
  con un contador "Tu avance N de 3", pasos en tres grises y un "+" para
  abrir cada uno.
- **Eventos**: los proximos, con filtro por disciplina, y debajo todos los ya
  realizados. El mas cercano va en una tarjeta grande (D60, D62): la imagen
  entera a un lado y al otro los datos en filas, como en la boleta del pago.
  **Cuándo** lleva "Faltan N días" y una pista que se llena desde que se
  publico el evento hasta el dia de la carrera; **Cupos**, "Quedan N de M" y
  una barra de hasta 30 bloques: lo ya pagado la llena en verde desde la
  izquierda, con "N inscritos" en verde debajo, y los encendidos son los cupos
  libres (con pocos, en ambar; D65). En un evento solo por equipos los cupos se
  cuentan en equipos ("Quedan 22 de 30 equipos", "8 equipos inscritos") y cada
  bloque es uno (D67). Abajo, el precio con "por persona" o "por equipo de 5" y
  el boton. Una sola tarjeta chica dejaba la pagina vacia.
  Antes los realizados estaban en Novedades y repetidos en el inicio con otro
  titulo y otro formato de fecha.
- **Novedades**: un tablero como Pinterest (D54, D55): columnas donde manda
  la imagen o el video, con su red, el titulo y una frase debajo, siempre a
  la vista. Una novedad desde un enlace abre la publicacion original. Una sin
  foto se ve como una portada con su titulo.
- **Publicar en Novedades desde el panel**: se pega el enlace (Instagram,
  TikTok, YouTube o la pagina de un negocio) y se traen el titulo y la imagen
  si la red lo deja; si no (Instagram casi nunca), se sube la foto o una
  captura desde el celular. El texto de la nota es opcional con enlace. Un
  video de TikTok, YouTube o Instagram se reproduce dentro de Novedades con el
  reproductor de su red, que se abre al tocar la ficha (D61).
- **Detalle de un evento**: fecha y lugar junto al titulo; el panel de la
  derecha es la ficha de compra (precio, cupos, boton), sin repetirlos. Los
  cupos van como en la tarjeta grande (D64, D65): "Quedan N de M", "N
  inscritos" en verde y la misma barra de bloques, encima del reglamento y del
  boton; con pocos, en ambar y "Se están acabando".

### Avisos ocasionales en Novedades

Un aviso (un "proximamente", una convocatoria, un cambio de fecha) se publica
desde **Panel > Novedades** como cualquier novedad (D73), con tres campos más:

- **Etiqueta:** va encima del título en vez de la fecha ("Próximamente").
- **Lleva a un evento:** toda la ficha es un enlace a su página, sin botón. Si el
  evento se cancela, la ficha vuelve a abrir la nota.
- **Esconder después del:** ese día todavía se ve; después sale del tablero sola
  y su dirección sigue sirviendo.

**Poner primero**, en la lista, la pasa adelante de todas. La última que se pone
va de primera, así el orden se arma con un solo botón; **Quitar de primero** la
devuelve a su fecha. El de **12 Horas Running** vive ahí desde D73.

`AVISOS`, en `public/js/avisos.js`, queda para lo que el panel no sube: un video
propio (`video`, MP4 en `public/videos/novedades/`, con su portada en `imagen`).
Cambiarlo es un deploy (y `npm run assets:stamp`). Hoy está vacío.

### Imágenes

- Las fotos van en `public/images/` en WebP. La del hero es
  `festival-2025.webp` (D59: los ganadores del Champion Fitness Festival 2025,
  de noche, con sus cheques), con una version de 960 px
  (`festival-2025-960.webp`). La del festival 2026 y su novedad es
  `festival-2026.webp` (el podio, 1280 px de ancho). La de 12 Horas Running es
  su logo 2026, `12-horas-running-2026.webp` (1200 px).
- El logo de la cabecera (`images/logo.webp`) va a 457 × 88 px, el doble de
  lo que ocupa en pantalla (44 px de alto), en WebP con transparencia: 20 KB
  (D37). Antes pesaba 93 KB a 1354 px y despues 35 KB a 690 px; se baja en
  cada pagina. Lleva `width` y `height`
  en el HTML para que la cabecera no salte mientras carga.
- El original sin comprimir queda en `media-original/`, fuera de `public/`: no se
  sirve, pero no se pierde si hay que reexportar.
- Una imagen de evento o novedad puede ser un enlace `https://` o una foto
  propia del sitio (`images/...`). Nada de `http://` ni rutas con `..`.
- `apple-touch-icon.png` (180 px, pantalla de inicio del iPhone) e
  `images/icono-512.png` (vista previa de enlaces) salen de `images/icono.svg`
  a sangre, sin esquinas: iOS y WhatsApp ponen su propia mascara. Si cambia el
  icono hay que volver a exportarlos.
- Los afiches de avisos ocasionales van aparte, en `public/images/novedades/`
  (y su original en `media-original/novedades/`). Nombres sin espacios.
- Un evento sin foto se ve como un **afiche** de su disciplina: fondo oscuro
  liso, el nombre de la disciplina enorme y hueco ("RUNNING") y su dibujo
  grande, en el color de la disciplina. Los dibujos estan en
  `DISCIPLINE_ICONS` (`public/js/events-common.js`) y los colores en
  `.afiche[data-disciplina]` (`css/04-eventos.css`); una disciplina nueva sin
  dibujo ni color propio usa los de "otro".
- Cada tarjeta de un proximo evento lleva la fecha completa en texto y un
  boton: "Inscribirme" si las inscripciones estan abiertas y hay cupo, "Ver
  evento" si todavia no abren o ya se lleno. Los publicados hace menos de 30
  dias llevan la etiqueta "Nuevo". "Nuevo" y la disciplina van como texto
  en mayuscula encima de la fecha ("NUEVO · RUNNING"), nunca sobre la
  portada: ahi tapaban el logo o la foto del evento. En el detalle y en los
  eventos realizados la disciplina va en el renglon de la fecha. Sin hoja de calendario ni cuenta
  regresiva: el dueño pidio quitarlas (17 de octubre). La tarjeta grande dice
  "Faltan N días" dentro de la fila de la fecha, no encima de la foto (D60).
- En un evento anunciado (sin inscripciones), la ficha ofrece "Enterarme
  primero en Instagram".
- En el inicio, un proximo evento que use la misma foto del hero sale sin ella:
  era la misma imagen dos veces en la misma pantalla. Si hay un solo evento
  proximo, sale en grande (la tarjeta destacada de la pagina Eventos) en vez
  de una tarjeta chica con media seccion vacia.
- El cierre de cada novedad ("¿Te animas a la próxima?") lleva al evento mas
  cercano, con su nombre y su fecha, no a la lista de eventos (esa ya esta en
  el menu). Sin eventos proximos no aparece.

### Tema claro y oscuro

El boton del pie cambia entre los dos y guarda la eleccion en el navegador
(`localStorage`). Si nunca se toca, el sitio sigue la preferencia del sistema y
reacciona si esta cambia.

`public/js/theme.js` se carga en el `<head>` **sin defer** a proposito: tiene que
poner `data-theme` en el `<html>` antes del primer pintado, o cada pagina
empieza con un fogonazo claro. No puede ser un script en linea porque la CSP
solo acepta javascript servido desde el propio sitio.

Los dos temas usan **grises neutros, sin tinte azul** (D31). El azul del logo es
el unico color: botones, enlaces, foco y marca. Nada de degradados, rayas ni
bordes de color a un lado de las tarjetas.

Los colores no son una inversion automatica, estan medidos uno a uno: en
oscuro, texto 15:1 y apagado 7.3:1 contra la tarjeta, enlaces 8:1 y blanco
sobre el boton 5.0:1. El azul de los datos es otro, porque el del tema claro
sobre fondo oscuro se apaga. Cada cambio de color se revisa con axe-core en
claro y oscuro, computador y celular de 320 px: hoy no hay ningun aviso.
