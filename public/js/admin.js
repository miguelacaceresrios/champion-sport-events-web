const ROLE_LABELS = { root: 'Admin', empresa: 'Organizador', cliente: 'Participante' };

// formatCount viene de charts.js: los scripts de la pagina comparten el ambito
// global, y declararla de nuevo con const rompe este archivo entero.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function badge(text, variant) {
  return el('span', `badge ${variant}`, text);
}

// --- Pestanas --------------------------------------------------------------
// Patron de pestanas accesible: solo la activa entra en el orden de tabulacion
// y las flechas se mueven entre ellas.
function initTabs(onShow) {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  function select(tab) {
    for (const t of tabs) {
      const active = t === tab;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !active;
    }
    onShow(tab.id);
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      next.focus();
      select(next);
    });
  });
}

// --- Resumen -----------------------------------------------------------------
function renderKpis(totals) {
  const mount = document.getElementById('kpis');
  mount.textContent = '';
  // De lo que mas se mira a lo que menos.
  const tiles = [
    // El mismo numero de la mesa de control (D78).
    ['Recaudado', formatMoney(totals.revenue_cents + totals.polizas_cents + totals.camisetas_cents),
      detalleDeRecaudo({ inscripciones: totals.revenue_cents, polizas: totals.polizas_cents, camisetas: totals.camisetas_cents })],
    // Personas y no "inscripciones" (D82): los integrantes de un equipo no pagan.
    ['Personas inscritas', formatCount(totals.paid_registrations), [
      totals.paid_teams ? cuentaTexto(totals.paid_teams, 'equipo pagado', 'equipos pagados') : '',
      `${formatCount(totals.pending_registrations)} ${totals.pending_registrations === 1 ? 'pendiente' : 'pendientes'} de pago`,
    ].filter(Boolean).join(' · ')],
    ['Cuentas de participantes', formatCount(totals.participants), `+${formatCount(totals.new_participants_30d)} en los últimos 30 días`],
    ['Eventos próximos', formatCount(totals.upcoming_events), `${formatCount(totals.past_events)} ${totals.past_events === 1 ? 'realizado' : 'realizados'} · ${formatCount(totals.cancelled_events)} ${totals.cancelled_events === 1 ? 'cancelado' : 'cancelados'}`],
    // Quien vuelve a otro evento: la fidelidad de la gente. Las cuentas
    // suspendidas (casi siempre cero) pasaron a la pestana Cuentas.
    ['Repiten', formatCount(totals.repeat_participants), totals.repeat_participants
      ? `${Math.round((totals.repeat_participants / totals.paying_participants) * 100)}% · con 2 o más eventos pagados`
      : 'Con 2 o más eventos pagados'],
  ];
  // Lo que de verdad es de Champion en los eventos de otros (D88).
  if (totals.comisiones_cents > 0) tiles.splice(1, 0, ['Comisiones', formatMoney(totals.comisiones_cents), 'De eventos de otros organizadores. Ya están dentro de lo recaudado']);
  for (const [label, value, sub] of tiles) mount.append(createKpiTile(label, value, sub));
}

// --- Estado de la web (D69) ---------------------------------------------------
// Cada pieza, en una linea que se entiende sin saber de servidores.
function fechaHora(valor) {
  return new Date(valor).toLocaleString('es-CO', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
}

function filasDeEstado(e, eventos) {
  const filas = [];
  if (!e.pagos.activo) filas.push(['Pagos', 'Mercado Pago no está conectado.', 'mal']);
  else if (!e.pagos.cuenta) filas.push(['Pagos', 'Mercado Pago no responde ahora mismo.', 'mal']);
  else filas.push(['Pagos', `Conectado a la cuenta de ${e.pagos.cuenta}.`, 'bien']);

  filas.push(['Organizadores', e.reparto
    ? 'Pueden conectar su cuenta de Mercado Pago.'
    : 'Todavía no pueden conectar su cuenta: faltan las claves de la aplicación de Mercado Pago.', e.reparto ? 'bien' : 'nada']);

  if (!e.aviso) filas.push(['Avisos de pago', 'Todavía no ha llegado ninguno desde el último reinicio.', 'nada']);
  else if (e.aviso.firma_ok) filas.push(['Avisos de pago', `El último llegó bien, el ${fechaHora(e.aviso.en)}`, 'bien']);
  else filas.push(['Avisos de pago', `El último llegó con una clave que no cuadra (${fechaHora(e.aviso.en)}). Los pagos se confirman igual, pero revisa la clave secreta.`, 'mal']);

  filas.push(['Correos', e.correo.activo ? 'Activos.' : 'No están configurados: no sale ningún correo.', e.correo.activo ? 'bien' : 'mal']);
  filas.push(['Avisos de fallas', e.avisos_a ? `Llegan a ${e.avisos_a}.` : 'Nadie los recibe: pon un correo en Ajustes.', e.avisos_a ? 'bien' : 'mal']);

  const horas = e.copia.ultima ? (Date.now() - e.copia.ultima) / 3600000 : null;
  if (horas === null) filas.push(['Copia de la base', 'Todavía no hay ninguna.', e.produccion ? 'mal' : 'nada']);
  else filas.push(['Copia de la base', `La última es del ${fechaHora(e.copia.ultima)}`, horas < 30 || !e.produccion ? 'bien' : 'mal']);

  // Sin estos datos, Privacidad y Terminos salen incompletos (D96).
  filas.push(['Textos legales', e.legales_faltan.length
    ? `Falta llenar en Ajustes: ${e.legales_faltan.join(', ')}. Privacidad y Términos salen incompletos, y la ley pide esos datos.`
    : 'Completos.', e.legales_faltan.length ? 'mal' : 'bien']);

  const ahora = Date.now();
  const proximo = eventos
    .filter((v) => v.status === 'published' && new Date(v.starts_at).getTime() > ahora)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  if (proximo) {
    const inicio = new Date(proximo.starts_at).getTime();
    const dia = (n) => formatDayMonth(new Date(inicio - n * 86400000).toISOString()).replace(/ de \d{4}$/, '');
    filas.push(['Recordatorios', proximo.recordatorios === 0
      ? `${proximo.title}: están apagados.`
      : `${proximo.title}: salen el ${dia(7)} y el ${dia(1)}, desde las 9 a. m.`, 'nada']);
  }
  return filas;
}

async function renderEstado(eventos) {
  const lista = document.getElementById('estado-lista');
  try {
    const estado = await apiRequest('api/admin/estado');
    lista.replaceChildren(...filasDeEstado(estado, eventos).map(([nombre, texto, tono]) => {
      const li = el('li', `estado-fila estado-fila--${tono}`);
      li.append(el('strong', '', nombre), el('span', '', texto));
      return li;
    }));
  } catch (err) {
    lista.replaceChildren(el('li', 'estado-fila estado-fila--mal', err.message));
  }
}

// --- Ajustes (D69, D73) --------------------------------------------------------
function campoDeAjuste(d) {
  const campo = el('div', 'field');
  const label = el('label', '', d.etiqueta);
  label.htmlFor = `ajuste-${d.clave}`;
  const largo = d.largo > 120;
  const input = document.createElement(largo ? 'textarea' : 'input');
  input.id = `ajuste-${d.clave}`;
  input.name = d.clave;
  input.maxLength = d.largo;
  input.value = d.valor;
  if (d.defecto) input.placeholder = d.defecto;
  if (largo) input.rows = d.largo >= 250 ? 3 : 2;
  else input.type = 'text';
  campo.append(label, input);
  if (d.ayuda) campo.append(el('p', 'field-hint', d.ayuda));
  return campo;
}

// Cada bloque de Ajustes: sus ids empiezan igual (ajustes-form, redes-form...).
async function initFormularioDeAjustes(prefijo, ruta) {
  const form = document.getElementById(`${prefijo}-form`);
  const campos = document.getElementById(`${prefijo}-campos`);
  const alerta = document.getElementById(`${prefijo}-alert`);
  const listo = document.getElementById(`${prefijo}-ok`);
  const boton = document.getElementById(`${prefijo}-guardar`);
  const { datos } = await apiRequest(ruta);
  campos.replaceChildren(...datos.map(campoDeAjuste));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    listo.hidden = true;
    boton.disabled = true;
    try {
      const respuesta = await apiRequest(ruta, {
        method: 'PUT',
        body: Object.fromEntries(datos.map((d) => [d.clave, form.elements[d.clave].value])),
      });
      // Lo que quedo guardado: un texto borrado vuelve al de siempre (D81).
      for (const d of respuesta.datos || []) form.elements[d.clave].value = d.valor;
      if (respuesta.prueba === true) listo.textContent = 'Guardado. Te llegó un aviso de prueba a ese correo.';
      else if (respuesta.prueba === false) listo.textContent = 'Guardado, pero el aviso de prueba no salió. Revisa en Estado de la web si los correos están activos.';
      else listo.textContent = prefijo === 'comision' ? 'Guardado. Vale para los pagos que se abran desde ahora.' : 'Guardado. Ya se ve en la web.';
      listo.hidden = false;
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
    } finally {
      boton.disabled = false;
    }
  });
}

// "21 visitas desde el 2 de noviembre. 20 fueron a la portada y ninguna a la página de
// un evento. Nadie empezó a inscribirse." (D84)
function frasesDeVisitas(v) {
  const r = v.recorrido;
  const frases = [];
  const enEventos = r.evento
    ? `${formatCount(r.evento)} a la página de un evento${r.mas_visto ? ` (la más vista: ${r.mas_visto.label})` : ''}`
    : 'ninguna a la página de un evento';
  frases.push(`${formatCount(r.portada)} ${r.portada === 1 ? 'fue' : 'fueron'} a la portada y ${enEventos}.`);
  if (!r.empezaron) frases.push('Nadie empezó a inscribirse.');
  else frases.push(`${cuentaTexto(r.empezaron, 'persona empezó', 'personas empezaron')} a inscribirse y ${r.pagaron === 1 ? '1 pagó' : `${formatCount(r.pagaron)} pagaron`}.`);
  return frases.join(' ');
}

function renderVisitas(v) {
  const { total, serie, origenes } = v;
  document.getElementById('visitas-sheet').hidden = !v.desde;
  if (!v.desde) return;
  const fecha = formatDia(v.desde).replace(/ de \d{4}$/, '');
  document.getElementById('visitas-total').textContent = formatCount(total);
  document.getElementById('visitas-cuando').textContent = `desde el ${fecha}`;
  document.getElementById('visitas-sub').textContent = v.desde === v.contando_desde
    ? `Se cuentan desde el ${fecha}: antes no hay datos.`
    : 'Los últimos 30 días.';
  document.getElementById('visitas-resumen').textContent = frasesDeVisitas(v);
  renderColumnChart(document.getElementById('chart-visitas'), serie, {
    unit: 'visitas', rango: `desde el ${fecha}`, prefijo: '', encabezado: 'Visitas', columnaFecha: 'Día', todasLasCifras: serie.length <= 14,
  });
  const r = v.recorrido;
  renderEmbudo(document.getElementById('chart-recorrido'), [
    { label: 'Portada', value: r.portada },
    { label: 'Lista de eventos', value: r.lista },
    { label: 'Página de un evento', value: r.evento, nota: r.mas_visto ? `La más vista: ${r.mas_visto.label} (${formatCount(r.mas_visto.value)})` : '' },
    { label: 'Empezaron a inscribirse', value: r.empezaron },
    { label: 'Pagaron', value: r.pagaron },
  ]);
  renderBarChart(document.getElementById('chart-origenes'), origenes, {
    unit: 'visitas',
    labelHeader: 'Origen',
    textoUnico: (r) => (r.label === 'Directo'
      ? `Las ${formatCount(r.value)} llegaron directo: desde WhatsApp, un enlace guardado o escribiendo la dirección. Con los enlaces para compartir del Panel se sabe de dónde.`
      : `Las ${formatCount(r.value)} llegaron de ${r.label}.`),
  });
}

function renderCharts(stats) {
  const conDatos = stats.timeline.some((r) => r.value > 0) || stats.byGender.length > 0;
  document.getElementById('chart-sheet').hidden = !conDatos;
  document.getElementById('resumen-vacio').hidden = conDatos;
  if (!conDatos) return;
  renderColumnChart(document.getElementById('chart-timeline'), stats.timeline, { unit: 'personas', encabezado: 'Personas' });
  // La cuenta de las 12 semanas va arriba a la derecha, como cifra de tablero.
  const enElPeriodo = stats.timeline.reduce((sum, r) => sum + r.value, 0);
  document.getElementById('timeline-total').textContent = formatCount(enElPeriodo);
  document.getElementById('timeline-figure').hidden = enElPeriodo === 0;

  renderBarChart(
    document.getElementById('chart-gender'),
    stats.byGender.map((r) => ({ label: GENDER_LABELS[r.label] || r.label, value: r.value })),
    { unit: 'personas', labelHeader: 'Género', textoUnico: (r) => `Todas las personas: ${r.label} (${formatCount(r.value)}).` }
  );
  renderBarChart(document.getElementById('chart-age'), stats.byAge, { unit: 'personas', labelHeader: 'Edad' });
  renderBarChart(document.getElementById('chart-city'), stats.byCity, { unit: 'personas', labelHeader: 'Ciudad' });
  renderBarChart(
    document.getElementById('chart-category'),
    stats.byCategory.map((r) => ({ label: CATEGORY_LABELS[r.label] || r.label, value: r.value })),
    { labelHeader: 'Disciplina', textoUnico: (r) => `Todas son de ${r.label}: ${formatCount(r.value)}.` }
  );
}

// --- Eventos -----------------------------------------------------------------
function renderEvents(events) {
  const body = document.getElementById('events-body');
  const table = document.getElementById('events-table');
  const empty = document.getElementById('events-empty');
  body.textContent = '';
  table.hidden = events.length === 0;
  empty.hidden = events.length > 0;

  const now = new Date();
  for (const ev of events) {
    const row = body.insertRow();

    const title = row.insertCell();
    const link = el('a', 'cell-link', ev.title);
    link.href = `/eventos/${encodeURIComponent(ev.id)}`;
    title.append(link);
    if (ev.status === 'cancelled') title.append(' ', badge('Cancelado', 'badge-cancelled'));
    else if (new Date(ev.starts_at) < now) title.append(' ', badge('Realizado', 'badge-neutral'));

    row.insertCell().append(el('span', 'cell-nowrap', formatEventDate(ev)));
    row.insertCell().textContent = CATEGORY_LABELS[ev.category] || ev.category;

    // La cuenta y la barra juntas, como en el panel del organizador: antes
    // la columna Ocupación repetia el mismo dato en porcentaje.
    const registered = row.insertCell();
    if (ev.capacity) registered.append(occupancyMeter(ev.occupancy ?? 0, cuposPagados({ ...ev, registered_count: ev.paid })));
    else registered.append(el('span', 'cell-main', formatCount(ev.paid)), el('span', 'cell-sub', 'Sin límite de cupo'));

    // Como en el panel del organizador: anunciado sin abrir no es "Gratis".
    const realizado = new Date(ev.starts_at) < now;
    row.insertCell().textContent = ev.registration_open === 0 ? (realizado ? '—' : 'Por abrir')
      : ev.price_cents > 0 ? formatMoney(ev.revenue_cents, ev.currency) : 'Gratis';

    const actions = row.insertCell();
    actions.className = 'cell-actions';
    const manage = el('a', 'btn btn-secondary btn-sm', 'Ver inscritos');
    manage.href = `/inscritos/${encodeURIComponent(ev.id)}`;
    actions.append(manage);
  }
}

// --- Cuentas -----------------------------------------------------------------
// Enlace de un solo uso para que alguien recupere su cuenta. Se muestra en
// la misma fila para copiarlo y enviarlo por donde ya se habla con la persona.
function showResetLink(cell, url, vence = 'en 1 hora') {
  const box = el('div', 'reset-link-box');
  const input = document.createElement('input');
  input.type = 'text';
  input.readOnly = true;
  input.value = url;
  input.addEventListener('focus', () => input.select());

  const copy = el('button', 'btn btn-secondary btn-sm', 'Copiar');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      // Solo funciona por https o en localhost; si no, queda seleccionado.
      await navigator.clipboard.writeText(url);
      copy.textContent = 'Copiado';
    } catch {
      input.focus();
      copy.textContent = 'Cópialo a mano';
    }
  });

  const note = el('span', 'cell-sub', `Vence ${vence} y sirve una sola vez.`);
  box.append(input, copy);
  cell.append(box, note);
}

// Buscador de la lista de cuentas: con decenas de filas ya costaba encontrar
// a alguien. Filtra en el navegador lo que ya llego, sin pedir nada mas.
function filterUsers() {
  const texto = document.getElementById('users-search').value.trim().toLowerCase();
  const filas = [...document.querySelectorAll('#users-body tr')];
  let visibles = 0;
  for (const fila of filas) {
    const coincide = !texto || fila.dataset.search.includes(texto);
    fila.hidden = !coincide;
    if (coincide) visibles += 1;
  }
  document.getElementById('users-empty').hidden = visibles > 0 || filas.length === 0;
  document.getElementById('users-table').hidden = visibles === 0 && filas.length > 0;
  // Las suspendidas van en la cuenta (antes eran un indicador grande arriba
  // que casi siempre decia 0).
  const suspendidas = filas.filter((f) => 'suspendida' in f.dataset).length;
  document.getElementById('users-count').textContent = texto
    ? `${formatCount(visibles)} de ${formatCount(filas.length)} cuentas`
    : `${formatCount(filas.length)} cuentas${suspendidas ? ` · ${formatCount(suspendidas)} ${suspendidas === 1 ? 'suspendida' : 'suspendidas'}` : ''}`;
}

async function loadUsers(me) {
  const { users } = await apiRequest('api/admin/users');
  const body = document.getElementById('users-body');
  body.textContent = '';

  for (const u of users) {
    const row = body.insertRow();
    row.dataset.search = `${u.name} ${u.email}`.toLowerCase();
    if (u.disabled_at) row.dataset.suspendida = '';

    // Nombre y email en una celda: la tabla cabe sin desplazarse y las
    // acciones van en una sola linea. Antes cada fila media casi 100px.
    const who = row.insertCell();
    who.append(el('span', 'cell-main', u.name), el('span', 'cell-sub', u.email));

    const role = row.insertCell();
    role.append(badge(ROLE_LABELS[u.role] || u.role, 'badge-neutral'));
    if (u.disabled_at) role.append(' ', badge('Suspendida', 'badge-cancelled'));
    if (u.role === 'empresa') {
      role.append(el('span', 'cell-sub', !u.cobro_propio ? 'Cobra Champion'
        : u.cobro_conectado ? 'Cobra en su cuenta' : 'Falta que conecte su cuenta'));
    }

    row.insertCell().textContent = formatCount(u.paid_registrations);
    row.insertCell().append(el('span', 'cell-nowrap', formatShortDate(sqlToIso(u.created_at))));

    const actions = row.insertCell();
    actions.className = 'cell-actions';
    if (u.role === 'root' || u.id === me.id) continue;

    const suspended = Boolean(u.disabled_at);
    const btn = el('button', 'btn btn-ghost btn-sm', suspended ? 'Reactivar' : 'Suspender');
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      const question = suspended
        ? `¿Reactivar la cuenta de ${u.name}?`
        : `¿Suspender la cuenta de ${u.name}? Se cierra su sesión y no podrá volver a entrar hasta que la reactives.`;
      if (!window.confirm(question)) return;
      btn.disabled = true;
      try {
        await apiRequest(`api/admin/users/${u.id}/${suspended ? 'reactivate' : 'suspend'}`, { method: 'POST' });
        await loadUsers(me);
      } catch (err) {
        showPageError(err.message);
        btn.disabled = false;
      }
    });
    const linkBtn = el('button', 'btn btn-ghost btn-sm', 'Enlace de acceso');
    linkBtn.type = 'button';
    linkBtn.addEventListener('click', async () => {
      if (!window.confirm(`¿Generar un enlace para que ${u.name} ponga una contraseña nueva?`)) return;
      linkBtn.disabled = true;
      try {
        const { url } = await apiRequest(`api/admin/users/${u.id}/reset-link`, { method: 'POST' });
        linkBtn.remove();
        showResetLink(actions, url);
      } catch (err) {
        showPageError(err.message);
        linkBtn.disabled = false;
      }
    });

    const group = el('div', 'row-actions');
    group.append(btn, linkBtn);
    // A quien le cae la plata (D88). Los pagos que ya entraron no se mueven.
    if (u.role === 'empresa') {
      const cobro = el('button', 'btn btn-ghost btn-sm', u.cobro_propio ? 'Que cobre Champion' : 'Que cobre en su cuenta');
      cobro.type = 'button';
      cobro.addEventListener('click', async () => {
        const pregunta = u.cobro_propio
          ? `¿Cobrar los eventos de ${u.name} en la cuenta de Champion, sin comisión? Los pagos que ya entraron no cambian.`
          : `¿Cobrar los eventos de ${u.name} en su propia cuenta, con comisión para Champion? Sus eventos no reciben inscripciones hasta que la conecte.`;
        if (!window.confirm(pregunta)) return;
        cobro.disabled = true;
        try {
          await apiRequest(`api/admin/users/${u.id}/cobro`, { method: 'POST', body: { propio: !u.cobro_propio } });
          await loadUsers(me);
        } catch (err) {
          showPageError(err.message);
          cobro.disabled = false;
        }
      });
      group.append(cobro);
    }
    actions.append(group);
  }
  filterUsers();
}

function showPageError(message) {
  const box = document.getElementById('page-alert');
  box.textContent = message;
  box.hidden = false;
}

function initUserForm(me) {
  const form = document.getElementById('user-form');
  const alertBox = document.getElementById('form-alert');
  const successBox = document.getElementById('form-success');
  const submitBtn = document.getElementById('submit-btn');
  // Un participante no cobra nada.
  const cobro = document.getElementById('cobro-campo');
  const pintarCobro = () => { cobro.hidden = form.elements.role.value !== 'empresa'; };
  form.addEventListener('change', pintarCobro);
  form.addEventListener('reset', () => setTimeout(pintarCobro));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    successBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creando...';

    const f = form.elements;
    try {
      const { url } = await apiRequest('api/admin/users', {
        method: 'POST',
        body: {
          name: f.name.value.trim(),
          email: f.email.value.trim(),
          role: f.role.value,
          cobro: f.cobro.value,
        },
      });
      // Primero el reset: la caja va dentro del formulario y borraria el enlace.
      form.reset();
      // El enlace para que ponga su contraseña, listo para mandarlo.
      successBox.textContent = 'Cuenta creada. Mándale este enlace para que ponga su contraseña:';
      showResetLink(successBox, url, 'en 3 días');
      successBox.hidden = false;
      await loadUsers(me);
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Crear cuenta';
    }
  });
}

(async function initAdmin() {
  const { user } = await sesionActual();
  if (!user) {
    window.location.href = '/entrar?next=/admin';
    return;
  }
  if (user.role !== 'root') {
    window.location.href = '/';
    return;
  }

  let stats = null;
  let summaryVisible = true;

  initTabs((tabId) => {
    summaryVisible = tabId === 'tab-resumen';
    document.getElementById('kpis').hidden = !summaryVisible;
    // Los graficos se miden contra su contenedor: hay que redibujarlos al
    // volver a la pestana, porque mientras estaba oculta median cero.
    if (summaryVisible && stats) renderCharts(stats);
  });

  // Solo se redibuja si cambia el ANCHO. En celular, "resize" salta cada vez que
  // la barra de direcciones aparece o se esconde al hacer scroll: redibujar ahi
  // es trabajo inutil y ademas cierra el tooltip y hace perder el foco.
  let resizeTimer;
  let lastWidth = document.documentElement.clientWidth;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const width = document.documentElement.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      if (summaryVisible && stats) renderCharts(stats);
    }, 150);
  });

  initUserForm(user);
  document.getElementById('users-search').addEventListener('input', filterUsers);

  try {
    stats = await apiRequest('api/admin/stats');
    renderEstado(stats.events);
    initFormularioDeAjustes('ajustes', 'api/admin/ajustes').catch((err) => showPageError(err.message));
    initFormularioDeAjustes('redes', 'api/admin/redes').catch((err) => showPageError(err.message));
    initFormularioDeAjustes('portada', 'api/admin/portada').catch((err) => showPageError(err.message));
    initFormularioDeAjustes('comision', 'api/admin/comision').catch((err) => showPageError(err.message));
    initFormularioDeAjustes('avisos', 'api/admin/avisos').catch((err) => showPageError(err.message));
    renderKpis(stats.totals);
    renderVisitas(stats.visitas);
    renderCharts(stats);
    renderEvents(stats.events);
    // La hora termina en "p. m.": con un punto mas quedaba "p. m.." al final.
    document.getElementById('stats-updated').textContent =
      `Todo se calcula sobre pagos aprobados. Actualizado el ${formatDate(stats.generatedAt)}`;
  } catch (err) {
    showPageError(`No se pudieron cargar las métricas: ${err.message}`);
  }

  try {
    await loadUsers(user);
  } catch (err) {
    showPageError(`No se pudieron cargar las cuentas: ${err.message}`);
  }
})();
