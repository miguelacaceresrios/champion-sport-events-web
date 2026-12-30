const STATUS_LABELS = { paid: 'Pagado', pending: 'Pendiente', cancelled: 'Cancelado' };
// Mercado Pago devolvio el pago: la inscripcion quedo cancelada y la persona
// tiene que poder verlo.
const PAGO_DEVUELTO = ['refunded', 'charged_back'];
const fueDevuelta = (reg) => reg.status === 'cancelled' && PAGO_DEVUELTO.includes(reg.mp_status);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// daysUntil() vive en events-common.js (la usan tambien las tarjetas).

// "Faltan 12 días", "Es mañana" o "Es hoy". Lo primero que quiere saber quien
// abre sus inscripciones es cuanto le queda para entrenar.
function countdownText(iso) {
  const dias = daysUntil(iso);
  if (dias <= 0) return 'Es hoy';
  if (dias === 1) return 'Es mañana';
  return `Faltan ${dias} días`;
}

// Un comprobante de cuando se pagaba por fuera: quien subio uno lo sigue viendo.
// Ya no se piden: el pago lo confirma Mercado Pago y nadie los revisaba (D77).
function createProofLink(reg) {
  const wrap = el('div', 'proof-actions');
  const link = el('a', '', 'Ver comprobante');
  link.href = `api/account/registrations/${reg.id}/proof`;
  link.target = '_blank';
  link.rel = 'noopener';
  wrap.append(link);
  return wrap;
}

// Lo pagado, a la vista: es lo primero que se busca si hay un reclamo. Quien entro
// con el codigo no pago nada.
const FORMA_DE_PAGO = { efectivo: ' en efectivo', transferencia: ' por transferencia' };
function textoDePago(reg) {
  if (reg.status !== 'paid') return '';
  if (reg.metodo_pago === 'cortesia') return 'Inscripción de cortesía.';
  if (reg.amount_cents > 0) {
    return [
      `Pagaste ${formatMoney(reg.amount_cents + reg.poliza_cents, reg.currency)}${FORMA_DE_PAGO[reg.metodo_pago] || ''}${reg.poliza_cents ? ', con póliza deportista' : ''}`,
      reg.mp_payment_id ? `Pago ${reg.mp_payment_id}` : '',
    ].filter(Boolean).join(' · ');
  }
  return reg.team && !reg.team.is_captain && reg.event_price_cents > 0 ? 'Tu capitán pagó la inscripción.' : '';
}

// El contacto de emergencia y las indicaciones medicas de esta inscripcion, para
// corregirlos hasta que empiece el evento (D77). Plegado: casi nunca hace falta.
function createEmergencia(reg) {
  const box = el('details', 'reg-emergencia');
  const resumen = el('summary', '', `Contacto de emergencia: ${reg.emergency_name || 'sin escribir'}`);
  const form = el('form');
  form.noValidate = true;

  const campo = (etiqueta, nombre, valor, { tipo = 'text', largo, area = false } = {}) => {
    const field = el('div', 'field');
    const id = `${nombre}-${reg.id}`;
    const label = el('label', '', etiqueta);
    label.htmlFor = id;
    const input = el(area ? 'textarea' : 'input');
    input.id = id;
    input.name = nombre;
    input.value = valor || '';
    input.maxLength = largo;
    if (area) input.rows = 2;
    else input.type = tipo;
    field.append(label, input);
    return field;
  };
  const estado = el('p', 'reg-emergencia-estado');
  estado.setAttribute('role', 'status');
  const guardar = el('button', 'btn btn-secondary btn-sm', 'Guardar');
  guardar.type = 'submit';
  form.append(
    campo('Nombre', 'emergency_name', reg.emergency_name, { largo: 120 }),
    campo('Teléfono', 'emergency_phone', reg.emergency_phone, { tipo: 'tel', largo: 25 }),
    campo('Alergias o condiciones médicas (opcional)', 'medical_notes', reg.medical_notes, { largo: 500, area: true }),
    guardar,
    estado,
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    guardar.disabled = true;
    estado.textContent = '';
    const f = form.elements;
    try {
      await apiRequest(`api/account/registrations/${reg.id}/emergencia`, {
        method: 'PUT',
        body: { emergency_name: f.emergency_name.value.trim(), emergency_phone: f.emergency_phone.value.trim(), medical_notes: f.medical_notes.value.trim() },
      });
      resumen.textContent = `Contacto de emergencia: ${f.emergency_name.value.trim()}`;
      estado.textContent = 'Guardado. La organización ya lo ve así.';
    } catch (err) {
      estado.textContent = err.message;
    } finally {
      guardar.disabled = false;
    }
  });

  box.append(resumen, form);
  return box;
}

// El capitan decide quien entra a su equipo (D67). Se muestra el genero porque
// la categoria puede pedir una composicion.
const GENEROS = { masculino: 'Hombre', femenino: 'Mujer' };
function createSolicitudes(t) {
  const box = el('div', 'team-requests');
  const n = t.requests.length;
  box.append(el('p', 'team-requests-title', n === 1 ? '1 persona quiere entrar' : `${n} personas quieren entrar`));
  const aviso = el('p', 'team-requests-error');
  aviso.hidden = true;
  for (const s of t.requests) {
    const fila = el('div', 'team-request');
    fila.append(el('span', 'team-request-name', [s.name, GENEROS[s.gender]].filter(Boolean).join(' · ')));
    for (const [texto, accion, clase] of [['Aceptar', 'aceptar', 'btn btn-primary btn-sm'], ['Rechazar', 'rechazar', 'btn btn-ghost btn-sm']]) {
      const btn = el('button', clase, texto);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await apiRequest(`api/account/solicitudes/${s.id}/${accion}`, { method: 'POST' });
          window.location.reload();
        } catch (err) {
          aviso.textContent = err.message;
          aviso.hidden = false;
          btn.disabled = false;
        }
      });
      fila.append(btn);
    }
    box.append(fila);
  }
  box.append(aviso);
  return box;
}

// Lo de abajo de una inscripcion pendiente: terminar el pago o soltar el cupo.
// Con el pago en proceso, ninguna de las dos: el cupo esta guardado hasta que
// Mercado Pago lo resuelva, y pagar de nuevo seria pagar dos veces.
function createPendingActions(reg) {
  const wrap = el('div', 'reg-pending');
  if (pagoEnProceso(reg)) {
    wrap.append(el('span', 'reg-pending-text', 'Mercado Pago está procesando tu pago y tu cupo está guardado. Apenas se apruebe, tu inscripción queda confirmada: no lo pagues de nuevo.'));
    return wrap;
  }
  // Si ya cerraron, "Terminar el pago" llevaria a una pagina que no deja pagar.
  const cerrada = reg.registration_open === 0 || inscripcionesCerradas(reg);
  const hint = el('span', 'reg-pending-text', cerrada ? 'Las inscripciones cerraron y este pago no se completó.' : 'Tu pago quedó a medias.');

  const terminar = el('a', 'btn btn-primary btn-sm', 'Terminar el pago');
  terminar.href = `/eventos/${encodeURIComponent(reg.event_id)}`;

  const cancelBtn = el('button', 'btn btn-ghost btn-sm', 'Cancelar');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', async () => {
    if (!window.confirm(`¿Cancelar tu inscripción a "${reg.title}"? El lugar queda libre para otra persona.`)) return;
    cancelBtn.disabled = true;
    try {
      await apiRequest(`api/account/registrations/${reg.id}/cancel`, { method: 'POST' });
      window.location.reload();
    } catch (err) {
      hint.textContent = err.message;
      cancelBtn.disabled = false;
    }
  });

  wrap.append(hint);
  if (!cerrada) wrap.append(terminar);
  wrap.append(cancelBtn);
  return wrap;
}

// La tarjeta para historias de Instagram (D58). Se prepara al pintar la
// tarjeta de la inscripcion: en el iPhone, compartir tiene que salir enseguida
// del toque.
function createStoryButton(reg) {
  const etiqueta = etiquetaHistoria();
  const btn = el('button', 'btn btn-secondary btn-sm', etiqueta);
  btn.type = 'button';
  const lista = sesionActual().then(({ user }) => prepararHistoria(datosDeHistoria(reg, user.name)));
  btn.addEventListener('click', async () => {
    try {
      const { archivo } = await lista;
      if ((await compartirHistoria(archivo, reg.title)) !== 'descargada') return;
      btn.textContent = 'Imagen descargada';
    } catch {
      btn.textContent = 'No se pudo crear la imagen';
    }
    setTimeout(() => { btn.textContent = etiqueta; }, 2500);
  });
  return btn;
}

// La sala del equipo: arriba su cartel (numero, nombre, puestos e
// integrantes) y debajo el codigo para invitar. Cualquiera del equipo puede
// invitar: entre ellos se conocen. Despues de inscribirse el equipo no cambia
// (docs/decisiones.md D50).
function createTeamRoom(reg, { pasada }) {
  const t = reg.team;
  const box = el('div', 'team-room');
  const cartel = el('div', `cartel ${tintaDeEquipo(t.number)}`);

  const head = el('div', 'cartel-cabeza');
  const numero = el('p', 'cartel-num');
  numero.append(el('span', 'cartel-num-valor', t.number || '—'));
  const titulo = el('p', 'team-room-title');
  titulo.append(el('strong', 'cartel-nombre', t.name), el('span', 'cartel-meta', t.is_captain ? 'Eres el capitán' : 'Eres integrante'));
  const cupo = el('p', 'cartel-cupo');
  const cuenta = el('span', 'team-room-count', `${t.members.length} de ${t.size}`);
  cupo.append(barrasDeCupo(t.members.filter((m) => m.paid).length, t.size), cuenta);
  head.append(numero, titulo, cupo);

  // La regla de la categoria ("3 hombres y 2 mujeres"), si tiene: cuantos
  // van y que falta. La web no deja entrar a quien no cabe (D81).
  const comp = t.composition;
  let lineaComposicion = null;
  if (comp && comp.regla) {
    const nota = compositionNote(comp);
    lineaComposicion = el('p', `team-room-comp${nota ? ' is-warn' : ' is-ok'}`);
    lineaComposicion.append(el('span', '', compositionSummary(comp)));
    if (nota) lineaComposicion.append(el('strong', '', nota));
    else if (t.members.length >= t.size) lineaComposicion.append(el('strong', '', 'Cuadra con la categoría.'));
  }

  // La alineacion, numerada como en la pista: 1, 2, 3...
  const lista = el('ol', 'team-room-members');
  for (const [i, m] of t.members.entries()) {
    const li = el('li', m.paid ? '' : 'is-pending');
    li.append(el('span', 'cartel-pos', String(i + 1)), el('span', 'team-room-name', m.me ? `${m.name} (tú)` : m.name));
    if (m.captain) li.append(el('span', 'team-room-tag', 'Capitán'));
    if (!m.paid) li.append(el('span', 'team-room-tag team-room-tag--pending', 'Pago pendiente'));
    lista.append(li);
  }
  // Los puestos vacios se ven como en una sala de juego. Mas de seis se
  // resumen en una linea.
  const libres = Math.max(t.size - t.members.length, 0);
  if (!pasada) {
    for (let i = 0; i < Math.min(libres, 6); i += 1) {
      const li = el('li', 'team-room-free');
      li.append(el('span', 'cartel-pos', String(t.members.length + i + 1)), el('span', '', 'Puesto libre'));
      lista.append(li);
    }
    if (libres > 6) lista.append(el('li', 'team-room-free', `y ${libres - 6} puestos libres más`));
  }
  cartel.append(head);
  if (lineaComposicion) cartel.append(lineaComposicion);
  if (t.con_poliza) {
    const linea = el('p', 'team-room-comp is-ok');
    linea.append(el('strong', '', 'Este equipo tiene póliza deportista.'));
    cartel.append(linea);
  }
  cartel.append(lista);
  box.append(cartel);

  if (pasada || reg.event_status === 'cancelled') return box;
  if (t.requests.length) box.append(createSolicitudes(t));
  if (!libres) {
    box.append(el('p', 'team-room-done', 'Equipo completo. ¡Nos vemos en la salida!'));
  } else if (t.code) {
    box.append(...createInvite(reg, libres));
  } else {
    box.append(el('p', 'team-room-hint', t.is_captain
      ? 'Cuando termines el pago te aparece aquí el código para tus compañeros.'
      : `Faltan ${libres}. Entran con el código de tu capitán.`));
  }
  return box;
}

// El codigo para invitar y el boton para compartirlo.
function createInvite(reg, libres) {
  const t = reg.team;
  const invitar = el('div', 'team-room-invite');
  const codigo = el('p', 'team-room-code');
  codigo.append(el('span', '', 'Código'), el('strong', '', t.code));
  const etiqueta = navigator.share ? 'Invitar' : 'Copiar invitación';
  const btn = el('button', 'btn btn-primary btn-sm', etiqueta);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    const resultado = await compartirInvitacion({ eventoId: reg.event_id, evento: reg.title, equipo: t.name, codigo: t.code });
    if (resultado === 'compartida') return;
    btn.textContent = resultado === 'copiada' ? 'Invitación copiada' : 'No se pudo copiar';
    setTimeout(() => { btn.textContent = etiqueta; }, 2500);
  });
  invitar.append(codigo, btn);
  return [invitar, el('p', 'team-room-hint',
    `Faltan ${libres}. Cada uno entra con su cuenta, elige «Tengo un código» y llena sus datos. No paga nada y tú lo aceptas aquí.`)];
}

// El titulo de una tarjeta. La pagina de un evento cancelado ya no existe: el enlace
// llevaba a "no encontrado".
function createEventTitle(titulo, eventoId, cancelado) {
  const title = el('h3', 'reg-title');
  if (cancelado) {
    title.textContent = titulo;
    return title;
  }
  const link = el('a', '', titulo);
  link.href = `/eventos/${encodeURIComponent(eventoId)}`;
  title.append(link);
  return title;
}

// La hoja de calendario de una tarjeta.
function createDateTile(iso) {
  const fecha = new Date(iso);
  const tile = el('div', 'reg-date');
  tile.append(el('span', 'reg-date-day', String(enColombia(fecha).getUTCDate())), el('span', 'reg-date-month', shortMonth(fecha)));
  if (anoColombia(fecha) !== anoColombia(new Date())) tile.append(el('span', 'reg-date-year', String(anoColombia(fecha))));
  return tile;
}

// Quien pidio entrar a un equipo y espera a su capitan (D67). Todavia no es
// una inscripcion: no ocupa cupo y la puede retirar.
function createSolicitudCard(s) {
  const card = el('article', 'reg-card reg-card--pendiente');
  const body = el('div', 'reg-body');
  const head = el('div', 'reg-head');
  head.append(createEventTitle(s.title, s.event_id, s.event_status === 'cancelled'), el('span', 'badge badge-pending', 'Esperando'));
  body.append(head, el('p', 'reg-meta', [weekdayName(s.starts_at), s.location].filter(Boolean).join(' · ')));

  const foot = el('div', 'reg-foot');
  const wrap = el('div', 'reg-pending');
  const hint = el('span', 'reg-pending-text', `Le pediste entrar a ${s.team_name}. Cuando tu capitán te acepte, quedas inscrito.`);
  const retirar = el('button', 'btn btn-ghost btn-sm', 'Retirar');
  retirar.type = 'button';
  retirar.addEventListener('click', async () => {
    retirar.disabled = true;
    try {
      await apiRequest(`api/account/solicitudes/${s.id}/retirar`, { method: 'POST' });
      window.location.reload();
    } catch (err) {
      hint.textContent = err.message;
      retirar.disabled = false;
    }
  });
  wrap.append(hint, retirar);
  foot.append(wrap);
  body.append(foot);
  card.append(createDateTile(s.starts_at), body);
  return card;
}

// Una camiseta oficial pedida (D66): se entrega el dia del evento.
function createCamisetaCard(p) {
  const card = el('article', 'reg-card');
  const body = el('div', 'reg-body');
  const head = el('div', 'reg-head');
  const title = el('h3', 'reg-title', `Camiseta ${p.modelo_nombre} · talla ${p.size}`);
  const estado = p.delivered_at ? 'Entregada' : p.status === 'paid' ? 'Pagada' : 'En proceso';
  head.append(title, el('span', `badge ${p.status === 'paid' ? 'badge-paid' : 'badge-pending'}`, estado));
  const cantidad = p.quantity > 1 ? `${p.quantity} camisetas · ` : '';
  body.append(head, el('p', 'reg-meta', `${p.title} · ${cantidad}${formatMoney(p.amount_cents, p.currency)}`));
  if (!p.delivered_at) {
    body.append(el('p', 'reg-pending-text', p.status === 'paid'
      ? 'Te la entregamos el día del evento.'
      : 'Mercado Pago está procesando tu pago: no la pagues de nuevo.'));
  }
  card.append(createDateTile(p.starts_at), body);
  return card;
}

// Una inscripcion como tarjeta: la hoja de calendario, el evento, la
// categoria y el equipo, y lo que se puede hacer con ella. Antes era una
// tabla de cinco columnas que en el celular se partia en filas sueltas.
function createRegistrationCard(reg, { pasada }) {
  const eventoCancelado = reg.event_status === 'cancelled';
  const devuelta = fueDevuelta(reg);
  const card = el('article', 'reg-card');
  if (pasada) card.classList.add('reg-card--pasada');
  if (reg.status === 'pending') card.classList.add('reg-card--pendiente');

  const tile = createDateTile(reg.starts_at);

  const body = el('div', 'reg-body');
  const head = el('div', 'reg-head');
  // Quien entro con el codigo no pago: la devolucion fue la de su capitan.
  const textoDevuelta = reg.amount_cents ? 'Pago devuelto' : 'Equipo cancelado';
  const badge = eventoCancelado
    ? el('span', 'badge badge-cancelled', 'Evento cancelado')
    // Gratis no hay pago: "Confirmada", no "Pagado".
    : el('span', `badge badge-${reg.status}`, reg.status === 'paid' && !reg.amount_cents ? 'Confirmada'
      : devuelta ? textoDevuelta : pagoEnProceso(reg) ? 'En proceso' : STATUS_LABELS[reg.status] || reg.status);
  head.append(createEventTitle(reg.title, reg.event_id, eventoCancelado), badge);
  body.append(head);

  body.append(el('p', 'reg-meta', [weekdayName(reg.starts_at), pasada ? '' : eventTime(reg), reg.location].filter(Boolean).join(' · ')));

  // En que compite. El equipo va en su sala, mas abajo.
  if (reg.division_label) {
    const division = el('p', 'reg-division');
    division.append(el('span', '', reg.division_label));
    body.append(division);
  }

  const pago = textoDePago(reg);
  if (pago) body.append(el('p', 'reg-pago', pago));

  if (!pasada && !eventoCancelado) body.append(el('p', 'reg-countdown', countdownText(reg.starts_at)));
  if (reg.team && !devuelta) body.append(createTeamRoom(reg, { pasada }));
  if (!pasada && !eventoCancelado) body.append(createEmergencia(reg));

  const foot = el('div', 'reg-foot');
  if (eventoCancelado) {
    foot.append(el('span', 'reg-pending-text', 'La organización canceló este evento. Si ya pagaste, escríbenos por Instagram.'));
  } else if (devuelta) {
    foot.append(el('span', 'reg-pending-text', reg.amount_cents
      ? 'Mercado Pago devolvió este pago y la inscripción quedó cancelada.'
      : 'Le devolvieron el pago a tu capitán y el equipo quedó cancelado. Para correr, entra a otro equipo con su código.'));
  } else if (reg.status === 'pending') {
    // Con el evento ya pasado no hay pago que terminar ni cupo que soltar.
    foot.append(pasada ? el('span', 'reg-pending-text', 'El pago no se completó.') : createPendingActions(reg));
  } else if (reg.has_proof) {
    foot.append(createProofLink(reg));
  }
  if (reg.status === 'paid' && !pasada && !eventoCancelado) foot.append(createStoryButton(reg));
  if (foot.childElementCount) body.append(foot);

  card.append(tile, body);
  return card;
}

// Pestanas de Mi cuenta. La direccion (#mis-datos, #ajustes) recuerda cual
// estaba abierta, y los enlaces de otras paginas llegan directo a una. #contrasena
// era la pestaña de antes de Ajustes (D77).
function initTabs() {
  const tabs = [...document.querySelectorAll('.tabs--cuenta [role="tab"]')];

  function mostrar(tab, { foco = false, historial = true } = {}) {
    for (const t of tabs) {
      const activa = t === tab;
      t.setAttribute('aria-selected', String(activa));
      t.tabIndex = activa ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !activa;
    }
    if (foco) tab.focus();
    if (historial && window.location.hash !== `#${tab.dataset.hash}`) {
      history.replaceState(null, '', `#${tab.dataset.hash}`);
    }
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => mostrar(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const siguiente = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      mostrar(siguiente, { foco: true });
    });
  });

  const porHash = (hash) => tabs.find((t) => t.dataset.hash === (hash === 'contrasena' ? 'ajustes' : hash));
  mostrar(porHash(window.location.hash.slice(1)) || tabs[0], { historial: false });
  window.addEventListener('hashchange', () => {
    const tab = porHash(window.location.hash.slice(1));
    if (tab) mostrar(tab, { historial: false });
  });

  return (hash) => {
    const tab = porHash(hash);
    if (tab) mostrar(tab);
  };
}

// La franja de arriba: cuanto falta para el proximo evento, cuantas
// inscripciones hay y si quedo algun pago a medias. Sin inscripciones no sale:
// tres recuadros en cero no le dicen nada a nadie.
function renderAccountKpis(activas) {
  document.getElementById('account-kpis').hidden = activas.length === 0;
  if (!activas.length) return;
  const proximas = activas.filter((r) => daysUntil(r.starts_at) >= 0 && r.event_status !== 'cancelled');
  const siguiente = [...proximas].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))[0];
  // Los que estan en proceso no se terminan ni se cancelan: no cuentan aqui.
  const pendientes = proximas.filter((r) => r.status === 'pending' && !pagoEnProceso(r)).length;

  let valor = '—';
  if (siguiente) {
    const dias = daysUntil(siguiente.starts_at);
    valor = dias === 0 ? 'Hoy' : dias === 1 ? 'Mañana' : `${dias} días`;
  }
  const realizadas = activas.length - proximas.length;
  const tiles = [
    createKpiTile('Tu próximo evento', valor, siguiente ? siguiente.title : 'No tienes eventos por venir'),
    createKpiTile('Inscripciones', String(activas.length), `${proximas.length} por venir · ${realizadas} ${realizadas === 1 ? 'realizada' : 'realizadas'}`),
    createKpiTile('Pagos pendientes', String(pendientes), pendientes ? 'Termínalos o cancélalos abajo' : 'Todo al día', pendientes > 0),
  ];
  document.getElementById('account-kpis').replaceChildren(...tiles);
}

(async function initAccount() {
  const { user } = await sesionActual();
  if (!user) {
    window.location.href = '/entrar?next=/mi-cuenta';
    return;
  }
  const irA = initTabs();

  const [{ registrations, solicitudes }, { pedidos: camisetas }, { profile }] = await Promise.all([
    apiRequest('api/account/registrations'),
    apiRequest('api/account/camisetas'),
    apiRequest('api/account/profile'),
  ]);

  function pintarCabecera(p) {
    const nombre = (p.name || '').trim().split(/\s+/)[0] || 'deportista';
    document.getElementById('account-hello').textContent = `Hola, ${nombre}`;
    // El documento no va aqui arriba: se veia en cada pestaña, a la vista de quien
    // este al lado. Esta en Mis datos.
    document.getElementById('account-summary').textContent = p.email;
    document.getElementById('profile-email').textContent = p.email;
    document.getElementById('email-actual').textContent = p.email;
    document.getElementById('document-warning').hidden = Boolean(p.document_number);
  }
  pintarCabecera(profile);

  // Las inscripciones que la persona cancelo (un checkout que solto) no
  // aparecen: ya no son suyas y solo hacian ruido.
  const activas = registrations.filter((r) => r.status !== 'cancelled');
  const devueltas = registrations.filter(fueDevuelta);
  renderAccountKpis(activas);
  document.getElementById('count-inscripciones').textContent = activas.length ? String(activas.length) : '';

  const list = document.getElementById('registrations-body');
  const empty = document.getElementById('registrations-empty');
  for (const s of solicitudes) list.append(createSolicitudCard(s));
  const listaCamisetas = document.getElementById('camisetas-body');
  if (camisetas.length) listaCamisetas.append(el('h3', 'reg-group-title', 'Camisetas'), ...camisetas.map(createCamisetaCard));
  listaCamisetas.hidden = !camisetas.length;
  if (activas.length + devueltas.length === 0) {
    empty.hidden = solicitudes.length + camisetas.length > 0;
  } else {
    // Primero lo que viene, de lo mas cercano a lo mas lejano; despues lo que
    // ya paso, de lo mas reciente hacia atras.
    const cuando = (r) => new Date(r.starts_at).getTime();
    const proximas = activas.filter((r) => daysUntil(r.starts_at) >= 0).sort((a, b) => cuando(a) - cuando(b));
    const pasadas = activas.filter((r) => daysUntil(r.starts_at) < 0).sort((a, b) => cuando(b) - cuando(a));
    for (const reg of proximas) list.append(createRegistrationCard(reg, { pasada: false }));
    if (pasadas.length) {
      list.append(el('h3', 'reg-group-title', 'Ya realizados'));
      for (const reg of pasadas) list.append(createRegistrationCard(reg, { pasada: true }));
    }
    if (devueltas.length) {
      list.append(el('h3', 'reg-group-title', 'Pagos devueltos'));
      for (const reg of devueltas) list.append(createRegistrationCard(reg, { pasada: true }));
    }
  }

  // --- Mis datos -----------------------------------------------------------
  const profileForm = document.getElementById('profile-form');
  const profileAlert = document.getElementById('profile-alert');
  const profileSuccess = document.getElementById('profile-success');
  const profileSubmitBtn = document.getElementById('profile-submit-btn');
  const pf = profileForm.elements;

  pf.name.value = profile.name || '';
  pf.document_type.value = profile.document_type || '';
  pf.document_number.value = profile.document_number || '';
  pf.phone.value = profile.phone || '';
  pf.birth_date.value = profile.birth_date || '';
  pf.gender.value = profile.gender || '';
  pf.city.value = profile.city || '';
  pf.shirt_size.value = profile.shirt_size || '';

  // El pasaporte lleva letras: con el teclado numerico no se podria escribir.
  const syncTeclado = () => {
    pf.document_number.inputMode = pf.document_type.value === 'PA' ? 'text' : 'numeric';
    document.getElementById('profile-document-hint').textContent = ayudaDocumento(pf.document_type.value);
  };
  pf.document_type.addEventListener('change', syncTeclado);
  syncTeclado();

  // Desde el aviso, o desde un evento que lo pidio (account.html#mis-datos),
  // se llega directo al campo que falta, en su pestana.
  function irAlDocumento() {
    irA('mis-datos');
    (pf.document_type.value ? pf.document_number : pf.document_type).focus();
  }
  document.getElementById('document-warning-btn').addEventListener('click', irAlDocumento);
  if (window.location.hash === '#mis-datos' && !profile.document_number) irAlDocumento();

  profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    profileAlert.hidden = true;
    profileSuccess.hidden = true;
    profileSubmitBtn.disabled = true;
    profileSubmitBtn.textContent = 'Guardando...';

    try {
      const { profile: saved } = await apiRequest('api/account/profile', {
        method: 'PUT',
        body: {
          name: pf.name.value.trim(),
          document_type: pf.document_type.value,
          document_number: pf.document_number.value.trim(),
          phone: pf.phone.value.trim(),
          birth_date: pf.birth_date.value,
          gender: pf.gender.value,
          city: pf.city.value.trim(),
          shirt_size: pf.shirt_size.value,
        },
      });
      pf.document_number.value = saved.document_number || '';
      pintarCabecera(saved);
      profileSuccess.hidden = false;
    } catch (err) {
      profileAlert.textContent = err.message;
      profileAlert.hidden = false;
    } finally {
      profileSubmitBtn.disabled = false;
      profileSubmitBtn.textContent = 'Guardar datos';
    }
  });

  // --- Contrasena ----------------------------------------------------------
  const passwordForm = document.getElementById('password-form');
  const passwordAlert = document.getElementById('password-alert');
  const passwordSuccess = document.getElementById('password-success');
  const passwordSubmitBtn = document.getElementById('password-submit-btn');

  passwordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    passwordAlert.hidden = true;
    passwordSuccess.hidden = true;
    passwordSubmitBtn.disabled = true;
    passwordSubmitBtn.textContent = 'Actualizando...';

    try {
      await apiRequest('api/auth/change-password', {
        method: 'POST',
        body: {
          currentPassword: passwordForm.currentPassword.value,
          newPassword: passwordForm.newPassword.value,
        },
      });
      passwordSuccess.hidden = false;
      passwordForm.reset();
    } catch (err) {
      passwordAlert.textContent = err.message;
      passwordAlert.hidden = false;
    } finally {
      passwordSubmitBtn.disabled = false;
      passwordSubmitBtn.textContent = 'Actualizar contraseña';
    }
  });

  // --- Ajustes (D77) ---------------------------------------------------------
  const emailForm = document.getElementById('email-form');
  const emailAlert = document.getElementById('email-alert');
  const emailSuccess = document.getElementById('email-success');
  const emailSubmitBtn = document.getElementById('email-submit-btn');

  emailForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    emailAlert.hidden = true;
    emailSuccess.hidden = true;
    emailSubmitBtn.disabled = true;
    try {
      const { profile: saved } = await apiRequest('api/account/email', {
        method: 'POST',
        body: { email: emailForm.elements.email.value.trim(), password: emailForm.elements.password.value },
      });
      pintarCabecera(saved);
      emailForm.reset();
      emailSuccess.hidden = false;
    } catch (err) {
      emailAlert.textContent = err.message;
      emailAlert.hidden = false;
    } finally {
      emailSubmitBtn.disabled = false;
    }
  });

  const recordatorios = document.getElementById('ajuste-recordatorios');
  const recordatoriosEstado = document.getElementById('recordatorios-estado');
  recordatorios.checked = profile.recordatorios;
  recordatorios.addEventListener('change', async () => {
    recordatorios.disabled = true;
    recordatoriosEstado.textContent = '';
    try {
      await apiRequest('api/account/ajustes', { method: 'PUT', body: { recordatorios: recordatorios.checked } });
      recordatoriosEstado.textContent = recordatorios.checked ? 'Listo: te los mandamos.' : 'Listo: ya no te los mandamos.';
    } catch (err) {
      recordatorios.checked = !recordatorios.checked;
      recordatoriosEstado.textContent = err.message;
    } finally {
      recordatorios.disabled = false;
    }
  });

  const sesionesBtn = document.getElementById('sesiones-btn');
  const sesionesEstado = document.getElementById('sesiones-estado');
  sesionesBtn.addEventListener('click', async () => {
    sesionesBtn.disabled = true;
    try {
      await apiRequest('api/account/sesiones/cerrar', { method: 'POST' });
      sesionesEstado.textContent = 'Listo: solo sigues adentro en este dispositivo.';
    } catch (err) {
      sesionesEstado.textContent = err.message;
    } finally {
      sesionesBtn.disabled = false;
    }
  });
})();
