// Etiquetas de las listas cerradas del servidor (server/utils/validate.js).
// Si se agrega una opcion alla, hay que agregar su etiqueta aqui.
const CATEGORY_LABELS = {
  running: 'Running',
  crossfit: 'CrossFit',
  funcional: 'Funcional',
  yoga: 'Yoga',
  baile: 'Baile',
  ciclismo: 'Ciclismo',
  otro: 'Otro',
};
const GENDER_LABELS = {
  femenino: 'Femenino',
  masculino: 'Masculino',
  otro: 'Otro',
  prefiero_no_decir: 'Prefiero no decir',
  sin_dato: 'Sin dato',
};
const SHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

// "CC 1.098.765.432": con puntos, como se escribe una cedula. El pasaporte va
// tal cual porque lleva letras.
function formatDocument(type, number) {
  if (!type || !number) return '';
  // Puntos cada tres digitos desde la derecha, sin pasar por Number: un
  // documento que empieza en cero no puede perder ese cero.
  const legible = /^\d+$/.test(number) ? number.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : number;
  return `${type} ${legible}`;
}
// Las horas son siempre las de Colombia, no las del reloj de quien mira: con un celular
// en hora de Venezuela el evento salia una hora mas tarde. Colombia no cambia de hora.
const ZONA = 'America/Bogota';
// Se lee con getUTC...: el dia, el mes, el ano y la hora de Colombia.
const enColombia = (fecha) => new Date(new Date(fecha).getTime() - 5 * 3600000);
const diaColombia = (fecha) => enColombia(fecha).toISOString().slice(0, 10);
const anoColombia = (fecha) => enColombia(fecha).getUTCFullYear();
// De un campo datetime-local ("2026-12-12T06:00"), escrito en hora de Colombia.
const desdeColombia = (valor) => new Date(`${valor}-05:00`);

// Todas las fechas del sitio salen de estas funciones, con la hora en formato
// de 12 horas como se dice en Colombia. Antes las tarjetas decian "09:00" y el
// detalle del mismo evento "9:00 a. m.".
// Con espacios que no se cortan: en el celular "7:00 p. m." se partia y
// "p. m." quedaba solo en el renglon de abajo.
function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA }).replace(/\s/g, '\u00a0');
}

// "nov", sin el punto que agregan algunos navegadores.
function shortMonth(date) {
  return date.toLocaleDateString('es', { month: 'short', timeZone: ZONA }).replace('.', '');
}

// "8 nov 2026"
function formatShortDate(iso) {
  const date = new Date(iso);
  return `${enColombia(date).getUTCDate()} ${shortMonth(date)} ${anoColombia(date)}`;
}

// "8 nov 2026 · 9:00 a. m.", para tablas y listas.
function formatDate(iso) {
  return `${formatShortDate(iso)} · ${formatTime(iso)}`;
}

// La hora de un evento, o "Hora por confirmar" si el organizador lo anuncio
// sin ella: mejor decirlo que mostrar una hora que nadie dio. Con hora de fin
// (D81): "7:00 p. m. a 7:00 a. m. del domingo".
function eventTime(event) {
  if (event.time_confirmed === 0) return 'Hora por confirmar';
  const inicio = formatTime(event.starts_at);
  if (!event.ends_at) return inicio;
  const fin = new Date(event.ends_at);
  const otroDia = diaColombia(fin) !== diaColombia(event.starts_at);
  return `${inicio} a ${formatTime(event.ends_at)}${otroDia ? ` del ${fin.toLocaleDateString('es-CO', { weekday: 'long', timeZone: ZONA })}` : ''}`;
}

// "12 dic 2026 · Hora por confirmar", para tablas y cabeceras.
function formatEventDate(event) {
  return `${formatShortDate(event.starts_at)} · ${eventTime(event)}`;
}

// Anunciado pero todavia sin inscripciones: sin precio ni cupos que mostrar.
function registrationOpen(event) {
  return event.registration_open !== 0;
}

// Los dias que escribe la organizacion (AAAA-MM-DD) son dias de Colombia, vea
// quien vea la pagina (D73). Colombia no cambia de hora: siempre UTC-5.
function hoyEnColombia() {
  return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
}

// "5 de diciembre de 2026", a mediodia de alla: a medianoche se correria al dia
// anterior.
function formatDia(dia) {
  return formatDayMonth(`${dia}T12:00:00-05:00`);
}

// Ya paso el ultimo dia para inscribirse (D73). El servidor lo revisa igual.
function inscripcionesCerradas(event) {
  return Boolean(event.inscripciones_hasta) && hoyEnColombia() > event.inscripciones_hasta;
}

function inscripcionesAbiertas(event) {
  return registrationOpen(event) && !inscripcionesCerradas(event);
}

// Se cerraron a mano con gente adentro: ya no es un evento "por abrir".
const cerroAMano = (event) => !registrationOpen(event) && event.registered_count > 0;

const textoSinInscripciones = (event) => (inscripcionesCerradas(event) || cerroAMano(event) ? 'Inscripciones cerradas' : 'Inscripciones muy pronto');

// Empezo y no ha terminado. Sin hora de fin (D81) se toma un dia: 12 Horas corre
// toda la noche y en ese rato el evento todavia no es uno ya realizado.
function enCurso(iso, fin) {
  const ahora = Date.now();
  const inicio = new Date(iso).getTime();
  return ahora >= inicio && ahora < (fin ? new Date(fin).getTime() : inicio + 86400000);
}

// Mercado Pago tiene el pago en proceso (PSE, transferencia o una tarjeta en
// revision): el cupo esta guardado y no se paga de nuevo (D52).
const MP_EN_PROCESO = ['pending', 'in_process', 'authorized'];
function pagoEnProceso(reg) {
  return reg?.status === 'pending' && MP_EN_PROCESO.includes(reg.mp_status);
}

// --- Rama, edad y composicion -------------------------------------------------
// Aqui solo se avisa. El servidor no deja pasar la edad (D46) ni la composicion
// (D81); la rama sigue solo avisando (D13).

const cuentaTexto = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// "Hombres 2 de 3 · Mujeres 1 de 2". comp viene de la sala del equipo:
// { hombres, mujeres, otros, regla: { men, women } | null }.
function compositionSummary(comp) {
  const partes = [];
  const r = comp.regla || {};
  partes.push(r.men != null ? `Hombres ${comp.hombres} de ${r.men}` : `Hombres ${comp.hombres}`);
  partes.push(r.women != null ? `Mujeres ${comp.mujeres} de ${r.women}` : `Mujeres ${comp.mujeres}`);
  if (comp.otros) partes.push(`${comp.otros} sin especificar`);
  return partes.join(' · ');
}

// Lo que falta o sobra frente a la regla, o '' si cuadra o no hay regla.
function compositionNote(comp) {
  const r = comp && comp.regla;
  if (!r) return '';
  const faltan = [];
  const sobran = [];
  if (r.men != null && comp.hombres < r.men) faltan.push(cuentaTexto(r.men - comp.hombres, 'hombre', 'hombres'));
  if (r.women != null && comp.mujeres < r.women) faltan.push(cuentaTexto(r.women - comp.mujeres, 'mujer', 'mujeres'));
  if (r.men != null && comp.hombres > r.men) sobran.push(cuentaTexto(comp.hombres - r.men, 'hombre', 'hombres'));
  if (r.women != null && comp.mujeres > r.women) sobran.push(cuentaTexto(comp.mujeres - r.women, 'mujer', 'mujeres'));
  const textos = [];
  if (faltan.length) textos.push(`${faltan.length === 1 && /^1 /.test(faltan[0]) ? 'Falta' : 'Faltan'} ${faltan.join(' y ')}`);
  if (sobran.length) textos.push(`hay ${sobran.join(' y ')} de más`);
  if (!textos.length) return '';
  const frase = textos.join('; ');
  return `${frase.charAt(0).toUpperCase()}${frase.slice(1)}.`;
}

// Carteles de equipo (css/05-cuenta.css): la tinta sale del numero del
// equipo y se repite cada ocho (01 cian, 02 magenta...).
function tintaDeEquipo(numero) {
  const n = Number.parseInt(numero, 10);
  return n > 0 ? `tinta-${((n - 1) % 8) + 1}` : 'tinta-0';
}

// Los puestos del equipo como barras: llenas las que ya pagaron.
function barrasDeCupo(llenos, total) {
  const barras = document.createElement('span');
  barras.className = 'cartel-barras';
  barras.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < Math.min(total, 12); i += 1) {
    const barra = document.createElement('span');
    if (i < llenos) barra.className = 'is-lleno';
    barras.append(barra);
  }
  return barras;
}

// Edad que tendra la persona el dia del evento.
function ageAt(birthDate, iso) {
  if (!birthDate) return null;
  const dia = diaColombia(iso);
  const edad = Number(dia.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return dia.slice(5) < birthDate.slice(5, 10) ? edad - 1 : edad;
}

// Por que una subcategoria no le corresponde a una persona: ['rama'],
// ['edad'], los dos, o [] si le corresponde (o no se puede saber).
function divisionMismatch(sub, { gender, age }) {
  const motivos = [];
  if ((sub.branch === 'femenina' && gender !== 'femenino') || (sub.branch === 'masculina' && gender !== 'masculino')) motivos.push('rama');
  if (age != null && ((sub.age_min != null && age < sub.age_min) || (sub.age_max != null && age > sub.age_max))) motivos.push('edad');
  return motivos;
}

// La subcategoria (con rama y edades) a partir de su id, en las categorias
// de un evento.
function findSubdivision(divisions, id) {
  for (const cat of divisions || []) {
    const sub = cat.subcategories.find((s) => s.id === id);
    if (sub) return sub;
  }
  return null;
}

// SQLite guarda datetime('now') como "YYYY-MM-DD HH:MM:SS" en UTC y sin zona.
// Hay que pasarlo a ISO antes de parsearlo, o algunos navegadores fallan.
function sqlToIso(value) {
  return `${String(value).replace(' ', 'T')}Z`;
}


// Para noticias y eventos ya realizados: la hora no aporta nada.
function formatDayMonth(iso) {
  return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric', timeZone: ZONA });
}

// Para el detalle de un evento: con el dia de la semana la persona sabe si le
// toca pedir permiso en el trabajo sin abrir el calendario.
function capitalize(texto) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function formatWeekday(iso, { year = true } = {}) {
  const opciones = { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONA };
  if (year) opciones.year = 'numeric';
  return capitalize(new Date(iso).toLocaleDateString('es-CO', opciones));
}

// "Domingo"
function weekdayName(iso) {
  return capitalize(new Date(iso).toLocaleDateString('es-CO', { weekday: 'long', timeZone: ZONA }));
}

// Cupos libres. null cuando el evento no tiene limite: "cupo ilimitado" no le
// ayuda a nadie a decidir, asi que en ese caso no se dice nada.
function spotsLeft(event) {
  if (!event.capacity) return null;
  return Math.max(0, event.capacity - (event.registered_count || 0));
}

// Lo que se paga por inscribirse. En un evento por equipos el capitan paga la
// plaza completa (D67), asi que se muestra el precio del equipo.
function precioDeInscripcion(event) {
  return event.price_cents * (event.team_size || 1);
}

const unidadDeCupos = (event) => (!event.team_size ? '' : event.team_size === 2 ? 'parejas' : 'equipos');

// Los cupos en la unidad en que se venden: en un evento por equipos se cuentan
// equipos, que es lo que paga cada capitan (D67).
function cuposDe(event, left) {
  const n = event.team_size || 1;
  return {
    quedan: Math.floor(left / n),
    total: Math.floor(event.capacity / n),
    ocupados: Math.ceil((event.capacity - left) / n),
    unidad: unidadDeCupos(event),
  };
}

// Lo recaudado, separado por lo que entro: es el detalle del mismo numero en la
// mesa de control, en Inscritos y en el Resumen del admin (D78).
function detalleDeRecaudo({ inscripciones, polizas, camisetas }, currency) {
  const aparte = [
    camisetas ? `${formatMoney(camisetas, currency)} camisetas` : '',
    polizas ? `${formatMoney(polizas, currency)} pólizas` : '',
  ].filter(Boolean);
  return aparte.length ? [`${formatMoney(inscripciones, currency)} inscripciones`, ...aparte].join(' · ') : 'Solo pagos aprobados';
}

// "Quedan 110 de 150", "Quedan 22 de 30 equipos" o "Cupo lleno".
function textoDeCupos(event, left) {
  if (left === 0) return 'Cupo lleno';
  const { quedan, total, unidad } = cuposDe(event, left);
  return `Quedan ${quedan} de ${total}${unidad ? ` ${unidad}` : ''}`;
}

// "10 / 150" o "2 / 30 equipos", para las tablas del panel y del admin.
function cuposPagados(event) {
  const { ocupados, total, unidad } = cuposDe(event, spotsLeft(event));
  return `${ocupados} / ${total}${unidad ? ` ${unidad}` : ''}`;
}

// "40 inscritos" u "8 equipos inscritos": lo que ya se pago, en verde como su
// parte de la barra. Sin nadie todavia, nada.
function notaDeInscritos(event, left) {
  const { ocupados: n, unidad } = cuposDe(event, left);
  if (!n) return '';
  if (unidad === 'equipos') return n === 1 ? '1 equipo inscrito' : `${n} equipos inscritos`;
  if (unidad === 'parejas') return n === 1 ? '1 pareja inscrita' : `${n} parejas inscritas`;
  return `${n} ${n === 1 ? 'inscrito' : 'inscritos'}`;
}

// "Quedan 46 cupos", "Últimos 3 equipos" o "Cupo lleno". Se avisa que se acaba
// cuando queda el 15% o menos, con un piso de 5 para los eventos chicos.
function createSpotsTag(event) {
  const left = spotsLeft(event);
  if (left === null) return null;
  const { quedan, unidad } = cuposDe(event, left);

  const tag = document.createElement('span');
  tag.className = 'spots-tag';
  if (left === 0) {
    tag.classList.add('spots-tag--full');
    tag.textContent = 'Cupo lleno';
  } else if (left <= Math.max(5, Math.ceil(event.capacity * 0.15))) {
    tag.classList.add('spots-tag--low');
    if (unidad === 'parejas') tag.textContent = quedan <= 1 ? 'Última pareja' : `Últimas ${quedan} parejas`;
    else if (quedan <= 1) tag.textContent = unidad === 'equipos' ? 'Último equipo' : 'Último cupo';
    else tag.textContent = `Últimos ${quedan} ${unidad || 'cupos'}`;
  } else {
    tag.textContent = `Quedan ${quedan} ${unidad || 'cupos'}`;
  }
  return tag;
}

// El peso colombiano no se escribe con centavos: "$ 60.000", no "$ 60.000,00".
const ZERO_DECIMAL_DISPLAY = new Set(['COP', 'CLP', 'JPY', 'PYG']);

function formatMoney(cents, currency) {
  const code = (currency || 'cop').toUpperCase();
  const decimals = ZERO_DECIMAL_DISPLAY.has(code) ? 0 : 2;
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: code,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(cents / 100);
}

function formatPrice(cents, currency) {
  if (!cents) return 'Gratis';
  return formatMoney(cents, currency);
}

// Un dibujo por disciplina para los eventos sin foto. Antes todos llevaban la
// misma mancuerna: una clase de yoga y una carrera se veian iguales. Cada uno
// es una lista de [etiqueta, atributos] que se arma con createElementNS, como
// los iconos del editor de categorias: ni el marcado fijo pasa por innerHTML.
const DISCIPLINE_ICONS = {
  // Pesa rusa: asa ancha de tope plano y cuerpo redondo con base plana (con
  // asa en U y cuerpo circular parecia un candado).
  crossfit: [['path', { d: 'M8.1 10.3 7.5 6.7a1.9 1.9 0 0 1 1.9-2.2h5.2a1.9 1.9 0 0 1 1.9 2.2l-.6 3.6' }], ['path', { d: 'M7 19.6A6.5 6.5 0 1 1 17 19.6z' }]],
  // Mancuerna
  funcional: [['path', { d: 'M6.5 6.5v11M4 9v6M17.5 6.5v11M20 9v6M6.5 12h11' }]],
  // Corredor
  running: [['circle', { cx: 15, cy: 4.5, r: 2 }], ['path', { d: 'M6.5 9.5 9.5 8h4l2.5 3h3' }], ['path', { d: 'M13.5 8 11 13l2.5 3-1 5' }], ['path', { d: 'M11 13l-3 2H5' }]],
  // Flor de loto
  yoga: [['path', { d: 'M12 4c-2.4 2.5-2.4 7 0 10 2.4-3 2.4-7.5 0-10z' }], ['path', { d: 'M12 14c-2.5-.5-6-2.5-7-6 3 0 6 2 7 6zM12 14c2.5-.5 6-2.5 7-6-3 0-6 2-7 6z' }], ['path', { d: 'M4 17c2.5 1.5 5 2 8 2s5.5-.5 8-2' }]],
  // Nota musical
  baile: [['path', { d: 'M9 18V5l11-2v13' }], ['circle', { cx: 6, cy: 18, r: 3 }], ['circle', { cx: 17, cy: 16, r: 3 }]],
  // Bicicleta
  ciclismo: [['circle', { cx: 6, cy: 16, r: 3.5 }], ['circle', { cx: 18, cy: 16, r: 3.5 }], ['path', { d: 'M6 16l4-8h5l3 8M10 8l3 8h-3' }]],
  // Medalla
  otro: [['circle', { cx: 12, cy: 15, r: 5 }], ['path', { d: 'M9 10.5 6.5 3H10l2 4.5L14 3h3.5L15 10.5' }]],
};
// Las novedades no tienen disciplina: van con un megafono.
const NEWS_ICON = [['path', { d: 'M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1z' }], ['path', { d: 'M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11' }]];

// El espacio de nombres va escrito: SVG_NS vive en charts.js, que no se carga
// en las paginas publicas, y declararlo aqui tambien romperia las del panel.
function createLineIcon(parts) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const base = {
    viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  };
  for (const [k, v] of Object.entries(base)) svg.setAttribute(k, String(v));
  for (const [tag, attrs] of parts) {
    const part = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) part.setAttribute(k, String(v));
    svg.append(part);
  }
  return svg;
}

// Sin foto, un evento se ve como un afiche: el color de su disciplina, su
// nombre enorme y hueco, y el dibujo grande. Antes era un dibujito chico sobre
// un panel rayado y todo se veia igual de soso. Lo que no tiene disciplina
// (una novedad) conserva el panel con su icono.
function createEventImagePlaceholder(item, className = 'event-card-image') {
  const image = document.createElement('div');
  image.className = `${className} media-empty`;
  if (!item.category) {
    image.append(createLineIcon(NEWS_ICON));
    return image;
  }
  image.classList.add('afiche');
  image.dataset.disciplina = DISCIPLINE_ICONS[item.category] ? item.category : 'otro';
  const palabra = document.createElement('span');
  palabra.className = 'afiche-palabra';
  palabra.setAttribute('aria-hidden', 'true');
  palabra.textContent = CATEGORY_LABELS[item.category] || 'Evento';
  const dibujo = createLineIcon(DISCIPLINE_ICONS[item.category] || DISCIPLINE_ICONS.otro);
  dibujo.classList.add('afiche-dibujo');
  image.append(palabra, dibujo);
  return image;
}

// Dias de calendario hasta una fecha (0 es hoy, negativo ya paso): un evento
// del sabado temprano visto el viernes en la noche esta a 1 dia.
function daysUntil(iso) {
  return Math.round((Date.parse(diaColombia(iso)) - Date.parse(diaColombia(new Date()))) / 86400000);
}

// Un parrafo corto, cortado en una palabra entera.
function excerpt(texto, largo = 220) {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
  if (limpio.length <= largo) return limpio;
  return `${limpio.slice(0, largo).replace(/\s+\S*$/, '')}…`;
}

// La foto va limpia: la disciplina se dice en el renglon de datos. Hasta el
// 26 de octubre iba en una etiqueta encima de la foto, que tapaba el logo o el
// afiche y es de plantilla.
function createEventImage(event, className = 'event-card-image') {
  if (!event.image_url) return createEventImagePlaceholder(event, className);

  const wrap = document.createElement('div');
  wrap.className = className;
  const img = document.createElement('img');
  img.src = event.image_url;
  img.alt = '';
  img.loading = 'lazy';
  img.onerror = () => {
    wrap.replaceWith(createEventImagePlaceholder(event, className));
  };
  wrap.append(img);
  return wrap;
}

// destacado: la tarjeta grande del proximo evento en la pagina de Eventos,
// con la descripcion y un boton.
function createEventCard(event, { destacado = false } = {}) {
  const card = document.createElement('a');
  card.className = destacado ? 'event-card event-card--destacado' : 'event-card';
  card.href = `/eventos/${encodeURIComponent(event.id)}`;
  card.dataset.category = event.category || 'otro';

  const body = document.createElement('div');
  body.className = 'event-card-body';

  // La fecha completa y la hora: "Sábado, 12 de diciembre · Hora por
  // confirmar". El año solo si no es este.
  const otroAno = anoColombia(event.starts_at) !== anoColombia(new Date());
  const partes = [formatWeekday(event.starts_at, { year: otroAno }), eventTime(event)];
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = partes.join(' · ');

  const title = document.createElement('h3');
  title.textContent = event.title;

  const location = document.createElement('span');
  location.className = 'location';
  location.textContent = event.location;

  const footerRow = document.createElement('div');
  footerRow.className = 'footer-row';

  // Al pie va lo que decide si te inscribes hoy o manana: el precio y cuantos
  // cupos quedan. El organizador sigue en el detalle; aqui era el mismo nombre
  // repetido en todas las tarjetas. Si todavia no abren, solo eso.
  if (inscripcionesAbiertas(event)) {
    const price = document.createElement('span');
    price.className = 'price-tag';
    price.textContent = formatPrice(precioDeInscripcion(event), event.currency);
    footerRow.append(price);
    const spots = createSpotsTag(event);
    if (spots) footerRow.append(spots);
  } else {
    const pronto = document.createElement('span');
    pronto.className = 'estado-pronto';
    pronto.textContent = textoSinInscripciones(event);
    footerRow.append(pronto);
  }

  // "Nuevo" y la disciplina van encima de la fecha, no sobre la portada:
  // encima de la imagen tapaban el logo o el afiche del evento.
  const etiquetas = document.createElement('div');
  etiquetas.className = 'event-card-tags';
  if (esNuevo(event)) {
    const nuevo = document.createElement('span');
    nuevo.className = 'badge-nuevo';
    nuevo.textContent = 'Nuevo';
    etiquetas.append(nuevo);
  }
  if (CATEGORY_LABELS[event.category]) {
    const disciplina = document.createElement('span');
    disciplina.className = 'tag-disciplina';
    disciplina.textContent = CATEGORY_LABELS[event.category];
    etiquetas.append(disciplina);
  }
  if (etiquetas.childElementCount) body.append(etiquetas);
  if (destacado) {
    body.append(title);
    if (event.description) {
      const desc = document.createElement('p');
      desc.className = 'event-card-desc';
      desc.textContent = excerpt(event.description);
      body.append(desc);
    }
    body.append(datosDestacado(event, partes.join(' · ')), precioDestacado(event));
  } else {
    body.append(meta, title, location, footerRow);
  }

  // Cada tarjeta invita a entrar: con inscripciones abiertas y cupo, a
  // inscribirse; si todavia no abren o ya se lleno, a ver el evento (ahi esta
  // como enterarse primero).
  const abierto = inscripcionesAbiertas(event) && spotsLeft(event) !== 0;
  const ir = document.createElement('span');
  ir.className = abierto ? 'event-card-cta' : 'event-card-cta event-card-cta--suave';
  ir.textContent = abierto ? 'Inscribirme' : 'Ver evento';
  body.append(ir);

  card.append(createEventImage(event, 'event-card-image'), body);
  return card;
}

// La tarjeta grande (D60): lo que hay que saber en filas, como en la boleta
// del pago, y no en renglones sueltos de letra chica. Cuando con la cuenta
// regresiva, donde, y cuantos cupos quedan.
function datosDestacado(event, cuando) {
  const lista = document.createElement('dl');
  lista.className = 'destacado-datos';
  // Cada fila: el dato, su barra si la tiene, y debajo una nota corta.
  const fila = (etiqueta, valor, { nota, clase, barra } = {}) => {
    const div = document.createElement('div');
    if (clase) div.className = clase;
    const dt = document.createElement('dt');
    dt.textContent = etiqueta;
    const dd = document.createElement('dd');
    dd.textContent = valor;
    if (barra) dd.append(barra);
    if (nota) {
      const small = document.createElement('small');
      small.textContent = nota;
      dd.append(small);
    }
    div.append(dt, dd);
    lista.append(div);
  };
  const dias = daysUntil(event.starts_at);
  const falta = dias === 0 ? 'Es hoy' : dias === 1 ? 'Es mañana' : dias > 1 ? `Faltan ${dias} días` : '';
  fila('Cuándo', cuando, { nota: falta, barra: barraDeCuenta(event) });
  fila('Dónde', event.location);
  if (inscripcionesAbiertas(event)) {
    const left = spotsLeft(event);
    if (left !== null) {
      const pocos = left > 0 && left <= Math.max(5, Math.ceil(event.capacity * 0.15));
      fila('Cupos', textoDeCupos(event, left), {
        nota: pocos ? 'Se están acabando' : notaDeInscritos(event, left),
        clase: pocos ? 'is-pocos' : left < event.capacity ? 'con-gente' : '',
        barra: barraDeCupos(event, left),
      });
    }
  }
  return lista;
}

// --- Barras de la tarjeta grande (D62) ------------------------------------------
// La cuenta regresiva como una pista: se llena desde que se publico el evento
// hasta el dia de la carrera. Mientras mas se acerca, mas llena.
function barraDeCuenta(event) {
  const inicio = event.created_at ? new Date(sqlToIso(event.created_at)).getTime() : NaN;
  const fin = new Date(event.starts_at).getTime();
  if (!Number.isFinite(inicio) || !(fin > inicio) || fin < Date.now()) return null;
  const avance = Math.min(1, Math.max(0.02, (Date.now() - inicio) / (fin - inicio)));
  const pista = document.createElement('span');
  pista.className = 'barra-pista';
  pista.setAttribute('aria-hidden', 'true');
  const lleno = document.createElement('span');
  lleno.className = 'barra-pista-lleno';
  lleno.style.setProperty('--avance', avance.toFixed(4));
  pista.append(lleno);
  return pista;
}

// Los cupos como una barra de hasta 30 bloques, cada uno una parte del cupo
// (en 12 Horas, un equipo de 5). La gente que ya pago la va llenando en verde
// desde la izquierda (D65); los encendidos son los cupos que quedan y, con
// pocos, se ponen ambar. Al aparecer se encienden uno por uno.
function barraDeCupos(event, left) {
  const bloques = Math.min(30, event.capacity);
  let verdes = Math.round(((event.capacity - left) / event.capacity) * bloques);
  // Con el primero que paga ya hay un bloque verde, y mientras quede un cupo
  // queda un bloque encendido.
  if (left < event.capacity && verdes === 0) verdes = 1;
  if (left > 0 && verdes === bloques) verdes = bloques - 1;
  const barra = document.createElement('span');
  barra.className = 'barra-cupos';
  barra.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < bloques; i += 1) {
    const bloque = document.createElement('span');
    bloque.className = i < verdes ? 'barra-cupo is-gente' : 'barra-cupo is-on';
    bloque.style.setProperty('--i', String(i));
    barra.append(bloque);
  }
  return barra;
}

// Abajo, el precio en grande y que es por persona o por equipo; si todavia no
// abren, solo eso.
function precioDestacado(event) {
  const precio = document.createElement('p');
  precio.className = 'destacado-precio';
  const valor = document.createElement('strong');
  if (inscripcionesAbiertas(event)) {
    valor.textContent = formatPrice(precioDeInscripcion(event), event.currency);
    precio.append(valor);
    if (event.price_cents > 0) {
      const por = document.createElement('span');
      const n = event.team_size;
      por.textContent = !n ? 'por persona' : n === 2 ? 'por pareja' : `por equipo de ${n}`;
      precio.append(por);
    }
  } else {
    valor.className = 'is-pronto';
    valor.textContent = textoSinInscripciones(event);
    precio.append(valor);
  }
  return precio;
}

// Publicado hace menos de 30 dias: los que se acaban de agregar se notan.
function esNuevo(event) {
  if (!event.created_at) return false;
  const creado = new Date(sqlToIso(event.created_at));
  return !Number.isNaN(creado.getTime()) && Date.now() - creado.getTime() < 30 * 86400000;
}

// Tarjeta de un evento que ya se realizo. Antes habia dos copias de esta
// funcion (inicio y novedades) y cada una escribia la fecha a su manera.
function createPastEventCard(event) {
  const card = document.createElement('a');
  card.className = 'past-card';
  card.href = `/eventos/${encodeURIComponent(event.id)}`;

  card.append(createEventImage(event, 'past-card-image'));

  const body = document.createElement('div');
  body.className = 'past-card-body';

  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = [formatDayMonth(event.starts_at), CATEGORY_LABELS[event.category]].filter(Boolean).join(' · ');

  const heading = document.createElement('h3');
  heading.textContent = event.title;

  const place = document.createElement('p');
  place.textContent = event.location || '';

  body.append(meta, heading, place);
  card.append(body);
  return card;
}

// Tarjeta de indicador de los paneles (admin, organizador, inscritos). Antes
// cada pagina la armaba por su cuenta. Las cifras largas ("$ 5.175.000")
// llevan una clase para achicarse en el celular sin partirse.
function createKpiTile(label, value, sub, alerta = false) {
  const tile = document.createElement('div');
  tile.className = alerta ? 'kpi kpi--alerta' : 'kpi';
  const parts = [['kpi-label', label], ['kpi-value', value], ['kpi-sub', sub]];
  for (const [className, text] of parts) {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = text;
    tile.append(span);
  }
  if (String(value).length > 9) tile.querySelector('.kpi-value').classList.add('kpi-value--long');
  return tile;
}

// --- Videos de las redes (D61) ---------------------------------------------------
// El reproductor oficial de la publicacion de un enlace, para verla dentro del
// sitio: un video de TikTok, de YouTube o una publicacion de Instagram.
// Devuelve la red, la direccion del reproductor y su proporcion (ancho/alto),
// o null si el enlace no es un video que se pueda poner (un perfil, un enlace
// corto de TikTok).
function reproductorDe(enlace, { autoplay = false } = {}) {
  let url;
  try {
    url = new URL(enlace);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host === 'tiktok.com') {
    const id = url.pathname.match(/\/video\/(\d{8,25})/)?.[1];
    if (!id) return null;
    return { red: 'TikTok', proporcion: 9 / 16, src: `https://www.tiktok.com/player/v1/${id}?music_info=1&description=1&rel=0${autoplay ? '&autoplay=1' : ''}` };
  }
  if (host === 'youtube.com' || host === 'youtu.be') {
    const corto = url.pathname.startsWith('/shorts/');
    const id = host === 'youtu.be' ? url.pathname.slice(1)
      : corto || url.pathname.startsWith('/embed/') ? url.pathname.split('/')[2] : url.searchParams.get('v');
    if (!/^[\w-]{11}$/.test(id || '')) return null;
    return { red: 'YouTube', proporcion: corto ? 9 / 16 : 16 / 9, src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1${autoplay ? '&autoplay=1' : ''}` };
  }
  if (host === 'instagram.com') {
    const m = url.pathname.match(/^\/(p|reel|reels|tv)\/([\w-]{5,40})/);
    if (!m) return null;
    const tipo = m[1] === 'reels' ? 'reel' : m[1];
    // El de Instagram trae arriba la cuenta y abajo los "me gusta": es mas
    // alto que la foto o el video.
    return { red: 'Instagram', proporcion: tipo === 'p' ? 4 / 5.6 : 9 / 19, src: `https://www.instagram.com/${tipo}/${m[2]}/embed/` };
  }
  return null;
}

// El iframe del reproductor, con lo que cada red necesita para sonar, irse a
// pantalla completa y saber desde que sitio se ve (YouTube lo exige).
function crearReproductor(rep, titulo) {
  const iframe = document.createElement('iframe');
  iframe.src = rep.src;
  iframe.title = `Video de ${rep.red}: ${titulo}`;
  iframe.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.loading = 'lazy';
  return iframe;
}

// --- Boleta de la inscripcion (D56) ---------------------------------------------
// El mismo dibujo en dos momentos: antes de pagar es el resumen, que se llena
// mientras la persona completa el formulario, y despues es la confirmacion,
// con el sello. Como la boleta de una carrera: el evento arriba, una linea
// picada, lo que se compro y el total en grande.
// filas: [[etiqueta, valor, tenue]]; tenue es un valor que todavia falta.
function crearBoleta({ kicker = 'Tu inscripción', titulo, fecha, horaConfirmada = true, lugar, filas = [], total, sello, tonoSello = 'ok' }) {
  const nuevo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const boleta = nuevo('section', sello ? 'boleta boleta--sellada' : 'boleta');
  boleta.setAttribute('aria-label', kicker);
  const cuando = [formatWeekday(fecha, { year: false }), horaConfirmada ? formatTime(fecha) : 'Hora por confirmar', lugar]
    .filter(Boolean).join(' · ');
  const cabeza = nuevo('div', 'boleta-cabeza');
  cabeza.append(nuevo('span', 'boleta-kicker', kicker), nuevo('p', 'boleta-titulo', titulo), nuevo('p', 'boleta-cuando', cuando));
  boleta.append(cabeza);
  if (filas.length) {
    const lista = nuevo('dl', 'boleta-filas');
    for (const [etiqueta, valor, tenue] of filas) {
      const fila = nuevo('div', tenue ? 'is-tenue' : '');
      fila.append(nuevo('dt', '', etiqueta), nuevo('dd', '', valor));
      lista.append(fila);
    }
    boleta.append(lista);
  }
  if (total) {
    const pie = nuevo('p', 'boleta-total');
    pie.append(nuevo('span', '', 'Total'), nuevo('strong', '', total));
    boleta.append(pie);
  }
  if (sello) boleta.append(nuevo('span', `boleta-sello boleta-sello--${tonoSello}`, sello));
  return boleta;
}

// La invitacion a un equipo: el enlace de su evento con el codigo
// (/eventos/12?equipo=K7P2QX). En el celular abre el menu de compartir
// (WhatsApp...); en el computador se copia. Devuelve 'compartida', 'copiada' o
// 'error', para que el boton lo diga.
async function compartirInvitacion({ eventoId, evento, equipo, codigo }) {
  const url = `${window.location.origin}/eventos/${encodeURIComponent(eventoId)}?equipo=${encodeURIComponent(codigo)}`;
  const texto = `Únete a ${equipo} en ${evento}. El equipo ya está pago: entra con el código ${codigo}.`;
  if (navigator.share) {
    try {
      await navigator.share({ title: evento, text: texto, url });
    } catch {
      // Cerro el menu de compartir: no es un error.
    }
    return 'compartida';
  }
  try {
    await navigator.clipboard.writeText(`${texto} ${url}`);
    return 'copiada';
  } catch {
    return 'error';
  }
}

// Mensaje dentro de una grilla vacia o que no pudo cargar.
function showGridMessage(grid, message) {
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.textContent = message;
  grid.replaceChildren(empty);
}
