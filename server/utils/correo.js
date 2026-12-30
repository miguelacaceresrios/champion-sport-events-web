// Correos del sitio, por la API de Brevo (docs/decisiones.md D41): el enlace
// de "Olvide mi contrasena" y la inscripcion confirmada (avisos.js, D53).
//
// Sin BREVO_API_KEY y CORREO_REMITENTE no sale nada: en desarrollo el correo
// se escribe en data/logs/correos-dev.log (para probar sin cuenta; la suite de
// seguridad lo lee) y en produccion queda una linea en el registro de
// errores. Nunca se registra la clave ni el cuerpo del correo en produccion.
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const { DIR_REGISTROS } = require('./errorLog');
const { enlaceDeRed } = require('./ajustes');

const BANDEJA_DEV = path.join(DIR_REGISTROS, 'correos-dev.log');

const escapar = (texto) => String(texto).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// Lanza si el proveedor no lo acepta; quien llama decide que hacer.
async function enviarCorreo({ para, nombre, asunto, html, texto }) {
  if (!config.correo.activo) {
    if (config.isProd) throw new Error('Sin BREVO_API_KEY o CORREO_REMITENTE: el correo no se envio.');
    fs.mkdirSync(DIR_REGISTROS, { recursive: true });
    fs.appendFileSync(BANDEJA_DEV, `${JSON.stringify({ en: new Date().toISOString(), para, asunto, texto })}\n`);
    return;
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': config.correo.brevoKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: config.correo.nombre, email: config.correo.remitente },
      to: [nombre ? { email: para, name: nombre } : { email: para }],
      subject: asunto,
      htmlContent: html,
      textContent: texto,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Brevo respondio ${res.status}`);
}

// El correo con el enlace para poner una contrasena nueva. Corto y en texto
// claro: un boton y, debajo, el enlace escrito por si el boton no abre.
function correoDeRecuperacion(nombre, url) {
  const pila = String(nombre || '').trim().split(/\s+/)[0] || '';
  const saludo = pila ? `Hola, ${pila}:` : 'Hola:';
  const texto = [
    saludo,
    '',
    'Recibimos una solicitud para cambiar la contraseña de tu cuenta en Champion Sport Events. Entra a este enlace para crear una nueva:',
    '',
    url,
    '',
    'El enlace sirve una sola vez y vence en 1 hora. Si no pediste este cambio, ignora este correo: tu contraseña sigue igual.',
  ].join('\n');
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f2f2f3;font-family:Arial,Helvetica,sans-serif;color:#141416">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dcdce0;border-radius:4px;padding:28px">
    <p style="margin:0 0 18px;font-size:13px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#6b6b73">Champion Sport Events</p>
    <p style="margin:0 0 12px;font-size:16px">${escapar(saludo)}</p>
    <p style="margin:0 0 22px;font-size:16px;line-height:1.5">Recibimos una solicitud para cambiar la contraseña de tu cuenta. Toca el botón para crear una nueva:</p>
    <p style="margin:0 0 22px"><a href="${escapar(url)}" style="display:inline-block;padding:12px 22px;background:#141416;color:#ffffff;text-decoration:none;font-weight:bold;border-radius:4px">Crear contraseña nueva</a></p>
    <p style="margin:0 0 6px;font-size:13px;color:#6b6b73">Si el botón no abre, copia este enlace:</p>
    <p style="margin:0 0 22px;font-size:13px;word-break:break-all"><a href="${escapar(url)}" style="color:#1746c9">${escapar(url)}</a></p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b6b73">El enlace sirve una sola vez y vence en 1 hora. Si no pediste este cambio, ignora este correo: tu contraseña sigue igual.</p>
  </div>
</body></html>`;
  return { asunto: 'Crea tu nueva contraseña de Champion Sport Events', html, texto };
}

// Fechas y plata como las ve la gente aqui: hora de Colombia, pesos sin
// centavos.
const ZONA = 'America/Bogota';
const formatoFecha = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: ZONA });
const formatoHora = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA });
const plata = (centavos, moneda) => new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: String(moneda || 'cop').toUpperCase(), maximumFractionDigits: 0,
}).format(centavos / 100);

// "Sábado, 12 de diciembre · 7:00 p. m.", o "Hora por confirmar". Con hora de fin
// (D81): "7:00 p. m. a 7:00 a. m. del domingo".
const diaDe = (fecha) => fecha.toLocaleDateString('en-CA', { timeZone: ZONA });
const formatoSemana = new Intl.DateTimeFormat('es-CO', { weekday: 'long', timeZone: ZONA });
function horaDelEvento(d) {
  if (d.time_confirmed === 0) return 'Hora por confirmar';
  const inicio = new Date(d.starts_at);
  if (!d.ends_at) return formatoHora.format(inicio);
  const fin = new Date(d.ends_at);
  const otroDia = diaDe(fin) !== diaDe(inicio);
  return `${formatoHora.format(inicio)} a ${formatoHora.format(fin)}${otroDia ? ` del ${formatoSemana.format(fin)}` : ''}`;
}

function fechaDelEvento(d) {
  const dia = formatoFecha.format(new Date(d.starts_at));
  return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} · ${horaDelEvento(d)}`;
}

// El correo de un inscrito: saludo, una frase, los datos en filas, un recuadro
// opcional y el boton a Mi cuenta. El texto plano dice lo mismo, para quien no
// ve el formato. Lo usan la confirmacion y los recordatorios.
function correoDeInscrito({
  asunto, nombre, intro, filas: todas, recuadro: capitan, camiseta = '', appUrl, boton = 'Ver mi inscripción',
  enlace = '', notaEnlace = 'Todo esto también está en Mi cuenta',
}) {
  const pila = String(nombre || '').trim().split(/\s+/)[0] || '';
  const saludo = pila ? `Hola, ${pila}:` : 'Hola:';
  const filas = todas.filter(Boolean);
  const cuenta = `${String(appUrl || '').replace(/\/+$/, '')}${enlace || '/mi-cuenta'}`;
  const instagram = enlaceDeRed('instagram');

  const texto = [
    saludo,
    '',
    intro,
    '',
    ...filas.map(([k, v]) => `${k}: ${v}`),
    ...(capitan ? ['', capitan] : []),
    ...(camiseta ? ['', `¿Quieres la camiseta oficial? Se compra aparte y se entrega el día del evento: ${camiseta}`] : []),
    '',
    ...(filas.length ? [`${notaEnlace}: ${cuenta}`] : []),
    `¿Dudas? Escríbenos por Instagram: ${instagram}`,
  ].join('\n');

  const fila = ([k, v]) => `<tr><td style="padding:8px 16px 8px 0;font-size:13px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#6b6b73;vertical-align:top;white-space:nowrap">${escapar(k)}</td><td style="padding:8px 0;font-size:16px;vertical-align:top">${escapar(v)}</td></tr>`;
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f2f2f3;font-family:Arial,Helvetica,sans-serif;color:#141416">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #dcdce0;border-radius:4px;padding:28px">
    <p style="margin:0 0 18px;font-size:13px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#6b6b73">Champion Sport Events</p>
    <p style="margin:0 0 12px;font-size:16px">${escapar(saludo)}</p>
    <p style="margin:0 0 18px;font-size:16px;line-height:1.5">${escapar(intro).replace(/\n/g, '<br>')}</p>
    <table role="presentation" style="border-collapse:collapse;margin:0 0 20px;border-top:1px solid #dcdce0;width:100%">${filas.map(fila).join('')}</table>
    ${capitan ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.5;padding:12px 14px;background:#f2f2f3;border-radius:4px">${escapar(capitan)}</p>` : ''}
    <p style="margin:0 0 22px"><a href="${escapar(cuenta)}" style="display:inline-block;padding:12px 22px;background:#141416;color:#ffffff;text-decoration:none;font-weight:bold;border-radius:4px">${escapar(boton)}</a></p>
    ${camiseta ? `<p style="margin:0 0 14px;font-size:14px;line-height:1.5">¿Quieres la camiseta oficial? Se compra aparte y se entrega el día del evento. <a href="${escapar(camiseta)}" style="color:#1746c9">Mírala aquí</a>.</p>` : ''}
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b6b73">¿Dudas? Escríbenos por <a href="${instagram}" style="color:#1746c9">Instagram</a>.</p>
  </div>
</body></html>`;
  return { asunto, html, texto };
}

// "Inscripcion confirmada" (avisos.js): lo que la persona necesita para el dia
// del evento, y al capitan el codigo para que entren sus compañeros (D67).
function correoDeInscripcion(d, appUrl) {
  const pago = d.amount_cents > 0;
  return correoDeInscrito({
    asunto: `Tu inscripción a ${d.title} está confirmada`,
    nombre: d.name,
    intro: pago
      ? `Tu pago quedó aprobado y tu cupo en ${d.title} está confirmado.`
      : `Tu cupo en ${d.title} está confirmado.`,
    filas: [
      ['Fecha', fechaDelEvento(d)],
      ['Lugar', d.location],
      d.division_label ? ['Categoría', d.division_label] : null,
      d.team_name ? ['Equipo', d.team_name] : null,
      d.equipo_poliza_cents ? ['Póliza deportista', 'Incluida'] : null,
      pago ? ['Pagaste', plata(d.amount_cents + d.poliza_cents, d.currency)] : null,
    ],
    recuadro: d.is_captain && d.team_code
      ? `Eres el capitán. El código del equipo es ${d.team_code}: pásaselo a tus compañeros para que entren con «Tengo un código». Ellos no pagan nada y tú los aceptas en Mi cuenta.`
      : d.team_name ? `Tu capitán ya pagó la inscripción de ${d.team_name}.` : '',
    camiseta: d.con_camiseta ? `${String(appUrl || '').replace(/\/+$/, '')}/eventos/${d.event_id}#camiseta` : '',
    appUrl,
  });
}

// Al correo de antes, por si quien lo cambio no fue la persona (D77).
function correoDeCambioDeCorreo(nombre, appUrl) {
  return correoDeInscrito({
    asunto: 'Cambió el correo de tu cuenta',
    nombre,
    intro: 'El correo con el que entras a Champion Sport Events acaba de cambiar. Si fuiste tú, no tienes que hacer nada. Si no, escríbenos por Instagram cuanto antes.',
    filas: [],
    appUrl,
    boton: 'Ir a Mi cuenta',
  });
}

// Los recordatorios (avisos.js, D63): una semana antes y la vispera. Lo que
// dicen sale del evento (fecha, lugar, que incluye) y del equipo de la
// persona: si le faltan integrantes, el codigo para invitarlos.
function correoDeRecordatorio(d, cuando, appUrl) {
  const semana = cuando === 'semana';
  const faltan = d.team_name ? Math.max((d.team_size || 0) - (d.team_pagados || 0), 0) : 0;
  let recuadro = '';
  if (d.team_name && faltan) {
    const falta = faltan === 1 ? 'le falta 1 integrante' : `le faltan ${faltan} integrantes`;
    recuadro = d.is_captain
      ? `A ${d.team_name} ${falta}: pásales el código ${d.team_code}. Entran con «Tengo un código» y tú los aceptas en Mi cuenta.`
      : `A ${d.team_name} ${falta}. Habla con tu capitán.`;
  } else if (d.team_name) {
    recuadro = `${d.team_name} está completo: ${d.team_size} de ${d.team_size}. ¡Nos vemos en la salida!`;
  }
  const incluye = String(d.includes || '').split('\n').map((l) => l.trim()).filter(Boolean).join(' · ');
  return correoDeInscrito({
    asunto: semana ? `Falta una semana para ${d.title}` : `Mañana es ${d.title}`,
    nombre: d.name,
    intro: semana
      ? `Falta una semana para ${d.title}. Esto es lo que necesitas saber.`
      : `Mañana es el día. Esto es lo que necesitas saber para ${d.title}.`,
    filas: [
      ['Fecha', fechaDelEvento(d)],
      ['Lugar', d.location],
      d.division_label ? ['Categoría', d.division_label] : null,
      d.team_name ? ['Equipo', d.team_name] : null,
      incluye ? ['Incluye', incluye] : null,
      d.recordatorio_nota ? ['Importante', d.recordatorio_nota] : null,
    ],
    recuadro,
    appUrl,
  });
}

// Alguien pidio entrar al equipo: al capitan le toca aceptarlo (D67).
function correoDeSolicitud(d, appUrl) {
  return correoDeInscrito({
    asunto: `${d.name} quiere entrar a ${d.team_name}`,
    nombre: d.captain_name,
    intro: `${d.name} pidió entrar a tu equipo en ${d.title}. Entra a Mi cuenta para aceptarlo o rechazarlo.`,
    filas: [['Quién', d.name], ['Equipo', d.team_name]],
    appUrl,
    boton: 'Ver la solicitud',
  });
}

function correoDeRechazo(d, appUrl) {
  return correoDeInscrito({
    asunto: `No entraste a ${d.team_name}`,
    nombre: d.name,
    intro: `El capitán de ${d.team_name} no aceptó tu solicitud para ${d.title}. Si crees que es un error, habla con tu capitán.`,
    filas: [['Evento', d.title], ['Equipo', d.team_name]],
    appUrl,
    boton: 'Ir a Mi cuenta',
  });
}

// La camiseta oficial quedo pagada (D66).
function correoDeCamiseta(d, appUrl) {
  return correoDeInscrito({
    asunto: `Tu camiseta de ${d.title} está pagada`,
    nombre: d.name,
    intro: `Tu pago quedó aprobado. Te entregamos tu camiseta el día del evento.`,
    filas: [
      ['Modelo', d.modelo_nombre],
      ['Talla', d.size],
      ['Cantidad', String(d.quantity)],
      ['Pagaste', plata(d.amount_cents, d.currency)],
      ['Entrega', fechaDelEvento(d)],
      ['Lugar', d.location],
    ],
    appUrl,
    boton: 'Ver mi pedido',
  });
}

// Las quejas (D79). Lo que escribio la persona va tal cual en las filas: correoDeInscrito
// lo escapa.
const TIPO_DE_QUEJA = { peticion: 'Petición', queja: 'Queja', reclamo: 'Reclamo', retracto: 'Retracto o devolución' };
const momento = (sql) => {
  const fecha = new Date(`${String(sql).replace(' ', 'T')}Z`);
  return `${formatoFecha.format(fecha)}, ${formatoHora.format(fecha)}`;
};
const filasDeQueja = (d) => [
  ['Radicado', d.radicado],
  ['Recibida', momento(d.created_at)],
  ['Tipo', TIPO_DE_QUEJA[d.tipo]],
  d.evento ? ['Evento', d.evento] : null,
];
const consultaDe = (d) => `/quejas?radicado=${encodeURIComponent(d.radicado)}`;

function correoDeQueja(d, appUrl) {
  return correoDeInscrito({
    asunto: `Recibimos tu solicitud ${d.radicado}`,
    nombre: d.nombre,
    intro: d.tipo === 'retracto'
      ? 'Recibimos tu solicitud y quedó radicada. Si procede, te devolvemos todo lo pagado en máximo 15 días calendario.'
      : 'Recibimos tu solicitud y quedó radicada. Te respondemos a este correo en máximo 15 días hábiles.',
    filas: filasDeQueja(d),
    appUrl,
    boton: 'Ver cómo va',
    enlace: consultaDe(d),
    notaEnlace: 'Consulta cómo va',
  });
}

function correoDeQuejaNueva(d, appUrl) {
  return correoDeInscrito({
    asunto: `Nueva solicitud ${d.radicado}`,
    nombre: '',
    intro: d.tipo === 'retracto'
      ? `${d.nombre} pidió un retracto o una devolución en la web. Si procede, hay que devolver todo en Mercado Pago en máximo 15 días calendario.`
      : `${d.nombre} radicó una solicitud en la web. Hay que responderla en máximo 15 días hábiles.`,
    filas: [...filasDeQueja(d), ['Quién', d.nombre], ['Correo', d.correo], d.telefono ? ['Teléfono', d.telefono] : null, ['Mensaje', d.mensaje]],
    appUrl,
    boton: 'Responder en el panel',
    enlace: '/panel#quejas',
    notaEnlace: 'Respóndela en el panel',
  });
}

// Una venta, o las de la ultima hora juntas, a quien organiza (D102).
function correoDeVenta(d, appUrl) {
  const n = d.quienes.length;
  const cupos = d.capacity ? Math.floor(d.capacity / (d.equipo || 1)) : null;
  const van = `${d.lugares}${cupos ? ` de ${cupos}` : ''}`;
  const lista = d.quienes.slice(0, 15).join(', ') + (n > 15 ? ` y ${n - 15} más` : '');
  return correoDeInscrito({
    asunto: n === 1 ? `Se inscribió ${d.quienes[0]}: van ${d.lugares} en ${d.title}` : `${n} inscripciones nuevas: van ${d.lugares} en ${d.title}`,
    nombre: d.cobro_propio ? d.name : '',
    intro: n === 1 ? `Entró un pago nuevo en ${d.title}.` : `Entraron ${n} pagos nuevos en ${d.title}.`,
    filas: [[n === 1 ? 'Quién' : 'Quiénes', lista], [d.equipo ? 'Equipos' : 'Inscritos', van], ['Recaudado', plata(d.recaudado, d.currency)]],
    appUrl,
    boton: 'Ver inscritos',
    enlace: `/inscritos/${d.id}`,
    notaEnlace: 'Míralos en el panel',
  });
}

// Alguien quiere montar su evento (D89).
function correoDeInteresado(d, appUrl) {
  return correoDeInscrito({
    asunto: `Quieren montar un evento: ${d.evento}`,
    nombre: '',
    intro: `${d.nombre} quiere montar su evento con Champion. Escríbele por WhatsApp.`,
    filas: [['Evento', d.evento], d.cuando ? ['Cuándo', d.cuando] : null, d.personas ? ['Personas', d.personas] : null, ['Quién', d.nombre], ['WhatsApp', d.telefono]],
    appUrl,
    boton: 'Ver en el panel',
    enlace: '/panel#interesados',
    notaEnlace: 'Míralo en el panel',
  });
}

function correoDeRespuesta(d, appUrl) {
  return correoDeInscrito({
    asunto: `Respuesta a tu solicitud ${d.radicado}`,
    nombre: d.nombre,
    intro: 'Ya tenemos respuesta a tu solicitud.',
    filas: [['Radicado', d.radicado], ['Respuesta', d.respuesta]],
    appUrl,
    boton: 'Ver la respuesta',
    enlace: consultaDe(d),
    notaEnlace: 'Consúltala cuando quieras',
  });
}

// Lo que hace la organizacion a mano (D79). Quien pago en efectivo no tenia cuenta: se
// crea con su correo y entra poniendo una contraseña.
function correoDeCuentaCreada(d, appUrl) {
  return correoDeInscrito({
    asunto: 'Tu cuenta de Champion Sport Events',
    nombre: d.name,
    intro: `La organización te inscribió a ${d.title} y creó tu cuenta con este correo. Para ver tu inscripción, crea tu contraseña.`,
    filas: [],
    appUrl,
    boton: 'Crear mi contraseña',
    enlace: '/recuperar',
  });
}

function correoDeCambioDeInscripcion(d, detalle, appUrl) {
  return correoDeInscrito({
    asunto: `Cambió tu inscripción a ${d.title}`,
    nombre: d.name,
    intro: `La organización cambió tu inscripción a ${d.title}. ${detalle}`,
    filas: [],
    appUrl,
  });
}

function correoDeAnulacion(d, appUrl) {
  return correoDeInscrito({
    asunto: `Se anuló tu inscripción a ${d.title}`,
    nombre: d.name,
    intro: `La organización anuló tu inscripción a ${d.title}. Si crees que es un error, escríbenos.`,
    filas: [],
    appUrl,
    boton: 'Ir a Mi cuenta',
  });
}

// Lo que dice el punto 5 de los terminos (D80).
function correoDeEventoCancelado(d, appUrl) {
  return correoDeInscrito({
    asunto: `Se canceló ${d.title}`,
    nombre: d.name,
    intro: `La organización canceló ${d.title}. Si pagaste, tú eliges: te devolvemos todo lo pagado en máximo 15 días calendario o, si hay nueva fecha, pasas tu inscripción a esa fecha.`,
    filas: [],
    appUrl,
    boton: 'Pedir la devolución',
    enlace: '/quejas?tipo=retracto',
    notaEnlace: 'Pide la devolución',
  });
}

// Las devoluciones (D81): a quien se le devolvio la plata y, si era el capitan, a su
// equipo, que sale del evento con el.
function correoDeDevolucion(d, appUrl) {
  const que = d.camiseta ? `tu camiseta de ${d.title}` : `tu inscripción a ${d.title}`;
  return correoDeInscrito({
    asunto: `Te devolvimos el pago de ${d.title}`,
    nombre: d.name,
    intro: `Te devolvimos ${plata(d.monto_cents, d.currency)} de ${que} por Mercado Pago, al mismo medio con que pagaste. Según tu banco, puede tardar unos días en verse.${d.team_name ? ` Tu equipo, ${d.team_name}, salió del evento.` : ''}`,
    filas: [['Devolución', plata(d.monto_cents, d.currency)], ['Evento', d.title]],
    appUrl,
    boton: 'Ir a Mi cuenta',
  });
}

function correoDeEquipoDevuelto(d, appUrl) {
  return correoDeInscrito({
    asunto: `${d.team_name} salió de ${d.title}`,
    nombre: d.name,
    intro: `Se le devolvió el pago a ${d.captain_name}, el capitán de ${d.team_name}, así que el equipo salió de ${d.title}. Tú no pagaste nada. Si quieres seguir en el evento, puedes entrar a otro equipo o crear el tuyo.`,
    filas: [['Evento', d.title], ['Equipo', d.team_name]],
    appUrl,
    boton: 'Ver el evento',
    enlace: `/eventos/${d.event_id}`,
    notaEnlace: 'Mira el evento',
  });
}

// El pago que quedo a medias o que Mercado Pago rechazo (D81): un solo correo para
// terminarlo.
function correoDePagoPendiente(d, appUrl) {
  const camiseta = d.tipo === 'camiseta';
  const que = camiseta ? `tu camiseta de ${d.title}` : `tu inscripción a ${d.title}`;
  const guardado = camiseta ? 'tu pedido todavía no está hecho' : 'tu cupo todavía no está guardado';
  const intro = d.rechazado
    ? `Mercado Pago no aprobó el pago de ${que}, así que ${guardado}. Puedes intentarlo de nuevo con otra tarjeta o con PSE. Si fue con tarjeta, a veces el banco frena las compras por internet: con una llamada a tu banco se arregla.`
    : `Empezaste a pagar ${que}, pero el pago no se terminó y ${guardado}. Si quieres seguir, entra y paga de nuevo: es un par de minutos.`;
  return correoDeInscrito({
    asunto: d.rechazado
      ? `El pago de ${que} no pasó`
      : `${camiseta ? `Tu camiseta de ${d.title} quedó sin pagar` : `Tu inscripción a ${d.title} quedó sin pagar`}`,
    nombre: d.name,
    intro,
    filas: [['Fecha', fechaDelEvento(d)], ['Lugar', d.location]],
    appUrl,
    boton: camiseta ? 'Ver la camiseta' : 'Terminar mi inscripción',
    enlace: `/eventos/${d.event_id}?origen=correo${camiseta ? '#camiseta' : ''}`,
    notaEnlace: camiseta ? 'Mira la camiseta' : 'Termina tu inscripción',
  });
}

// Lo que la organizacion les escribe a los inscritos (D81).
function correoDeMensaje(d, appUrl) {
  return correoDeInscrito({
    asunto: `${d.title}: ${d.asunto}`,
    nombre: d.name,
    intro: d.mensaje,
    filas: [['Evento', d.title], ['Fecha', fechaDelEvento(d)], ['Lugar', d.location]],
    appUrl,
    boton: 'Ver el evento',
    enlace: `/eventos/${d.event_id}?origen=correo`,
    notaEnlace: 'Mira el evento',
  });
}

// Un aviso de falla (D81, alertas.js) para quien cuida la web.
function correoDeFalla(d, appUrl) {
  return correoDeInscrito({
    asunto: `Falla en la web: ${d.tipo}`,
    nombre: '',
    intro: 'Algo falló en la web. Puede que se haya arreglado solo, pero revísalo. Este aviso no se repite durante una hora.',
    filas: [['Qué', d.tipo], ['Dónde', d.donde], d.detalle ? ['Detalle', d.detalle] : null, ['Cuándo', momento(d.cuando.toISOString().replace('T', ' ').slice(0, 19))]],
    appUrl,
    boton: 'Ver el estado de la web',
    enlace: '/admin',
    notaEnlace: 'Revisa el estado de la web',
  });
}

module.exports = {
  correoDeFalla, correoDeDevolucion, correoDeEquipoDevuelto, correoDePagoPendiente, correoDeMensaje,
  enviarCorreo, correoDeRecuperacion, correoDeCambioDeCorreo, correoDeInscripcion, correoDeVenta, correoDeRecordatorio, correoDeSolicitud, correoDeRechazo, correoDeCamiseta,
  correoDeQueja, correoDeQuejaNueva, correoDeInteresado, correoDeRespuesta, correoDeCuentaCreada, correoDeCambioDeInscripcion, correoDeAnulacion, correoDeEventoCancelado, BANDEJA_DEV,
};
