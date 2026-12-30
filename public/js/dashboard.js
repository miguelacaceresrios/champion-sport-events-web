(async function initDashboard() {
  const { user } = await sesionActual();
  if (!user) {
    window.location.href = '/entrar?next=/panel';
    return;
  }
  if (user.role !== 'empresa' && user.role !== 'root') {
    window.location.href = '/';
    return;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Las categorias de competencia se guardan en el servidor (ver
  // categorias-store.js). Si no cargan, el panel sigue sirviendo para lo
  // demas y el editor no guarda nada: un guardado vacio borraria todo.
  let store;
  try {
    store = await CategoriasStore.crear();
  } catch {
    store = CategoriasStore.vacio();
  }
  let misEventos = [];
  // A que cuenta le cae la plata (D88). Los de Champion no tienen nada que conectar.
  const estadoCobro = await apiRequest('api/cobros').catch(() => null);
  const cobraPropio = Boolean(estadoCobro?.propio);
  document.getElementById('tab-cobros').hidden = !cobraPropio;
  // Las novedades y los patrocinadores salen en la web de Champion: uno de afuera no los publica.
  for (const id of ['tab-novedades', 'tab-patrocinadores', 'tab-interesados']) document.getElementById(id).hidden = cobraPropio;

  // --- Aviso con deshacer ------------------------------------------------
  const toastBox = document.getElementById('toast');
  const toastTexto = document.getElementById('toast-texto');
  const toastAccion = document.getElementById('toast-accion');
  let toastTimer;
  let toastDeshacer = null;

  function toast(texto, deshacer) {
    clearTimeout(toastTimer);
    toastTexto.textContent = texto;
    toastDeshacer = deshacer || null;
    toastAccion.hidden = !deshacer;
    toastBox.hidden = false;
    // Con deshacer se da mas tiempo: hay que leer y decidir.
    toastTimer = setTimeout(() => { toastBox.hidden = true; }, deshacer ? 7000 : 3500);
  }

  toastAccion.addEventListener('click', () => {
    const fn = toastDeshacer;
    toastBox.hidden = true;
    toastDeshacer = null;
    if (fn) {
      fn();
      toast('Listo, se deshizo.');
    }
  });

  // --- Pestanas ----------------------------------------------------------
  // Mismo patron accesible que el panel de admin, mas la direccion: con
  // #categorias en la URL, recargar o compartir el enlace abre esa pestana.
  const tabs = [...document.querySelectorAll('[role="tab"]')].filter((t) => !t.hidden);

  function mostrarPestana(tab, { foco = false, historial = true } = {}) {
    for (const t of tabs) {
      const activa = t === tab;
      t.setAttribute('aria-selected', String(activa));
      t.tabIndex = activa ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !activa;
    }
    if (foco) tab.focus();
    if (historial && location.hash !== `#${tab.dataset.hash}`) {
      history.replaceState(null, '', `#${tab.dataset.hash}`);
    }
  }

  function irA(hash) {
    const tab = tabs.find((t) => t.dataset.hash === hash);
    if (!tab) return;
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    mostrarPestana(tab);
    tab.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => mostrarPestana(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      mostrarPestana(next, { foco: true });
    });
  });

  // Cualquier boton con data-ir="<pestana>" lleva a esa pestana.
  document.addEventListener('click', (e) => {
    const destino = e.target.closest('[data-ir]');
    if (!destino) return;
    e.preventDefault();
    irA(destino.dataset.ir);
  });

  window.addEventListener('hashchange', () => {
    const tab = tabs.find((t) => `#${t.dataset.hash}` === location.hash);
    if (tab) mostrarPestana(tab, { historial: false });
  });

  const inicial = tabs.find((t) => `#${t.dataset.hash}` === location.hash)
    || tabs[0];
  mostrarPestana(inicial, { historial: false });

  // Clic en el fondo oscuro de un dialogo lo cierra. El fondo y el borde del
  // dialogo son el mismo elemento, asi que se mira si el clic cayo afuera.
  for (const dialogo of document.querySelectorAll('dialog')) {
    dialogo.addEventListener('click', (e) => {
      if (e.target.closest('[data-cerrar]')) {
        dialogo.close();
        return;
      }
      if (e.target !== dialogo) return;
      const r = dialogo.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialogo.close();
    });
  }

  function contar(id, n) {
    document.getElementById(id).textContent = n ? String(n) : '';
  }

  // --- Mesa de control (D68) ----------------------------------------------
  // El evento mas cercano: como va y que falta por hacer. Es lo primero que ve
  // quien entra, para no tener que recorrer las pestañas buscando que sigue.
  function proximoEvento(events) {
    const ahora = new Date();
    return events
      .filter((e) => e.status !== 'cancelled' && (new Date(e.starts_at) >= ahora || enCurso(e.starts_at, e.ends_at)))
      .reduce((a, e) => (!a || e.starts_at < a.starts_at ? e : a), null);
  }

  function renderMesa(events) {
    const evento = proximoEvento(events);
    // El admin entra aqui como la organizacion (D76).
    const subtitulo = evento ? 'Aquí ves cómo va tu próximo evento y qué falta por hacer.' : 'No tienes eventos próximos publicados.';
    document.getElementById('panel-sub').textContent = user.role === 'root'
      ? `${subtitulo} Con tu cuenta de admin ves y cambias lo de la organización.` : subtitulo;
    document.getElementById('mesa').hidden = !evento;
    if (evento) pintarMesa(evento);
  }

  // Los primeros pasos de un organizador de afuera (D102): los cuatro a la vista, con el
  // boton solo en el que sigue. true si todavia salen.
  function renderPrimerosPasos(events) {
    const bloque = document.getElementById('primeros-pasos');
    const evento = proximoEvento(events);
    const conectada = Boolean(estadoCobro?.cuenta && !estadoCobro.cuenta.caida);
    const vendio = events.some((e) => e.registered_count > 0);
    bloque.hidden = !cobraPropio || vendio;
    if (bloque.hidden) return false;
    const pasos = [
      { hecho: Boolean(evento), texto: 'Publica tu evento', nota: 'Nombre, fecha, lugar y precio. Puedes cambiarlo después.', boton: ['Publicar', () => irA('nuevo-evento')] },
      {
        hecho: conectada,
        texto: 'Conecta tu cuenta de Mercado Pago',
        nota: estadoCobro.disponible ? 'Ahí te cae lo que paguen tus atletas.' : 'Champion todavía está activando esta parte. Te avisamos cuando puedas.',
        boton: estadoCobro.disponible ? ['Conectar', () => irA('cobros')] : null,
      },
      { hecho: Boolean(evento) && evento.registration_open !== 0, texto: 'Abre las inscripciones', nota: 'Edita tu evento y marca «Inscripciones abiertas».', boton: ['Abrir', () => empezarEdicion(evento)] },
      { hecho: false, texto: 'Comparte tu evento', nota: 'Con el primer inscrito esta lista se quita sola.', boton: ['Compartir', () => document.getElementById('mesa-compartir').scrollIntoView({ block: 'center', behavior: 'smooth' })] },
    ];
    const sigue = pasos.findIndex((p) => !p.hecho);
    document.getElementById('primeros-pasos-cuantos').textContent = `Llevas ${pasos.filter((p) => p.hecho).length} de ${pasos.length} pasos.`;
    document.getElementById('primeros-pasos-lista').replaceChildren(...pasos.map((p, i) => {
      const li = el('li', p.hecho ? 'is-hecho' : i === sigue ? 'is-actual' : '');
      if (i === sigue) li.setAttribute('aria-current', 'step');
      const numero = el('span', 'pasos-num', p.hecho ? '✓' : String(i + 1));
      numero.setAttribute('aria-hidden', 'true');
      const textos = el('div');
      textos.append(el('strong', '', p.texto));
      if (p.hecho) textos.append(el('span', 'visually-hidden', ' (listo)'));
      else textos.append(el('span', 'cell-sub', p.nota));
      li.append(numero, textos);
      if (i === sigue && p.boton) {
        const b = el('button', 'btn btn-primary btn-sm', p.boton[0]);
        b.type = 'button';
        b.addEventListener('click', p.boton[1]);
        li.append(b);
      }
      return li;
    }));
    return true;
  }

  // Lo que hay que resolver, cada cosa con el boton que lleva a resolverlo.
  function pendientesDe(evento, mesa) {
    const inscritos = `/inscritos/${encodeURIComponent(evento.id)}`;
    const editar = { texto: 'Editar evento', hacer: () => empezarEdicion(evento) };
    const lista = [];
    // Mientras salen los primeros pasos, esas dos van alla.
    const enPasos = !document.getElementById('primeros-pasos').hidden;
    if (!enPasos && cobros && !cobros.conectada) lista.push({ texto: 'Falta conectar tu cuenta de Mercado Pago para recibir pagos', boton: { texto: 'Conectar', hacer: () => irA('cobros') } });
    if (evento.registration_open === 0) { if (!enPasos) lista.push({ texto: 'Las inscripciones están cerradas', boton: editar }); }
    else if (inscripcionesCerradas(evento)) lista.push({ texto: `Las inscripciones cerraron el ${formatDia(evento.inscripciones_hasta)}`, boton: editar });
    if (/por confirmar/i.test(evento.location || '')) lista.push({ texto: 'Falta confirmar el lugar', boton: editar });
    if (evento.time_confirmed === 0) lista.push({ texto: 'Falta confirmar la hora', boton: editar });
    if (!evento.image_url) lista.push({ texto: 'El evento no tiene imagen', boton: editar });
    if (!evento.has_rules) lista.push({ texto: 'Falta subir el reglamento', boton: editar });
    if (mesa.equipos_incompletos) {
      lista.push({
        texto: `${cuentaTexto(mesa.equipos_incompletos, 'equipo pagado no está completo', 'equipos pagados no están completos')}`,
        boton: { texto: 'Ver equipos', href: `${inscritos}#equipos` },
      });
    }
    if (mesa.sin_terminar) {
      lista.push({
        texto: `${cuentaTexto(mesa.sin_terminar, 'pago sin terminar', 'pagos sin terminar')}`,
        boton: { texto: 'Ver quiénes', href: inscritos },
      });
    }
    if (mesa.solicitudes) {
      lista.push({ texto: `${cuentaTexto(mesa.solicitudes, 'persona espera', 'personas esperan')} que su capitán la acepte` });
    }
    if (quejas.abiertas()) {
      lista.push({
        texto: `${cuentaTexto(quejas.abiertas(), 'queja sin responder', 'quejas sin responder')}`,
        boton: { texto: 'Responder', hacer: () => irA('quejas') },
      });
    }
    return lista;
  }

  async function pintarMesa(evento) {
    const dias = daysUntil(evento.starts_at);
    document.getElementById('mesa-falta').textContent = enCurso(evento.starts_at, evento.ends_at) ? 'En curso'
      : dias === 0 ? 'Es hoy' : dias === 1 ? 'Es mañana' : `Faltan ${dias} días`;
    document.getElementById('mesa-titulo').textContent = evento.title;
    document.getElementById('mesa-cuando').textContent =
      [formatWeekday(evento.starts_at, { year: false }), eventTime(evento), evento.location].filter(Boolean).join(' · ');

    const inscritos = `/inscritos/${encodeURIComponent(evento.id)}`;
    const enlace = (texto, href, clase) => {
      const a = el('a', clase, texto);
      a.href = href;
      return a;
    };
    const editar = el('button', 'btn btn-secondary', 'Editar evento');
    editar.type = 'button';
    editar.addEventListener('click', () => empezarEdicion(evento));
    document.getElementById('mesa-botones').replaceChildren(
      enlace('Ver inscritos', inscritos, 'btn btn-primary'),
      enlace('Día del evento', `${inscritos}#dia`, 'btn btn-secondary'),
      editar,
      enlace('Ver como el público', `/eventos/${encodeURIComponent(evento.id)}`, 'link-underline'),
    );

    // Los numeros del evento (D82) llegan aparte: si fallan, la mesa sale igual.
    const desde = ultimaEntrada(evento.id);
    const [mesa, numeros] = await Promise.all([
      apiRequest(`api/events/${encodeURIComponent(evento.id)}/mesa`),
      apiRequest(`api/events/${encodeURIComponent(evento.id)}/numeros${desde ? `?desde=${encodeURIComponent(desde)}` : ''}`).catch(() => null),
    ]);
    const n = evento.team_size;
    const camisetas = mesa.camisetas;
    const recaudo = { inscripciones: mesa.ingresos_cents, polizas: mesa.polizas_cents, camisetas: camisetas?.cents || 0 };
    const conPolizas = mesa.polizas ? ` · ${mesa.polizas} con póliza` : '';
    const tiles = [
      n
        ? ['Equipos pagados', String(mesa.equipos_pagados), `${evento.capacity ? `de ${Math.floor(evento.capacity / n)}` : 'Sin límite de cupo'}${conPolizas}`]
        : ['Cupos pagados', String(evento.registered_count), evento.capacity ? `de ${evento.capacity}` : 'Sin límite de cupo'],
      ['Personas adentro', String(mesa.personas), `Kits entregados: ${mesa.kits}`],
      ['Recaudado', formatMoney(recaudo.inscripciones + recaudo.polizas + recaudo.camisetas), detalleDeRecaudo(recaudo)],
      camisetas
        ? ['Camisetas', String(camisetas.cantidad), `Entregadas: ${camisetas.entregadas}`]
        : ['Pagos sin terminar', String(mesa.sin_terminar), 'Se sueltan solos a los 30 minutos'],
    ];
    document.getElementById('kpis').replaceChildren(...tiles.map(([label, value, sub]) => createKpiTile(label, value, sub)));

    const cupos = document.getElementById('mesa-cupos');
    const left = spotsLeft(evento);
    cupos.hidden = left === null || evento.registration_open === 0;
    if (!cupos.hidden) {
      const texto = el('p', 'mesa-cupos-texto');
      texto.append(el('span', '', textoDeCupos(evento, left)), el('span', 'mesa-cupos-nota', notaDeInscritos(evento, left)));
      cupos.replaceChildren(texto, barraDeCupos(evento, left));
    }

    // Lo nuevo, el camino a la meta, las visitas y los enlaces para compartir (D82).
    if (numeros) pintarNumerosDeLaMesa(evento, numeros, Boolean(desde));

    const hacer = document.getElementById('mesa-hacer');
    const pendientes = pendientesDe(evento, mesa);
    hacer.replaceChildren(...pendientes.map((p) => {
      const li = el('li');
      li.append(el('span', '', p.texto));
      if (p.boton?.href) li.append(enlace(p.boton.texto, p.boton.href, 'btn btn-secondary btn-sm'));
      else if (p.boton) {
        const b = el('button', 'btn btn-secondary btn-sm', p.boton.texto);
        b.type = 'button';
        b.addEventListener('click', p.boton.hacer);
        li.append(b);
      }
      return li;
    }));
    if (!pendientes.length) hacer.append(el('li', 'mesa-al-dia', 'Todo al día.'));
  }

  function pintarNumerosDeLaMesa(evento, numeros, habiaEntrado) {
    pintarLoNuevo(document.getElementById('mesa-nuevo'), numeros.nuevo, habiaEntrado);

    const camino = document.getElementById('mesa-camino');
    camino.hidden = evento.registration_open === 0 && numeros.camino.total === 0;
    if (!camino.hidden) {
      document.getElementById('mesa-camino-texto').textContent = textoDelCamino(numeros.camino);
      const grafica = document.getElementById('mesa-camino-grafica');
      dibujarAlVer(grafica, () => renderCamino(grafica, numeros.camino, { alto: 110 }));
    }

    // Desde que se cuentan las visitas (D84). Si nadie abrio el evento, se dice asi, con
    // la portada al lado para que se entienda donde se queda la gente.
    const v = numeros.visitas;
    const visitas = document.getElementById('mesa-visitas');
    visitas.hidden = !v.desde;
    if (!visitas.hidden) {
      const fecha = formatDia(v.desde).replace(/ de \d{4}$/, '');
      const mini = document.getElementById('mesa-visitas-grafica');
      const embudo = document.getElementById('mesa-embudo');
      document.getElementById('mesa-comova').href = `/inscritos/${encodeURIComponent(evento.id)}#numeros`;
      if (!v.total) {
        document.getElementById('mesa-visitas-texto').textContent =
          `Nadie ha abierto la página del evento desde el ${fecha}${v.portada ? `, aunque la portada tuvo ${cuentaTexto(v.portada, 'visita', 'visitas')}` : ''}.`;
        mini.hidden = true;
        embudo.textContent = '';
      } else {
        document.getElementById('mesa-visitas-texto').textContent = `${cuentaTexto(v.total, 'visita', 'visitas')} desde el ${fecha}`;
        embudo.textContent = embudoCorto(numeros.embudo);
        mini.hidden = false;
        dibujarAlVer(mini, () => renderMiniColumnas(mini, v.serie));
      }
    }
    document.getElementById('mesa-compartir').replaceChildren(...(evento.status === 'published' ? [bloqueCompartir(evento)] : []));
  }

  // --- Mis eventos -------------------------------------------------------
  const table = document.getElementById('events-table');
  const body = document.getElementById('events-body');
  const empty = document.getElementById('events-empty');

  // "Equipos de 5 · Sin subcategorías", "Individual · 6 subcategorías".
  function resumenCategoria(cat) {
    const n = cat.subcategories.length;
    return `${store.modalidadTexto(cat)} · ${n ? `${n} ${n === 1 ? 'subcategoría' : 'subcategorías'}` : 'Sin subcategorías'}`;
  }

  // Hasta tres pastillas y "+2": la celda no puede crecer sin fin.
  function chipsCategorias(eventoId) {
    const wrap = el('div', 'cat-chips');
    const cats = store.categoriasDeEvento(eventoId);
    for (const cat of cats.slice(0, 3)) {
      const chip = el('span', `cat-chip cat-c-${cat.color}`, cat.name || 'Sin nombre');
      chip.title = resumenCategoria(cat);
      wrap.append(chip);
    }
    if (cats.length > 3) wrap.append(el('span', 'cat-chip cat-chip--mas', `+${cats.length - 3}`));
    return wrap;
  }

  // data-label: en celular cada fila pasa a ser una tarjeta y la etiqueta
  // reemplaza a la cabecera de la tabla.
  function celda(className, label, text) {
    const td = el('td', className, text);
    if (label) td.dataset.label = label;
    return td;
  }

  function filaEvento(event) {
    const row = el('tr');
    const cancelado = event.status === 'cancelled';
    if (cancelado) row.className = 'is-cancelled';

    const titleCell = celda('cell-title');
    const link = el('a', 'cell-main cell-link', event.title);
    link.href = `/eventos/${encodeURIComponent(event.id)}`;
    titleCell.append(link);
    if (cancelado) titleCell.append(' ', el('span', 'badge badge-cancelled', 'Cancelado'));
    titleCell.append(el('span', 'cell-sub', [event.location, CATEGORY_LABELS[event.category]].filter(Boolean).join(' · ')));

    // De uno ya realizado basta la fecha; de uno anunciado, que aun no abre.
    const realizado = new Date(event.starts_at) < new Date();
    const dateCell = celda('cell-nowrap', 'Fecha', realizado ? formatShortDate(event.starts_at) : formatEventDate(event));
    const precio = registrationOpen(event) ? formatPrice(precioDeInscripcion(event), event.currency) : realizado ? '—' : 'Por abrir';
    const priceCell = celda('cell-nowrap', 'Precio', precio);

    // Cuantos van y la barra en la misma celda: un numero suelto no dice si
    // el evento va lleno o vacio, y el porcentaje aparte repetia el dato.
    const registeredCell = celda('cell-nowrap', 'Inscritos');
    if (event.capacity) {
      const pct = Math.round((event.registered_count / event.capacity) * 100);
      registeredCell.append(occupancyMeter(pct, cuposPagados(event)));
    } else {
      registeredCell.append(el('span', 'cell-main', String(event.registered_count)), el('span', 'cell-sub', 'Sin límite de cupo'));
    }

    // Sin categorias solo queda la accion: "Sin categorías Asignar" se
    // repetia igual en todas las filas.
    const catCell = celda('cell-cats', 'Categorías');
    const cats = chipsCategorias(event.id);
    const tiene = cats.childElementCount > 0;
    const asignar = el('button', tiene ? 'link-btn' : 'link-btn link-btn--quiet', tiene ? 'Editar' : 'Asignar');
    asignar.type = 'button';
    asignar.setAttribute('aria-label', `${tiene ? 'Editar' : 'Asignar'} categorías de ${event.title}`);
    asignar.addEventListener('click', () => abrirAsignar(event));
    cats.append(asignar);
    catCell.append(cats);

    const actionsCell = celda('cell-actions');
    // Boton y no un enlace subrayado mas: es la accion de la fila, y entre
    // tantos titulos subrayados no se distinguia.
    const manage = el('a', 'btn btn-secondary btn-sm', 'Ver inscritos');
    manage.href = `/inscritos/${encodeURIComponent(event.id)}`;
    // Completar lo que faltaba al anunciarlo (hora, precio, lugar) o abrir
    // las inscripciones.
    const editar = el('button', 'btn btn-secondary btn-sm', 'Editar evento');
    editar.type = 'button';
    editar.setAttribute('aria-label', `Editar ${event.title}`);
    editar.addEventListener('click', () => empezarEdicion(event));
    actionsCell.append(editar, manage);

    row.append(titleCell, dateCell, priceCell, registeredCell, catCell, actionsCell);
    return row;
  }

  // Primero lo que viene, del mas cercano al mas lejano; despues lo ya
  // realizado. Antes salia todo mezclado del mas lejano al mas cercano.
  function renderEventos() {
    body.textContent = '';
    contar('count-eventos', misEventos.length);

    if (misEventos.length === 0) {
      table.hidden = true;
      empty.hidden = false;
      return;
    }
    table.hidden = false;
    empty.hidden = true;

    const ahora = new Date().toISOString();
    const viene = (e) => e.starts_at >= ahora || enCurso(e.starts_at, e.ends_at);
    const proximos = misEventos.filter(viene).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const pasados = misEventos.filter((e) => !viene(e)).sort((a, b) => b.starts_at.localeCompare(a.starts_at));

    for (const [titulo, grupo] of [['Próximos', proximos], ['Ya realizados', pasados]]) {
      if (!grupo.length) continue;
      const sep = el('tr', 'table-group');
      const cabecera = el('th', '', `${titulo} · ${grupo.length}`);
      cabecera.colSpan = 6;
      cabecera.scope = 'colgroup';
      sep.append(cabecera);
      body.append(sep);
      for (const event of grupo) body.append(filaEvento(event));
    }
  }

  async function loadMyEvents() {
    const { events } = await apiRequest('api/events/mine');
    misEventos = events;
    const conPasos = renderPrimerosPasos(events);
    renderMesa(events);
    renderEventos();
    // El primer paso ya dice como publicar: no se repite abajo.
    if (conPasos) empty.hidden = true;
  }

  // --- Asignar categorias desde la tabla -----------------------------------
  const dialogoAsignar = document.getElementById('asignar-dialog');
  const listaAsignar = document.getElementById('asignar-lista');
  let eventoAsignando = null;

  function abrirAsignar(event) {
    eventoAsignando = event;
    document.getElementById('asignar-evento').textContent = `${event.title} · ${formatDayMonth(event.starts_at)}`;
    listaAsignar.textContent = '';
    const actuales = new Set(store.categoriasDeEvento(event.id).map((c) => c.id));
    document.getElementById('asignar-guardar').hidden = store.categorias.length === 0;

    if (!store.categorias.length) {
      const vacio = el('div', 'sub-empty');
      vacio.append(
        el('strong', '', 'Aún no tienes categorías.'),
        el('span', '', 'Créalas una vez en la pestaña Categorías y después asígnalas a todos tus eventos.')
      );
      listaAsignar.append(vacio);
    }
    for (const cat of store.categorias) {
      const label = el('label', `check-row cat-c-${cat.color}`);
      const input = el('input');
      input.type = 'checkbox';
      input.value = cat.id;
      input.checked = actuales.has(cat.id);
      const textos = el('span', 'check-row-text');
      textos.append(
        el('span', 'check-row-title', cat.name || 'Sin nombre'),
        el('span', 'check-row-sub', `${resumenCategoria(cat)}${cat.description ? ` · ${cat.description}` : ''}`)
      );
      label.append(input, el('span', 'cat-dot'), textos);
      listaAsignar.append(label);
    }
    dialogoAsignar.showModal();
  }

  document.getElementById('asignar-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ids = [...listaAsignar.querySelectorAll('input:checked')].map((i) => i.value);
    store.asignar(eventoAsignando.id, ids);
    dialogoAsignar.close();
    toast(ids.length ? `Categorías de "${eventoAsignando.title}" guardadas.` : `"${eventoAsignando.title}" quedó sin categorías.`);
  });

  // --- Editor de categorias ----------------------------------------------
  const editorCategorias = iniciarEditorCategorias({ store, eventos: () => misEventos, toast });

  // --- Nuevo evento ------------------------------------------------------
  const form = document.getElementById('event-form');

  // Con inscripciones abiertas el precio es obligatorio. Antes arrancaba en 0
  // y un evento se publicaba gratis sin que nadie lo notara (D29: en Champion
  // no hay eventos gratis). Anunciado, sin abrir, puede quedar vacio.
  const syncPrecio = () => { form.elements.price.required = form.elements.registration_open.checked; };
  form.elements.registration_open.addEventListener('change', syncPrecio);
  // Sin cuenta conectada el servidor no deja abrir inscripciones: arranca cerrado y
  // se dice aqui, no al final de los cinco pasos. defaultChecked aguanta form.reset().
  if (cobraPropio && (!estadoCobro.cuenta || estadoCobro.cuenta.caida)) {
    form.elements.registration_open.defaultChecked = false;
    document.getElementById('abrir-sin-cuenta').hidden = false;
    syncPrecio();
  }

  // La imagen del evento (D47): la que se eligio y todavia no se sube (data
  // URL ya achicada) y la que el evento ya tiene subida en el sitio.
  const IMAGEN_PROPIA = /^\/eventos\/\d+\/imagen\?v=/;
  let imagenPendiente = null;
  let imagenPropia = null;
  const alertBox = document.getElementById('form-alert');
  const successBox = document.getElementById('form-success');
  const submitBtn = document.getElementById('submit-btn');

  // --- Editar un evento ----------------------------------------------------
  // El mismo formulario, lleno con el evento. Las categorias no se tocan aqui:
  // tienen su boton en la tabla.
  let editandoId = null;
  const etiquetaEnviar = () => (editandoId ? 'Guardar cambios' : 'Publicar evento');

  // "2026-12-12T06:00" en hora de Colombia, para los campos datetime-local.
  const aLocal = (iso) => enColombia(iso).toISOString().slice(0, 16);

  function empezarEdicion(event) {
    editandoId = event.id;
    const f = form.elements;
    f.title.value = event.title;
    f.category.value = event.category;
    f.starts_at.value = aLocal(event.starts_at);
    f.ends_at.value = event.ends_at ? aLocal(event.ends_at) : '';
    f.time_tbd.checked = event.time_confirmed === 0;
    f.location.value = event.location;
    f.description.value = event.description || '';
    f.registration_open.checked = event.registration_open !== 0;
    f.inscripciones_hasta.value = event.inscripciones_hasta || '';
    f.recordatorios.checked = event.recordatorios !== 0;
    // Un anunciado sin precio queda vacio, no en 0: al abrirlo hay que ponerlo.
    f.price.value = event.price_cents ? String(Math.round(event.price_cents / 100)) : '';
    syncPrecio();
    f.capacity.value = event.capacity ? String(event.capacity) : '';
    f.poliza_valor.value = event.poliza_cents ? String(Math.round(event.poliza_cents / 100)) : '';
    f.poliza_cubre.value = event.poliza_cubre || '';
    f.includes.value = event.includes || '';
    f.recordatorio_nota.value = event.recordatorio_nota || '';
    // La subida desde el panel no se muestra como enlace: va en la vista.
    imagenPendiente = null;
    imagenPropia = IMAGEN_PROPIA.test(event.image_url || '') ? event.image_url : null;
    f.image_url.value = imagenPropia ? '' : event.image_url || '';
    pintarImagen();
    f.photos_url.value = event.photos_url || '';
    mostrarQrFotos(event);
    mostrarReglamento(event);
    document.getElementById('edit-title').textContent = event.title;
    document.getElementById('edit-banner').hidden = false;
    document.getElementById('nuevo-categorias').hidden = true;
    alertBox.hidden = true;
    successBox.hidden = true;
    submitBtn.textContent = etiquetaEnviar();
    renderPreview();
    // El formulario va por pasos (js/pasos-evento.js): se empieza por el primero.
    window.PasosEvento?.reiniciar();
    irA('nuevo-evento');
    f.title.focus();
  }

  function terminarEdicion() {
    editandoId = null;
    document.getElementById('photos-qr').hidden = true;
    mostrarReglamento(null);
    form.reset();
    syncPrecio();
    imagenPendiente = null;
    imagenPropia = null;
    pintarImagen();
    document.getElementById('edit-banner').hidden = true;
    document.getElementById('nuevo-categorias').hidden = false;
    submitBtn.textContent = etiquetaEnviar();
    renderPreview();
  }

  // --- Imagen del evento ---------------------------------------------------
  // Se elige desde el celular o el computador, se achica aqui (una foto de
  // celular pesa de 3 a 12 MB: subida por datos moviles tardaba y la pagina
  // cargaba lenta) y se sube al guardar el evento, porque necesita su id.
  const IMAGEN_LADO = 1600;
  const vistaImagen = document.getElementById('image-preview');
  const quitarImagen = document.getElementById('image-quitar');

  async function achicarImagen(archivo, lado = IMAGEN_LADO, calidad = 0.85) {
    const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bitmap) throw new Error('No se pudo leer esa imagen. Prueba con una foto JPG o PNG.');
    const escala = Math.min(1, lado / Math.max(bitmap.width, bitmap.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(bitmap.width * escala);
    lienzo.height = Math.round(bitmap.height * escala);
    const ctx = lienzo.getContext('2d');
    // JPEG no tiene transparencia: un PNG transparente queda sobre blanco.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.drawImage(bitmap, 0, 0, lienzo.width, lienzo.height);
    bitmap.close?.();
    return lienzo.toDataURL('image/jpeg', calidad);
  }

  // La vista chica de la imagen: la recien elegida o la que ya tiene.
  function pintarImagen() {
    const src = imagenPendiente || imagenPropia;
    vistaImagen.hidden = !src;
    if (src) vistaImagen.src = src;
    else vistaImagen.removeAttribute('src');
    quitarImagen.hidden = !src;
    renderPreview();
  }

  form.elements.image_file.addEventListener('change', async () => {
    const archivo = form.elements.image_file.files[0];
    if (!archivo) return;
    alertBox.hidden = true;
    try {
      imagenPendiente = await achicarImagen(archivo);
    } catch (err) {
      form.elements.image_file.value = '';
      alertBox.textContent = err.message;
      alertBox.hidden = false;
    }
    pintarImagen();
  });

  quitarImagen.addEventListener('click', async () => {
    // La recien elegida se suelta sin preguntar: todavia no se subio.
    if (imagenPendiente) {
      imagenPendiente = null;
      form.elements.image_file.value = '';
      pintarImagen();
      return;
    }
    if (!editandoId || !window.confirm('¿Quitar la imagen de este evento?')) return;
    quitarImagen.disabled = true;
    try {
      await apiRequest(`api/events/${encodeURIComponent(editandoId)}/image`, { method: 'DELETE' });
      imagenPropia = null;
      pintarImagen();
      await loadMyEvents();
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
    } finally {
      quitarImagen.disabled = false;
    }
  });

  async function subirImagen(eventId, dataUrl) {
    await apiRequest(`api/events/${encodeURIComponent(eventId)}/image`, {
      method: 'POST',
      body: { data: dataUrl.split(',')[1] || '' },
      timeout: 60_000,
    });
  }

  // --- Reglamento del evento ------------------------------------------------
  // Un PDF por evento: se sube al guardar el evento (hace falta su id) y se
  // puede quitar al editarlo. Con reglamento, inscribirse pide aceptarlo.
  const REGLAMENTO_MAX = 10 * 1024 * 1024;
  const pistaReglamento = document.getElementById('rules-actual');
  const quitarReglamento = document.getElementById('rules-quitar');
  const PISTA_REGLAMENTO = pistaReglamento.textContent;

  function mostrarReglamento(event) {
    quitarReglamento.hidden = !event?.has_rules;
    pistaReglamento.replaceChildren();
    if (!event?.has_rules) {
      pistaReglamento.textContent = PISTA_REGLAMENTO;
      return;
    }
    const ver = document.createElement('a');
    ver.href = `/eventos/${encodeURIComponent(event.id)}/reglamento`;
    ver.target = '_blank';
    ver.rel = 'noopener';
    ver.textContent = 'ver el actual';
    pistaReglamento.append('Este evento ya tiene reglamento (', ver, '). Sube otro PDF para reemplazarlo.');
  }

  quitarReglamento.addEventListener('click', async () => {
    if (!editandoId || !window.confirm('¿Quitar el reglamento de este evento? Quien se inscriba ya no tendrá que aceptarlo.')) return;
    quitarReglamento.disabled = true;
    try {
      await apiRequest(`api/events/${encodeURIComponent(editandoId)}/rules`, { method: 'DELETE' });
      mostrarReglamento(null);
      await loadMyEvents();
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
    } finally {
      quitarReglamento.disabled = false;
    }
  });

  // El archivo como base64, que es como lo recibe la API.
  function aBase64(archivo) {
    return new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onload = () => resolve(String(lector.result).split(',')[1] || '');
      lector.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      lector.readAsDataURL(archivo);
    });
  }

  async function subirReglamento(eventId, archivo) {
    if (archivo.size > REGLAMENTO_MAX) throw new Error('El reglamento puede pesar hasta 10 MB.');
    await apiRequest(`api/events/${encodeURIComponent(eventId)}/rules`, {
      method: 'POST',
      body: { filename: archivo.name, data: await aBase64(archivo) },
      timeout: 60_000,
    });
  }

  // --- QR de las fotos ----------------------------------------------------
  // Aparece al editar un evento que ya tiene album. El SVG lo genera el
  // servidor; el PNG se dibuja aqui a partir del SVG, en grande.
  const qrImg = document.getElementById('photos-qr-img');
  let qrEvento = null;

  function mostrarQrFotos(event) {
    const caja = document.getElementById('photos-qr');
    qrEvento = event.photos_url ? event : null;
    caja.hidden = !qrEvento;
    if (!qrEvento) return;
    const svg = `api/events/${encodeURIComponent(event.id)}/photos-qr.svg`;
    qrImg.src = svg;
    const enlace = document.getElementById('photos-qr-svg');
    enlace.href = svg;
    enlace.download = `qr-fotos-${event.id}.svg`;
    document.getElementById('photos-qr-link').textContent = `${window.location.host}/fotos/${event.id}`;
  }

  document.getElementById('photos-qr-png').addEventListener('click', () => {
    if (!qrEvento || !qrImg.complete) return;
    const lado = 1024;
    const lienzo = document.createElement('canvas');
    lienzo.width = lado;
    lienzo.height = lado;
    const pincel = lienzo.getContext('2d');
    pincel.imageSmoothingEnabled = false;
    pincel.drawImage(qrImg, 0, 0, lado, lado);
    lienzo.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `qr-fotos-${qrEvento.id}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  });

  document.getElementById('edit-cancel').addEventListener('click', () => {
    terminarEdicion();
    irA('eventos');
  });
  const eventCats = document.getElementById('event-cats');
  const eventCatsHint = document.getElementById('event-cats-hint');

  // Las que la persona ya marco sobreviven a que la lista se redibuje.
  const marcadasNuevo = new Set();

  function renderCategoriasFormulario() {
    eventCats.textContent = '';
    for (const id of [...marcadasNuevo]) if (!store.categoria(id)) marcadasNuevo.delete(id);

    for (const cat of store.categorias) {
      const label = el('label', `check-chip cat-c-${cat.color}`);
      const input = el('input');
      input.type = 'checkbox';
      input.value = cat.id;
      input.checked = marcadasNuevo.has(cat.id);
      input.addEventListener('change', () => {
        if (input.checked) marcadasNuevo.add(cat.id);
        else marcadasNuevo.delete(cat.id);
      });
      const textos = el('span', 'check-chip-text');
      textos.append(el('span', 'check-chip-title', cat.name || 'Sin nombre'), el('span', 'check-chip-sub', resumenCategoria(cat)));
      label.append(input, textos);
      eventCats.append(label);
    }

    eventCatsHint.textContent = '';
    if (!store.disponible) {
      eventCatsHint.append('No se pudieron cargar tus categorías. Puedes publicar sin ellas y asignarlas después.');
      return;
    }
    if (!store.categorias.length) {
      eventCatsHint.append('Aún no tienes categorías: crea una aquí abajo, o publica sin ellas y asígnalas después.');
      return;
    }
    const ir = el('button', 'link-btn', 'Editar subcategorías');
    ir.type = 'button';
    ir.dataset.ir = 'categorias';
    eventCatsHint.append('Para dividir una por rama, edad o nivel: ', ir);
  }

  // --- Categoria rapida desde el formulario --------------------------------
  // El caso mas comun ("Open, equipos de 5") se arma sin salir del formulario.
  const quickName = document.getElementById('quick-cat-name');
  const quickMode = document.getElementById('quick-cat-mode');
  const quickSize = document.getElementById('quick-cat-size');
  const quickSizeWrap = document.getElementById('quick-cat-size-wrap');
  document.getElementById('quick-cat').hidden = !store.disponible;

  quickMode.addEventListener('change', () => {
    quickSizeWrap.hidden = quickMode.value !== 'equipos';
  });

  function crearCategoriaRapida() {
    const name = quickName.value.trim();
    if (!name) {
      quickName.focus();
      return;
    }
    // La confirmacion va en el mismo recuadro y no en el aviso flotante: ese
    // aviso tapaba el boton "Publicar evento" justo cuando se iba a pulsar.
    const estado = document.getElementById('quick-cat-status');
    try {
      const nueva = store.agregarCategoria({ name, mode: quickMode.value, team_size: quickSize.value });
      marcadasNuevo.add(nueva.id);
      quickName.value = '';
      renderCategoriasFormulario();
      renderPreview();
      estado.textContent = `Listo: «${nueva.name}» (${store.modalidadTexto(nueva)}) quedó creada y marcada para este evento.`;
      quickName.focus();
    } catch (err) {
      estado.textContent = err.message;
    }
  }

  document.getElementById('quick-cat-add').addEventListener('click', crearCategoriaRapida);
  // Enter en el nombre agrega la categoria; sin esto publicaba el evento.
  quickName.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    crearCategoriaRapida();
  });

  // Lo que la tarjeta publica saca de las inscripciones y las categorias: sin esto,
  // la vista previa de un evento por equipos mostraba el precio de una persona. Al
  // crear uno sale de las categorias marcadas, con la regla de tamanoDeEquipo().
  function equipoDelFormulario() {
    const editado = misEventos.find((e) => e.id === editandoId);
    if (editado) return { team_size: editado.team_size, registered_count: editado.registered_count };
    const cats = [...marcadasNuevo].map((id) => store.categoria(id)).filter(Boolean);
    const tamanos = new Set(cats.map((c) => (c.mode === 'parejas' ? 2 : Number(c.team_size))));
    const porEquipos = cats.length > 0 && tamanos.size === 1 && !cats.some((c) => c.mode === 'individual');
    return { team_size: porEquipos ? [...tamanos][0] : null, registered_count: 0 };
  }

  // Vista previa en vivo con la misma tarjeta de la lista publica.
  const preview = document.getElementById('event-preview');
  function renderPreview() {
    if (cobros) cobros.pintarNota();
    const f = form.elements;
    const precio = Math.round(Number(f.price.value || 0)) * 100;
    const cupo = Number(f.capacity.value) || null;
    const fecha = f.starts_at.value ? desdeColombia(f.starts_at.value) : null;
    const fin = f.ends_at.value ? desdeColombia(f.ends_at.value) : null;
    const card = createEventCard({
      id: 0,
      title: f.title.value.trim() || 'Título del evento',
      location: f.location.value.trim() || 'Lugar del evento',
      starts_at: (fecha && !Number.isNaN(fecha.getTime()) ? fecha : new Date()).toISOString(),
      ends_at: fin && fecha && fin > fecha ? fin.toISOString() : null,
      price_cents: precio,
      currency: 'cop',
      capacity: cupo,
      ...equipoDelFormulario(),
      category: f.category.value,
      registration_open: f.registration_open.checked ? 1 : 0,
      time_confirmed: f.time_tbd.checked ? 0 : 1,
      image_url: imagenPendiente
        || (/^https:\/\/.+/i.test(f.image_url.value.trim()) ? f.image_url.value.trim() : null)
        || imagenPropia,
    });
    // Sin fecha, la tarjeta mostraria la de hoy.
    if (!fecha || Number.isNaN(fecha.getTime())) {
      card.querySelector('.meta').textContent = 'Fecha por definir';
    }
    // Es una muestra: no lleva a ninguna parte ni entra en el orden del Tab.
    card.removeAttribute('href');
    card.setAttribute('aria-hidden', 'true');
    card.tabIndex = -1;
    preview.textContent = '';
    preview.append(card);
  }

  let previewTimer;
  form.addEventListener('input', () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 200);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    successBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = editandoId ? 'Guardando...' : 'Publicando...';

    // .elements y no form.title: "title" tambien es una propiedad nativa.
    const f = form.elements;
    // El formulario pide pesos enteros; la base guarda centavos.
    const priceUnits = Math.round(Number(f.price.value || 0));
    const capacityValue = f.capacity.value.trim();

    try {
      const editado = editandoId;
      const { event } = await apiRequest(editado ? `api/events/${encodeURIComponent(editado)}` : 'api/events', {
        method: editado ? 'PUT' : 'POST',
        body: {
          title: f.title.value.trim(),
          description: f.description.value.trim(),
          category: f.category.value,
          location: f.location.value.trim(),
          starts_at: f.starts_at.value ? desdeColombia(f.starts_at.value).toISOString() : '',
          ends_at: f.ends_at.value ? desdeColombia(f.ends_at.value).toISOString() : '',
          price_cents: priceUnits * 100,
          poliza_cents: Math.round(Number(f.poliza_valor.value || 0)) * 100,
          poliza_cubre: f.poliza_cubre.value.trim(),
          includes: f.includes.value.trim(),
          recordatorio_nota: f.recordatorio_nota.value.trim(),
          recordatorios: f.recordatorios.checked,
          inscripciones_hasta: f.inscripciones_hasta.value,
          capacity: capacityValue === '' ? null : Number(capacityValue),
          // Un enlace escrito manda sobre la imagen subida; una imagen nueva
          // elegida manda sobre los dos (se sube despues de guardar).
          image_url: f.image_url.value.trim() || imagenPropia || '',
          photos_url: f.photos_url.value.trim(),
          registration_open: f.registration_open.checked,
          time_confirmed: !f.time_tbd.checked,
        },
      });
      if (!editado && marcadasNuevo.size) store.asignar(event.id, [...marcadasNuevo]);
      // El reglamento, despues de guardar: necesita el id del evento.
      const reglamento = f.rules_file.files[0];
      if (reglamento) {
        try {
          await subirReglamento(event.id, reglamento);
        } catch (err) {
          throw new Error(`El evento se guardó, pero el reglamento no se pudo subir: ${err.message}`);
        }
      }
      if (imagenPendiente) {
        try {
          await subirImagen(event.id, imagenPendiente);
        } catch (err) {
          throw new Error(`El evento se guardó, pero la imagen no se pudo subir: ${err.message}`);
        }
      }
      marcadasNuevo.clear();
      document.getElementById('form-success-text').textContent = editado ? 'Cambios guardados.' : 'Evento publicado correctamente.';
      successBox.hidden = false;
      if (editado) terminarEdicion();
      form.reset();
      syncPrecio();
      imagenPendiente = null;
      imagenPropia = null;
      pintarImagen();
      quickSizeWrap.hidden = true;
      document.getElementById('quick-cat-status').textContent =
        'Queda marcada para este evento. En parejas y equipos, el capitán crea el equipo y los demás entran con su código.';
      renderCategoriasFormulario();
      renderPreview();
      await loadMyEvents();
      llenarEventosDeNovedad();
      successBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
      alertBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = etiquetaEnviar();
    }
  });

  // Cualquier cambio en las categorias se refleja en la tabla y el formulario,
  // que estan en otras pestanas: se espera a que la persona deje de escribir.
  let refrescoTimer;
  store.alCambiar(() => {
    contar('count-categorias', store.categorias.length);
    clearTimeout(refrescoTimer);
    refrescoTimer = setTimeout(() => {
      renderEventos();
      renderCategoriasFormulario();
    }, 300);
  });

  // --- Novedades ---------------------------------------------------------
  const postForm = document.getElementById('post-form');
  const postAlert = document.getElementById('post-alert');
  const postSuccess = document.getElementById('post-success');
  const postSubmitBtn = document.getElementById('post-submit-btn');
  const postsTable = document.getElementById('posts-table');
  const postsBody = document.getElementById('posts-body');
  const postsEmpty = document.getElementById('posts-empty');

  // Novedad que se esta corrigiendo en el formulario (null: una nueva).
  let postEditando = null;
  const etiquetaPost = () => (postEditando ? 'Guardar cambios' : 'Publicar novedad');

  // --- Desde un enlace y su foto (D55) ---------------------------------------
  // Pegar el enlace trae lo que la red deje leer (titulo e imagen). La foto,
  // traida o elegida desde el celular, se achica aqui como la de un evento y
  // se sube despues de guardar, porque necesita el id de la novedad.
  const NOMBRE_RED = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', web: 'esa página' };
  const PISTA_ENLACE = document.getElementById('post-link-estado').textContent;
  const estadoEnlace = document.getElementById('post-link-estado');
  const traerBtn = document.getElementById('post-link-traer');
  const vistaPost = document.getElementById('post-image-preview');
  const quitarPostBtn = document.getElementById('post-image-quitar');
  let postImagenPendiente = null;
  let postImagenPropia = null;
  let enlaceTraido = '';

  function pintarImagenPost() {
    const src = postImagenPendiente || postImagenPropia;
    vistaPost.hidden = !src;
    if (src) vistaPost.src = src;
    else vistaPost.removeAttribute('src');
    quitarPostBtn.hidden = !src;
  }

  // La imagen traida llega como data: URL; se pasa a archivo para achicarla.
  function archivoDe(dataUrl) {
    const [cabeza, datos] = dataUrl.split(',');
    const bytes = Uint8Array.from(atob(datos), (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: cabeza.slice(5, cabeza.indexOf(';')) });
  }

  async function traerEnlace() {
    const url = postForm.elements.link_url.value.trim();
    if (!url) {
      estadoEnlace.textContent = 'Pega primero el enlace de la publicación.';
      return;
    }
    if (url === enlaceTraido) return;
    traerBtn.disabled = true;
    estadoEnlace.textContent = 'Buscando la publicación…';
    try {
      const { fuente, titulo, imagen } = await apiRequest('api/posts/enlace', { method: 'POST', body: { url }, timeout: 30_000 });
      enlaceTraido = url;
      if (titulo && !postForm.elements.title.value.trim()) postForm.elements.title.value = titulo;
      if (imagen) {
        postImagenPendiente = await achicarImagen(archivoDe(imagen));
        pintarImagenPost();
      }
      const red = NOMBRE_RED[fuente] || 'esa página';
      const rep = reproductorDe(url);
      // Un video se reproduce dentro de Novedades (D61): la portada es opcional.
      if (rep) {
        estadoEnlace.textContent = imagen
          ? `Listo: el video de ${rep.red} se va a ver dentro de Novedades, con esta portada. Revisa el título.`
          : `El video de ${rep.red} se va a ver dentro de Novedades. ${titulo ? 'Revisa el título' : 'Escribe el título'}; la portada es opcional (una captura sirve).`;
      } else if (fuente === 'tiktok') {
        estadoEnlace.textContent = 'Ese enlace no es de un video. Abre el video en el navegador y copia su enlace completo (el que dice /video/) para que se vea dentro de Novedades.';
      } else if (imagen) estadoEnlace.textContent = `Listo: trajimos la imagen${titulo ? ' y el título' : ''} de ${red}. Revísalos antes de publicar.`;
      else estadoEnlace.textContent = `${red.charAt(0).toUpperCase()}${red.slice(1)} no deja traer la imagen: súbela abajo (una captura sirve)${titulo ? '' : ' y escribe el título'}.`;
    } catch (err) {
      estadoEnlace.textContent = err.message;
    } finally {
      traerBtn.disabled = false;
    }
  }

  traerBtn.addEventListener('click', traerEnlace);
  // Al pegar se trae solo: el boton queda para quien escribe el enlace a mano.
  postForm.elements.link_url.addEventListener('paste', () => setTimeout(traerEnlace, 0));

  postForm.elements['post-image-file'].addEventListener('change', async () => {
    const archivo = postForm.elements['post-image-file'].files[0];
    if (!archivo) return;
    postAlert.hidden = true;
    try {
      postImagenPendiente = await achicarImagen(archivo);
    } catch (err) {
      postForm.elements['post-image-file'].value = '';
      postAlert.textContent = err.message;
      postAlert.hidden = false;
    }
    pintarImagenPost();
  });

  quitarPostBtn.addEventListener('click', async () => {
    // La recien elegida se suelta sin preguntar: todavia no se subio.
    if (postImagenPendiente) {
      postImagenPendiente = null;
      postForm.elements['post-image-file'].value = '';
      pintarImagenPost();
      return;
    }
    if (!postEditando || !window.confirm('¿Quitar la imagen de esta novedad?')) return;
    quitarPostBtn.disabled = true;
    try {
      await apiRequest(`api/posts/${encodeURIComponent(postEditando)}/image`, { method: 'DELETE' });
      postImagenPropia = null;
      pintarImagenPost();
      await loadMyPosts();
    } catch (err) {
      postAlert.textContent = err.message;
      postAlert.hidden = false;
    } finally {
      quitarPostBtn.disabled = false;
    }
  });

  function editarPost(post) {
    postEditando = post.id;
    const f = postForm.elements;
    f.title.value = post.title;
    f.excerpt.value = post.excerpt || '';
    f.link_url.value = post.link_url || '';
    f.body.value = post.body || '';
    f.etiqueta.value = post.etiqueta || '';
    f.hasta.value = post.hasta || '';
    f.evento_id.value = post.evento_id ? String(post.evento_id) : '';
    enlaceTraido = post.link_url || '';
    postImagenPendiente = null;
    postImagenPropia = post.image_url || null;
    pintarImagenPost();
    estadoEnlace.textContent = PISTA_ENLACE;
    document.getElementById('post-form-title').textContent = 'Editar novedad';
    document.getElementById('post-edit-title').textContent = post.title;
    document.getElementById('post-edit-banner').hidden = false;
    postAlert.hidden = true;
    postSuccess.hidden = true;
    postSubmitBtn.textContent = etiquetaPost();
    postForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    f.title.focus({ preventScroll: true });
  }

  function terminarEdicionPost() {
    postEditando = null;
    postForm.reset();
    postImagenPendiente = null;
    postImagenPropia = null;
    enlaceTraido = '';
    pintarImagenPost();
    estadoEnlace.textContent = PISTA_ENLACE;
    document.getElementById('post-form-title').textContent = 'Nueva novedad';
    document.getElementById('post-edit-banner').hidden = true;
    postSubmitBtn.textContent = etiquetaPost();
  }

  document.getElementById('post-edit-cancel').addEventListener('click', () => {
    terminarEdicionPost();
    postAlert.hidden = true;
  });

  // Poner primero (D73): la ultima que se pone va adelante.
  async function destacarPost(post) {
    postAlert.hidden = true;
    try {
      await apiRequest(`api/posts/${encodeURIComponent(post.id)}/destacar`, { method: 'POST', body: { destacada: !post.destacada_at } });
      await loadMyPosts();
    } catch (err) {
      postAlert.textContent = err.message;
      postAlert.hidden = false;
    }
  }

  async function borrarPost(post) {
    if (!window.confirm(`¿Borrar "${post.title}"? Deja de verse en Novedades y no se puede recuperar.`)) return;
    try {
      await apiRequest(`api/posts/${encodeURIComponent(post.id)}`, { method: 'DELETE' });
      if (postEditando === post.id) terminarEdicionPost();
      await loadMyPosts();
    } catch (err) {
      postAlert.textContent = err.message;
      postAlert.hidden = false;
    }
  }

  async function loadMyPosts() {
    const { posts } = await apiRequest('api/posts/mine');
    postsBody.textContent = '';
    contar('count-novedades', posts.length);

    if (posts.length === 0) {
      postsTable.hidden = true;
      postsEmpty.hidden = false;
      return;
    }
    postsTable.hidden = false;
    postsEmpty.hidden = true;

    posts.forEach((post) => {
      const row = el('tr');
      const titleCell = el('td');
      const link = el('a', 'cell-link', post.title);
      link.href = `/novedades/${encodeURIComponent(post.id)}`;
      titleCell.append(link);
      // Debajo del titulo: cuando se publico, si va adelante y hasta cuando se ve.
      const escondida = post.hasta && post.hasta < hoyEnColombia();
      titleCell.append(el('span', 'cell-sub', [
        formatShortDate(sqlToIso(post.created_at)),
        post.destacada_at ? 'Va primero' : '',
        post.hasta ? `${escondida ? 'Escondida desde el' : 'Se esconde después del'} ${formatDia(post.hasta)}` : '',
      ].filter(Boolean).join(' · ')));

      const actionsCell = celda('cell-actions');
      const primero = el('button', 'btn btn-ghost btn-sm', post.destacada_at ? 'Quitar de primero' : 'Poner primero');
      primero.type = 'button';
      primero.setAttribute('aria-label', `${primero.textContent}: ${post.title}`);
      primero.addEventListener('click', () => destacarPost(post));
      const editar = el('button', 'btn btn-ghost btn-sm', 'Editar');
      editar.type = 'button';
      editar.setAttribute('aria-label', `Editar ${post.title}`);
      editar.addEventListener('click', () => editarPost(post));
      const borrar = el('button', 'btn btn-ghost btn-sm btn-ghost--danger', 'Borrar');
      borrar.type = 'button';
      borrar.setAttribute('aria-label', `Borrar ${post.title}`);
      borrar.addEventListener('click', () => borrarPost(post));
      actionsCell.append(primero, editar, borrar);

      row.append(titleCell, actionsCell);
      postsBody.append(row);
    });
  }

  postForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    postAlert.hidden = true;
    postSuccess.hidden = true;
    postSubmitBtn.disabled = true;
    postSubmitBtn.textContent = postEditando ? 'Guardando...' : 'Publicando...';

    const editado = postEditando;
    try {
      const { post } = await apiRequest(editado ? `api/posts/${encodeURIComponent(editado)}` : 'api/posts', {
        method: editado ? 'PUT' : 'POST',
        body: {
          title: postForm.elements.title.value.trim(),
          excerpt: postForm.elements.excerpt.value.trim(),
          body: postForm.elements.body.value.trim(),
          link_url: postForm.elements.link_url.value.trim(),
          etiqueta: postForm.elements.etiqueta.value.trim(),
          hasta: postForm.elements.hasta.value,
          evento_id: postForm.elements.evento_id.value,
        },
      });
      if (postImagenPendiente) {
        await apiRequest(`api/posts/${encodeURIComponent(post.id)}/image`, {
          method: 'POST',
          body: { data: postImagenPendiente.split(',')[1] || '' },
          timeout: 60_000,
        });
      }
      postSuccess.textContent = editado ? 'Cambios guardados.' : 'Novedad publicada correctamente.';
      postSuccess.hidden = false;
      terminarEdicionPost();
      await loadMyPosts();
    } catch (err) {
      postAlert.textContent = err.message;
      postAlert.hidden = false;
    } finally {
      postSubmitBtn.disabled = false;
      postSubmitBtn.textContent = etiquetaPost();
    }
  });

  // --- Patrocinadores (D73): js/patrocinadores-panel.js ---------------------
  const patrocinadores = iniciarPatrocinadores({ achicarImagen, contar, toast });

  // --- Cobros (D88): js/cobros-panel.js --------------------------------------
  const cobros = cobraPropio ? iniciarCobros({ estado: estadoCobro, toast }) : null;

  // --- Quejas (D79): js/quejas-panel.js --------------------------------------
  const quejas = iniciarQuejas({ contar, alCambiar: loadMyEvents });

  // Los eventos a los que puede llevar una novedad. Uno cancelado no: su pagina ya
  // no existe para el publico.
  function llenarEventosDeNovedad() {
    const lista = postForm.elements.evento_id;
    const elegido = lista.value;
    const eventos = misEventos.filter((e) => e.status === 'published');
    lista.replaceChildren(new Option('No, abre la nota', ''), ...eventos.map((e) => new Option(`${e.title} · ${formatShortDate(e.starts_at)}`, e.id)));
    lista.value = elegido;
  }

  contar('count-categorias', store.categorias.length);
  renderCategoriasFormulario();
  renderPreview();
  await quejas.cargar().catch(() => {});
  await loadMyEvents();
  // Con los eventos ya cargados, la tarjeta "Eventos donde se compite" del
  // editor puede listarlos.
  editorCategorias.render();
  await loadMyPosts();
  llenarEventosDeNovedad();
  await patrocinadores.cargar();
  if (!cobraPropio) await iniciarInteresados({ contar, admin: user.role === 'root' }).cargar();
})();
