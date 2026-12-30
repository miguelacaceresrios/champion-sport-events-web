// --- Categorias del evento ---------------------------------------------------
const RAMA_TEXTO = { femenina: 'Femenina', masculina: 'Masculina', mixta: 'Mixta' };

// "Femenina · 18–29 años": lo que define una subcategoria, en una linea.
function detalleSub(s) {
  const partes = [];
  if (RAMA_TEXTO[s.branch]) partes.push(RAMA_TEXTO[s.branch]);
  if (s.age_min !== null && s.age_max !== null) partes.push(`${s.age_min}–${s.age_max} años`);
  else if (s.age_min !== null) partes.push(`${s.age_min}+ años`);
  else if (s.age_max !== null) partes.push(`hasta ${s.age_max} años`);
  return partes.join(' · ');
}

// Para la lista de categorias del formulario: si el nombre ya dice la rama
// ("Equipos mixtos"), no se repite entre parentesis. "Equipos mixtos (Mixta)
// — quedan 30 equipos" no cabia en el celular.
function detalleOpcion(s) {
  const rama = RAMA_TEXTO[s.branch];
  const repetida = rama && s.name.toLowerCase().includes(rama.slice(0, 4).toLowerCase());
  return detalleSub(repetida ? { ...s, branch: null } : s);
}

function modalidadTexto(cat) {
  if (cat.mode === 'equipos') return `Equipos de ${cat.team_size}`;
  return cat.mode === 'parejas' ? 'Parejas' : 'Individual';
}

// "quedan 3 equipos", "queda 1 cupo" o "sin cupo". Vacio si no hay tope. Cuenta lo
// pagado, como la ficha de arriba: un pago a medias guarda el cupo 30 minutos y solo
// pesa cuando ya no queda ningun otro.
function textoCupo({ capacity, taken, pagados, cat }) {
  if (!capacity) return '';
  const n = taken >= capacity ? 0 : capacity - pagados;
  if (n === 0) return 'sin cupo';
  const [uno, varios] = { equipos: ['equipo', 'equipos'], parejas: ['pareja', 'parejas'] }[cat.mode] || ['cupo', 'cupos'];
  return n === 1 ? `queda 1 ${uno}` : `quedan ${n} ${varios}`;
}

// Recuadro "Categorías" en la columna del evento: en cual entrar se decide
// antes de abrir el formulario.
// conCupo: false cuando las inscripciones no han abierto o el evento ya paso:
// "quedan 30 equipos" no dice nada si todavia no se puede entrar.
function renderDivisionsBox(divisions, { conCupo = true } = {}) {
  const box = document.getElementById('event-divisions');
  const list = document.getElementById('divisions-list');
  if (!divisions.length) return;
  for (const cat of divisions) {
    const item = document.createElement('div');
    item.className = 'division';
    const head = document.createElement('div');
    head.className = 'division-head';
    const name = document.createElement('h3');
    name.textContent = cat.name;
    const mode = document.createElement('span');
    mode.className = 'division-mode';
    mode.textContent = modalidadTexto(cat);
    head.append(name, mode);
    item.append(head);
    if (cat.description) {
      const desc = document.createElement('p');
      desc.className = 'division-desc';
      desc.textContent = cat.description;
      item.append(desc);
    }
    if (cat.subcategories.length) {
      const subs = document.createElement('ul');
      subs.className = 'division-subs';
      for (const s of cat.subcategories) {
        const li = document.createElement('li');
        const strong = document.createElement('strong');
        strong.textContent = s.name;
        li.append(strong);
        const extra = [detalleSub(s), conCupo && textoCupo({ capacity: s.capacity, taken: s.taken, pagados: s.pagados, cat })].filter(Boolean).join(' · ');
        if (extra) {
          const span = document.createElement('span');
          span.textContent = extra;
          li.append(span);
        }
        subs.append(li);
      }
      item.append(subs);
    }
    list.append(item);
  }
  box.hidden = false;
}

(async function initEventDetail() {
  const params = new URLSearchParams(window.location.search);
  const eventId = idDeLaRuta();
  const section = document.getElementById('event-section');
  const notFound = document.getElementById('not-found-section');
  const alertBox = document.getElementById('event-alert');
  const registerBtn = document.getElementById('register-btn');

  if (!eventId) {
    notFound.hidden = false;
    return;
  }

  let event;
  try {
    ({ event } = await apiRequest(`api/events/${encodeURIComponent(eventId)}`));
  } catch {
    notFound.hidden = false;
    return;
  }

  document.title = `${event.title} — Champion Sport Events`;

  // Con foto se muestra la foto; sin foto, el panel de marca. La columna
  // izquierda quedaba practicamente vacia en los eventos sin imagen.
  const imageBox = document.getElementById('event-image');
  if (event.image_url) {
    const img = document.createElement('img');
    img.src = event.image_url;
    img.alt = '';
    img.onerror = () => {
      img.remove();
      imageBox.append(createEventImagePlaceholder(event, 'detail-image-inner'));
    };
    imageBox.append(img);
  } else {
    imageBox.append(createEventImagePlaceholder(event, 'detail-image-inner'));
  }
  imageBox.hidden = false;

  // En uno ya realizado la hora no le sirve a nadie; en uno anunciado sin
  // hora se dice "Hora por confirmar".
  // La disciplina va adelante, como en un dorsal: RUNNING · SABADO 12...
  const cuando = new Date(event.starts_at) <= new Date()
    ? formatWeekday(event.starts_at)
    : `${formatWeekday(event.starts_at)} · ${eventTime(event)}`;
  document.getElementById('event-meta').textContent = [CATEGORY_LABELS[event.category], cuando].filter(Boolean).join(' · ');
  document.getElementById('event-title').textContent = event.title;
  document.getElementById('event-location').textContent = event.location;
  // Sin descripcion no se rellena con "Sin descripción adicional": el hueco
  // se cierra y lo que incluye sube.
  const descripcion = (event.description || '').trim();
  const descripcionBox = document.getElementById('event-description');
  descripcionBox.textContent = descripcion;
  descripcionBox.hidden = !descripcion;

  // Lo que incluye la inscripción: una línea por cosa, tal como la escribió el
  // organizador. Es la duda número uno de quien está por pagar.
  const incluye = (event.includes || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (incluye.length) {
    const lista = document.getElementById('includes-list');
    for (const cosa of incluye) {
      const li = document.createElement('li');
      li.textContent = cosa;
      lista.append(li);
    }
    // En uno ya realizado se cuenta en pasado.
    if (new Date(event.starts_at) <= new Date()) document.querySelector('#event-includes h2').textContent = 'Qué incluyó la inscripción';
    document.getElementById('event-includes').hidden = false;
  }

  // Anunciado sin inscripciones: ni precio ni cupos, solo que abren pronto. Si las
  // cerraron a mano con gente adentro, cuenta como el cierre de abajo.
  const abierto = registrationOpen(event) || cerroAMano(event);
  // Ya paso el ultimo dia para inscribirse (D73) o no cabe nadie mas (D78): no entra
  // gente nueva, pero los compañeros de un equipo ya pago siguen entrando con su
  // codigo. La plaza la pago el capitan y no ocupan cupo.
  const cerradas = inscripcionesCerradas(event) || cerroAMano(event);
  const lleno = Boolean(event.capacity) && event.registered_count >= event.capacity;
  const priceText = !abierto ? 'Muy pronto' : cerradas ? 'Cerradas' : formatPrice(precioDeInscripcion(event), event.currency);
  // Si todo el evento es por equipos se muestra la plaza completa, que paga el
  // capitan (D67). Si se mezcla con individuales, el precio es el de cada uno.
  const enGrupo = Array.isArray(event.divisions) && event.divisions.some((c) => c.mode !== 'individual');
  // La poliza es opcional y por equipo: la paga el capitan con la plaza (D71).
  const ofrecePoliza = event.poliza_cents > 0 && event.price_cents > 0;
  const etiquetaPrecio = !event.price_cents ? 'Inscripción'
    : event.team_size === 2 ? 'Inscripción por pareja'
      : event.team_size ? 'Inscripción por equipo'
        : enGrupo ? 'Inscripción por persona' : 'Inscripción';
  document.getElementById('panel-price-label').textContent = abierto && !cerradas ? etiquetaPrecio : 'Inscripciones';
  document.getElementById('panel-price').textContent = priceText;
  document.getElementById('panel-organizer').textContent = event.organizer_name;

  const isPast = new Date(event.starts_at) <= new Date();
  // De uno ya realizado no se muestra precio: no hay nada que comprar.
  if (isPast) {
    document.getElementById('panel-price-label').hidden = true;
    document.getElementById('panel-price').hidden = true;
  }

  // Debajo del precio, con inscripciones abiertas (D56): a cuanto sale por
  // persona, quien paga y con que se paga.
  if (abierto && !cerradas && !isPast && event.price_cents > 0) {
    if (event.team_size) {
      const linea = document.getElementById('panel-price-equipo');
      const quien = event.team_size === 2 ? 'paga quien crea la pareja' : `equipo de ${event.team_size} · paga el capitán`;
      linea.textContent = `${formatMoney(event.price_cents, event.currency)} por persona · ${quien}`;
      linea.hidden = false;
    }
    if (ofrecePoliza && enGrupo) {
      const poliza = document.getElementById('panel-price-poliza');
      poliza.textContent = `Póliza deportista opcional: ${formatMoney(event.poliza_cents, event.currency)} por ${event.team_size === 2 ? 'pareja' : 'equipo'}`;
      poliza.hidden = false;
    }
    document.getElementById('panel-price-notas').hidden = false;
  }

  // Cupos, como en la tarjeta grande del evento (D64, D65): cuantos quedan, lo
  // ya pagado en verde ("8 equipos inscritos") y la barra de bloques. Con pocos,
  // en ambar y "Se están acabando".
  const left = spotsLeft(event);
  if (left !== null && abierto && !cerradas && !isPast && event.status !== 'cancelled') {
    const cupos = document.getElementById('panel-spots');
    const pocos = createSpotsTag(event).classList.contains('spots-tag--low');
    cupos.classList.toggle('is-low', pocos);
    cupos.classList.toggle('con-gente', !pocos && left < event.capacity);
    document.getElementById('panel-spots-text').textContent = textoDeCupos(event, left);
    document.getElementById('panel-spots-nota').textContent = pocos ? 'Se están acabando' : notaDeInscritos(event, left);
    cupos.querySelector('.barra-cupos')?.remove();
    cupos.append(barraDeCupos(event, left));
    cupos.hidden = false;
  }

  const hint = document.getElementById('panel-hint');
  const panel = document.querySelector('.detail-panel');

  // Barra fija de celular. Aparece cuando el panel no esta en pantalla y
  // todavia hay inscripcion posible; tocarla lleva al panel y hace lo mismo que
  // el boton de verdad, que es el que sabe si hay sesion o no.
  const sticky = document.getElementById('sticky-cta');
  const stickyBtn = document.getElementById('sticky-register');
  let panelVisible = true;
  // Mirando la camiseta la barra estorba: invita a otra compra y tapa el boton
  // de pagar cuando llega al borde de abajo (D75). Cuenta desde que ocupa media
  // pantalla: entre la ficha y la camiseta hay poco, y si bastara con que
  // asomara, la barra casi nunca saldria.
  let camisetaVisible = false;
  document.getElementById('sticky-price').textContent = priceText;
  document.getElementById('sticky-sub').textContent =
    left !== null && abierto && !cerradas && !isPast ? createSpotsTag(event).textContent : formatEventDate(event);

  function syncSticky() {
    const puede = !registerBtn.disabled && !registerBtn.hidden;
    sticky.hidden = !puede || panelVisible || camisetaVisible;
    stickyBtn.textContent = registerBtn.textContent;
    document.body.classList.toggle('has-sticky-cta', !sticky.hidden);
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      panelVisible = entry.isIntersecting;
      syncSticky();
    }).observe(panel);
    new IntersectionObserver(([entry]) => {
      camisetaVisible = entry.isIntersecting;
      syncSticky();
    }, { rootMargin: '0px 0px -50% 0px' }).observe(document.getElementById('camiseta'));
  }

  stickyBtn.addEventListener('click', () => {
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    registerBtn.click();
  });

  // El reglamento del evento: el enlace se ve siempre (tambien antes de que
  // abran las inscripciones) y el formulario pide aceptarlo.
  if (event.has_rules) {
    const ruta = `/eventos/${encodeURIComponent(event.id)}/reglamento`;
    const enlace = document.getElementById('rules-link');
    enlace.href = ruta;
    enlace.hidden = false;
    document.getElementById('rules-form-link').href = ruta;
    document.getElementById('rules-field').hidden = false;
  }

  // Fotos del evento: el album que enlazo el organizador.
  if (event.photos_url) {
    const fotos = document.getElementById('photos-btn');
    fotos.href = event.photos_url;
    // Antes del evento la accion principal es inscribirse: las fotos van en
    // segundo plano.
    if (!isPast) fotos.classList.replace('btn-primary', 'btn-secondary');
    fotos.hidden = false;
  }

  // Compartir: en celular abre el menu del sistema (WhatsApp, Instagram...),
  // en computador copia el enlace. Estos eventos se llenan de boca en boca.
  const shareBtn = document.getElementById('share-btn');
  const shareLabel = document.getElementById('share-label');
  const shareUrl = `${window.location.origin}/eventos/${encodeURIComponent(event.id)}?origen=compartido`;
  if (navigator.share || navigator.clipboard) {
    shareBtn.hidden = false;
    shareBtn.addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: event.title, text: `${event.title} · ${formatShortDate(event.starts_at)}`, url: shareUrl });
        } catch {
          // La persona cerro el menu de compartir: no es un error.
        }
        return;
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        shareLabel.textContent = 'Enlace copiado';
      } catch {
        shareLabel.textContent = 'No se pudo copiar el enlace';
      }
      setTimeout(() => { shareLabel.textContent = 'Compartir evento'; }, 2500);
    });
  }

  // Estado del boton segun el evento. Lo que dependa de la sesion se ajusta
  // despues, para no retrasar el render con dos peticiones mas.
  function applyButtonState(mine, solicitud) {
    if (event.status === 'cancelled') {
      registerBtn.disabled = true;
      registerBtn.textContent = 'Evento cancelado';
      hint.textContent = 'La organización canceló esta fecha.';
    } else if (isPast) {
      // Un boton gris que no hace nada parecia un error. En una edicion pasada
      // no hay nada que comprar: se dice que ya fue y se quita el boton.
      registerBtn.disabled = true;
      registerBtn.hidden = true;
      const asistentes = event.registered_count
        ? ` con ${event.registered_count} ${event.registered_count === 1 ? 'inscrito' : 'inscritos'}`
        : '';
      hint.textContent = `Este evento ${enCurso(event.starts_at, event.ends_at) ? 'empezó' : 'se realizó'} el ${formatDayMonth(event.starts_at)}${asistentes}.`;
      hint.classList.add('panel-status');
    } else if (!abierto) {
      // El "Muy pronto" ya va arriba, en grande: un boton gris que dice lo
      // mismo sobraba.
      registerBtn.disabled = true;
      registerBtn.hidden = true;
      hint.textContent = 'Las anunciamos en Instagram en cuanto abran.';
      hint.classList.add('panel-status');
      // Que no se vaya sin enterarse de cuando abren.
      document.getElementById('notify-btn').hidden = false;
    } else if (mine && mine.status === 'paid') {
      registerBtn.disabled = true;
      registerBtn.textContent = 'Ya estás inscrito';
      const faltan = mine.team && mine.team.members.length < mine.team.size;
      hint.textContent = mine.team
        ? `Tu lugar está confirmado. ${mine.team.name}: ${mine.team.members.length} de ${mine.team.size}.${mine.team.is_captain && faltan ? ' El código para tus compañeros está en Mi cuenta.' : ''}`
        : 'Tu lugar está confirmado. Lo ves en Mi cuenta.';
    } else if (solicitud) {
      registerBtn.disabled = true;
      registerBtn.textContent = 'Esperando a tu capitán';
      hint.textContent = `Le pediste entrar a ${solicitud.team_name}. Cuando tu capitán te acepte, quedas inscrito. Lo ves en Mi cuenta.`;
    } else if (pagoEnProceso(mine)) {
      // Su cupo esta guardado aunque el evento se llene mientras tanto.
      registerBtn.disabled = true;
      registerBtn.textContent = 'Pago en proceso';
      hint.textContent = 'Mercado Pago está procesando tu pago y tu cupo está guardado. Apenas se apruebe, quedas inscrito: no lo pagues de nuevo.';
    } else if (cerradas) {
      // Con equipos, el boton queda para quien trae el codigo de su capitan.
      registerBtn.disabled = !enGrupo;
      registerBtn.hidden = !enGrupo;
      registerBtn.textContent = 'Tengo un código de equipo';
      const cuando = inscripcionesCerradas(event) ? ` el ${formatDia(event.inscripciones_hasta)}` : '';
      hint.textContent = `Las inscripciones cerraron${cuando}.${enGrupo ? ' Si tu capitán ya pagó, entra con tu código.' : ''}`;
      hint.classList.add('panel-status');
    } else if (lleno) {
      registerBtn.disabled = !enGrupo;
      registerBtn.textContent = enGrupo ? 'Tengo un código de equipo' : 'Cupo lleno';
      if (enGrupo) hint.textContent = 'Si tu capitán ya pagó, entra con tu código.';
    } else if (mine && mine.status === 'pending') {
      registerBtn.textContent = 'Terminar mi inscripción';
      hint.textContent = 'Tienes un pago sin completar para este evento.';
    } else {
      // Hasta cuando: el servidor deja de inscribir el dia de cierre o, si no
      // tiene, cuando empieza el evento.
      hint.textContent = event.inscripciones_hasta
        ? `Inscripciones abiertas hasta el ${formatDia(event.inscripciones_hasta)}.`
        : `Inscripciones abiertas hasta el día del evento, el ${formatDayMonth(event.starts_at)}.`;
    }
    syncSticky();
  }

  applyButtonState(null);
  section.hidden = false;

  // Si hay sesion, se mira si esta persona ya esta inscrita: antes dejaba
  // llenar el cuestionario entero para responder "ya estas inscrito" al final.
  (async () => {
    try {
      const { user: sessionUser } = await sesionActual();
      if (!sessionUser) return;
      const { registrations, solicitudes } = await apiRequest('api/account/registrations');
      const delEvento = (r) => String(r.event_id) === String(event.id);
      const mine = registrations.find(delEvento);
      const solicitud = solicitudes.find(delEvento);
      if (mine || solicitud) applyButtonState(mine, solicitud);
    } catch {
      // Sin datos de sesion el boton se queda como esta: el servidor valida igual.
    }
  })();

  const form = document.getElementById('enroll-form');

  // --- Categorias ---------------------------------------------------------
  // Cada opcion que se puede elegir: una subcategoria, o la categoria entera
  // si no tiene subcategorias ("Open").
  const divisions = Array.isArray(event.divisions) ? event.divisions : [];
  const opciones = [];
  for (const cat of divisions) {
    if (!cat.subcategories.length) {
      opciones.push({ id: cat.id, cat, nombre: cat.name, detalle: '', capacity: null, taken: cat.taken });
      continue;
    }
    for (const s of cat.subcategories) {
      opciones.push({ id: s.id, cat, sub: s, nombre: s.name, detalle: detalleOpcion(s), capacity: s.capacity, taken: s.taken, pagados: s.pagados });
    }
  }
  renderDivisionsBox(divisions, { conCupo: abierto && !cerradas && !isPast });

  const divisionField = document.getElementById('division-field');
  const divisionSelect = document.getElementById('division_id');
  const divisionHint = document.getElementById('division-hint');
  const teamField = document.getElementById('team-field');
  const polizaField = document.getElementById('poliza-field');
  const teamInput = document.getElementById('team_name');
  const codeInput = document.getElementById('team_code');
  const codeStatus = document.getElementById('team-code-status');
  const CODE_HINT = codeStatus.textContent;
  // 'crear' (capitan) o 'unirme' (con el codigo del capitan). Cerradas las
  // inscripciones (D73) o sin cupo (D78) ya no se crean equipos.
  let modoEquipo = cerradas || lleno ? 'unirme' : 'crear';
  teamField.querySelector('.segmented').hidden = cerradas || lleno;

  if (opciones.length) {
    // Con una sola opcion ya viene elegida; con varias, la persona elige.
    if (opciones.length > 1) divisionSelect.append(new Option('Elige tu categoría', ''));
    const porCategoria = divisions.length > 1;
    for (const cat of divisions) {
      const grupo = porCategoria ? document.createElement('optgroup') : divisionSelect;
      if (porCategoria) grupo.label = `${cat.name} · ${modalidadTexto(cat)}`;
      for (const o of opciones.filter((x) => x.cat === cat)) {
        const cupo = textoCupo(o);
        const texto = [o.nombre, o.detalle && `(${o.detalle})`, cupo && `— ${cupo}`].filter(Boolean).join(' ');
        const option = new Option(texto, o.id);
        option.disabled = Boolean(o.capacity) && o.taken >= o.capacity;
        grupo.append(option);
      }
      if (porCategoria) divisionSelect.append(grupo);
    }
    divisionField.hidden = false;
  }

  function opcionElegida() {
    return opciones.find((o) => o.id === divisionSelect.value) || null;
  }

  const hayEquipos = opciones.some((o) => o.cat.mode !== 'individual');
  // Si todo el evento es por equipos, crear o unirse se ofrece desde el
  // principio: quien trae un codigo no tiene por que elegir categoria.
  const soloEquipos = hayEquipos && opciones.every((o) => o.cat.mode !== 'individual');

  // Si la subcategoria pide otra edad que la del perfil, no se puede (D46: el
  // servidor tampoco deja). Si solo es la rama, se avisa sin bloquear (D13):
  // la organizacion puede cambiar a la persona de categoria.
  let perfil = null;
  const divisionAviso = document.getElementById('division-aviso');
  function motivoDeEdad(o) {
    if (!o || !o.sub || !perfil) return '';
    const edad = ageAt(perfil.birth_date, event.starts_at);
    if (!divisionMismatch(o.sub, { gender: perfil.gender, age: edad }).includes('edad')) return '';
    return `Esta subcategoría es para ${detalleSub({ ...o.sub, branch: null })} y el día del evento vas a tener ${edad}. Elige la que te corresponde.`;
  }
  function avisarRamaEdad(o) {
    const motivos = o && o.sub && perfil
      ? divisionMismatch(o.sub, { gender: perfil.gender, age: ageAt(perfil.birth_date, event.starts_at) })
      : [];
    divisionAviso.textContent = motivoDeEdad(o) || (motivos.includes('rama')
      ? 'Según tu perfil esta subcategoría no te corresponde (rama). Puedes inscribirte igual; la organización puede pasarte a la que te corresponde.'
      : '');
    divisionAviso.hidden = !divisionAviso.textContent;
  }

  // Si lo elegido (o lo que se esta haciendo) es por equipos.
  function teamActivo() {
    const o = opcionElegida();
    return (o ? o.cat.mode !== 'individual' : soloEquipos) || (hayEquipos && modoEquipo === 'unirme');
  }

  // En equipos y parejas: crear el equipo o entrar con un codigo. Con codigo
  // la categoria la pone el equipo, asi que el selector se esconde.
  function syncDivision() {
    const o = opcionElegida();
    const uniendose = hayEquipos && modoEquipo === 'unirme';
    divisionField.hidden = !opciones.length || uniendose;
    polizaField.hidden = !ofrecePoliza || uniendose || !teamActivo();
    divisionHint.textContent = o?.cat.description || '';
    divisionHint.hidden = !divisionHint.textContent;
    avisarRamaEdad(o);
    teamField.hidden = !teamActivo();
    if (teamField.hidden) return;

    for (const b of teamField.querySelectorAll('[data-team-mode]')) {
      b.setAttribute('aria-checked', String(b.dataset.teamMode === modoEquipo));
    }
    document.getElementById('team-create').hidden = uniendose;
    document.getElementById('team-join').hidden = !uniendose;

    const pareja = o?.cat.mode === 'parejas';
    document.getElementById('team-mode-crear').textContent = pareja ? 'Crear pareja' : 'Crear equipo';
    document.getElementById('team-label').textContent = pareja ? 'Nombre de tu pareja' : 'Nombre de tu equipo';
    document.getElementById('poliza-valor').textContent = `${formatMoney(event.poliza_cents, event.currency)} por ${pareja ? 'pareja' : 'equipo'}`;
    document.getElementById('poliza-cubre').textContent = event.poliza_cubre || '';
    // Despues de inscribirse el nombre no se cambia (D50): se avisa aqui.
    document.getElementById('team-hint').textContent = pareja
      ? 'Revísalo bien: después de inscribirte no se puede cambiar. Pagas la pareja completa y en Mi cuenta tienes el código para que tu pareja entre.'
      : 'Revísalo bien: después de inscribirte no se puede cambiar. Vas a ser el capitán: pagas el equipo completo y en Mi cuenta tienes el código para que entren tus compañeros. Tú los aceptas.';
  }
  divisionSelect.addEventListener('change', syncDivision);
  for (const b of teamField.querySelectorAll('[data-team-mode]')) {
    b.addEventListener('click', () => {
      modoEquipo = b.dataset.teamMode;
      syncDivision();
      (modoEquipo === 'unirme' ? codeInput : teamInput).focus();
    });
  }
  syncDivision();

  function normalizarCodigo(valor) {
    return valor.toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function pintarCodigo(texto, tono) {
    codeStatus.textContent = texto;
    codeStatus.classList.toggle('team-status--ok', tono === 'ok');
    codeStatus.classList.toggle('team-status--error', tono === 'error');
  }

  async function buscarCodigo(code) {
    try {
      const { team } = await apiRequest(`api/events/${encodeURIComponent(event.id)}/teams/${encodeURIComponent(code)}`);
      return team;
    } catch {
      return null;
    }
  }

  // "Open · 3 de 5 · capitán Camila R."
  function detalleEquipo(team) {
    return [team.division_label, `${team.members} de ${team.size}`, team.captain && `capitán ${team.captain}`].filter(Boolean).join(' · ');
  }

  // Al completar los 6 caracteres se revisa el codigo: a que equipo entra y
  // si le cabe gente, antes de llenar todo lo demas.
  let codigoPedido = '';
  // El equipo al que lleva el codigo, si sirve: va en el resumen de la boleta.
  let equipoDelCodigo = null;
  codeInput.addEventListener('input', async () => {
    const code = normalizarCodigo(codeInput.value);
    equipoDelCodigo = null;
    if (code.length !== 6) {
      pintarCodigo(CODE_HINT, null);
      return;
    }
    codigoPedido = code;
    pintarCodigo('Buscando el equipo...', null);
    const team = await buscarCodigo(code);
    if (codigoPedido !== code) return;
    if (!team) pintarCodigo('No hay ningún equipo con ese código en este evento. Revísalo con tu capitán.', 'error');
    else if (!team.active) pintarCodigo(`${team.name} todavía no está activo: su capitán tiene que pagar la inscripción primero.`, 'error');
    else if (team.full) pintarCodigo(`${team.name} ya está completo (${team.size} de ${team.size}).`, 'error');
    else {
      pintarCodigo(`Vas a entrar a ${team.name} · ${detalleEquipo(team)}`, 'ok');
      if (opciones.some((o) => o.id === team.division_id)) divisionSelect.value = team.division_id;
      equipoDelCodigo = team;
    }
    pintarResumen();
  });

  // Enlace de invitacion del capitan: /eventos/12?equipo=K7P2QX.
  const codigoInvitacion = normalizarCodigo(params.get('equipo') || '');
  if (hayEquipos && codigoInvitacion.length === 6) {
    buscarCodigo(codigoInvitacion).then((team) => {
      if (!team || !team.active) return;
      document.getElementById('invite-team').textContent = team.name;
      document.getElementById('invite-sub').textContent = team.full ? 'El equipo ya está completo.' : detalleEquipo(team);
      document.getElementById('invite-banner').hidden = false;
      if (team.full) return;
      modoEquipo = 'unirme';
      codeInput.value = codigoInvitacion;
      codeInput.dispatchEvent(new Event('input'));
      syncDivision();
    });
  }

  const submitBtn = document.getElementById('enroll-submit');
  const conPago = event.price_cents > 0;
  // Con codigo no se paga: la plaza la pago el capitan (D67). Quien crea un
  // equipo paga todos sus puestos.
  const entraConCodigo = () => !teamField.hidden && modoEquipo === 'unirme';
  const conPoliza = () => !polizaField.hidden && form.elements.poliza.checked;
  function aPagar() {
    const o = opcionElegida();
    const puestos = o && o.cat.mode !== 'individual' ? (o.cat.mode === 'parejas' ? 2 : o.cat.team_size) : 1;
    return event.price_cents * puestos + (conPoliza() ? event.poliza_cents : 0);
  }
  function textoDelBoton() {
    if (entraConCodigo()) return 'Pedir entrada al equipo';
    return conPago ? `Pagar ${formatPrice(aPagar(), event.currency)}` : 'Confirmar inscripción';
  }

  // --- Resumen antes de pagar (D56) -------------------------------------------
  // La boleta se llena mientras la persona completa el formulario: el evento,
  // la categoria, el equipo y el total, justo encima del boton de pagar.
  const resumen = document.getElementById('enroll-resumen');
  function pintarResumen() {
    const o = opcionElegida();
    const uniendose = entraConCodigo();
    submitBtn.textContent = textoDelBoton();
    document.getElementById('enroll-pay-hint').hidden = !conPago || uniendose;
    const filas = [];
    if (opciones.length) {
      if (uniendose) filas.push(['Categoría', equipoDelCodigo?.division_label || 'La pone tu equipo', !equipoDelCodigo]);
      else filas.push(['Categoría', o ? [o.cat.name, o.sub && o.nombre].filter(Boolean).join(' · ') : 'Elige tu categoría', !o]);
    }
    if (!teamField.hidden) {
      const pareja = o?.cat.mode === 'parejas';
      const etiqueta = pareja ? 'Pareja' : 'Equipo';
      if (uniendose) {
        filas.push([etiqueta, equipoDelCodigo ? `${equipoDelCodigo.name} · te unes` : 'Con el código de tu capitán', !equipoDelCodigo]);
      } else {
        const nombre = teamInput.value.trim();
        filas.push([etiqueta, nombre ? `${nombre} · ${pareja ? 'la creas tú' : 'eres el capitán'}` : 'Escribe el nombre arriba', !nombre]);
      }
    }
    if (conPoliza()) filas.push(['Póliza deportista', formatMoney(event.poliza_cents, event.currency)]);
    resumen.replaceChildren(crearBoleta({
      titulo: event.title,
      fecha: event.starts_at,
      horaConfirmada: event.time_confirmed !== 0,
      lugar: event.location,
      filas,
      total: uniendose && conPago ? 'Lo paga tu capitán' : formatPrice(aPagar(), event.currency),
    }));
  }
  form.addEventListener('input', pintarResumen);
  form.addEventListener('change', pintarResumen);
  for (const b of teamField.querySelectorAll('[data-team-mode]')) b.addEventListener('click', pintarResumen);
  pintarResumen();

  // El aviso va arriba del panel y el boton de pagar quedo abajo, despues de la
  // boleta: sin llevar la vista hasta el, quien toca "Pagar" no ve por que no
  // pasa nada.
  function showError(message) {
    alertBox.textContent = message;
    alertBox.hidden = false;
    const quieto = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    alertBox.scrollIntoView({ block: 'center', behavior: quieto ? 'auto' : 'smooth' });
  }

  // Primer paso: confirmar que hay sesion y mostrar el cuestionario.
  registerBtn.addEventListener('click', async () => {
    alertBox.hidden = true;
    const { user } = await apiRequest('api/auth/me');
    if (!user) {
      window.location.href = `/entrar?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      return;
    }
    // Sin documento el servidor no inscribe. Se avisa antes de llenar el
    // formulario, con el camino directo al campo que falta.
    try {
      const { profile } = await apiRequest('api/account/profile');
      perfil = profile;
      syncDivision();
      // El contacto de su ultima inscripcion, para no escribirlo otra vez (D77).
      // Las indicaciones medicas no: cada evento las pide.
      if (profile.ultimo_contacto && !form.elements.emergency_name.value) {
        form.elements.emergency_name.value = profile.ultimo_contacto.emergency_name;
        form.elements.emergency_phone.value = profile.ultimo_contacto.emergency_phone || '';
      }
      if (!profile.document_number) {
        const ir = document.createElement('a');
        ir.href = '/mi-cuenta#mis-datos';
        ir.textContent = 'Complétalo en Mi cuenta';
        alertBox.replaceChildren('Para inscribirte necesitamos tu documento de identidad. ', ir, ' y vuelve aquí.');
        alertBox.hidden = false;
        return;
      }
    } catch {
      // Si no se pudo revisar, sigue: el servidor lo vuelve a comprobar.
    }
    registerBtn.hidden = true;
    form.hidden = false;
    // Con el formulario abierto el panel deja de seguir la pantalla: es mas
    // alto que ella y el final (el deslinde, pagar) quedaba fuera de alcance.
    panel.classList.add('is-inscribiendo');
    syncSticky();
    (opciones.length > 1 ? divisionSelect : form.elements.emergency_name).focus();
  });

  document.getElementById('enroll-cancel').addEventListener('click', () => {
    form.hidden = true;
    registerBtn.hidden = false;
    alertBox.hidden = true;
    panel.classList.remove('is-inscribiendo');
    syncSticky();
  });

  // Segundo paso: enviar las respuestas. El servidor valida todo de nuevo; esto
  // solo evita un viaje de ida y vuelta por un campo vacio.
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const f = form.elements;

    const uniendose = !teamField.hidden && modoEquipo === 'unirme';
    if (opciones.length && !uniendose && motivoDeEdad(opcionElegida())) {
      showError(motivoDeEdad(opcionElegida()));
      return;
    }
    if (opciones.length && !uniendose && !opcionElegida()) {
      showError('Elige la categoría en la que vas a competir.');
      return;
    }
    if (uniendose && normalizarCodigo(codeInput.value).length !== 6) {
      showError('Escribe el código de 6 caracteres que te pasó tu capitán.');
      return;
    }
    if (!teamField.hidden && !uniendose && !teamInput.value.trim()) {
      showError(opcionElegida().cat.mode === 'parejas' ? 'Escribe el nombre de tu pareja.' : 'Escribe el nombre de tu equipo.');
      return;
    }
    if (!f.emergency_name.value.trim() || !f.emergency_phone.value.trim()) {
      showError('Completa tu contacto de emergencia.');
      return;
    }
    if (!document.getElementById('rules-field').hidden && !f.rules.checked) {
      showError('Lee y acepta el reglamento del evento para inscribirte.');
      return;
    }
    if (!f.waiver.checked) {
      showError('Debes aceptar el deslinde de responsabilidad para inscribirte.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = uniendose ? 'Enviando…' : conPago ? 'Abriendo Mercado Pago…' : 'Inscribiendo…';
    try {
      const result = await apiRequest(`api/events/${encodeURIComponent(eventId)}/register`, {
        method: 'POST',
        body: {
          emergency_name: f.emergency_name.value.trim(),
          emergency_phone: f.emergency_phone.value.trim(),
          medical_notes: f.medical_notes.value.trim(),
          division_id: opciones.length && !uniendose ? divisionSelect.value : null,
          team_action: teamField.hidden ? null : modoEquipo,
          team_name: teamField.hidden || uniendose ? null : teamInput.value.trim(),
          team_code: uniendose ? normalizarCodigo(codeInput.value) : null,
          poliza: conPoliza(),
          waiver: f.waiver.checked,
          rules: f.rules.checked,
        },
      });
      // Quien pidio entrar espera a su capitan en Mi cuenta. Un evento gratis
      // va directo a su confirmacion, con su boleta.
      window.location.href = result.solicitud ? '/mi-cuenta'
        : result.free ? `/pago/listo?evento=${encodeURIComponent(event.id)}` : result.url;
    } catch (err) {
      showError(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = textoDelBoton();
    }
  });
})();
