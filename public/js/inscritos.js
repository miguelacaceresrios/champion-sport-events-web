const REG_STATUS = { paid: ['Pagado', 'badge-paid'], pending: ['Pendiente', 'badge-pending'], cancelled: ['Cancelado', 'badge-cancelled'] };
const FORMA_DE_PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', cortesia: 'Cortesía' };

// data-label: en celular cada fila pasa a ser una tarjeta y la etiqueta
// reemplaza a la cabecera de la tabla.
function textCell(row, label, text, className) {
  const cell = row.insertCell();
  cell.dataset.label = label;
  cell.textContent = text ?? '';
  if (className) cell.className = className;
  return cell;
}

// Dos lineas en una celda: el dato principal y uno secundario debajo. Los
// telefonos van enteros (nowrap): partidos en dos renglones no se podian leer.
function stackedCell(row, label, main, sub, { phone } = {}) {
  const cell = row.insertCell();
  if (label) cell.dataset.label = label;
  const wrap = document.createElement('div');
  const strong = document.createElement('span');
  strong.className = phone === 'main' ? 'cell-main cell-nowrap' : 'cell-main';
  strong.textContent = main || '—';
  wrap.append(strong);
  if (sub) {
    const small = document.createElement('span');
    small.className = phone === 'sub' ? 'cell-sub cell-nowrap' : 'cell-sub';
    small.textContent = sub;
    wrap.append(small);
  }
  cell.append(wrap);
  return cell;
}

(async function initInscritos() {
  const eventId = idDeLaRuta();
  const { user } = await sesionActual();
  if (!user) {
    window.location.href = `/entrar?next=${encodeURIComponent(window.location.pathname)}`;
    return;
  }

  const page = document.getElementById('page');
  const denied = document.getElementById('denied');

  let data;
  try {
    data = await apiRequest(`api/events/${encodeURIComponent(eventId)}/registrations`);
  } catch (err) {
    document.getElementById('denied-text').textContent = err.message;
    denied.hidden = false;
    return;
  }

  const { event, registrations, divisions = [] } = data;
  const paid = registrations.filter((r) => r.status === 'paid');
  const pending = registrations.filter((r) => r.status === 'pending');
  // Pagos que Mercado Pago tiene en proceso: guardan el cupo y no hay que
  // pedirles que paguen de nuevo (D52). Los demas pendientes no terminaron.
  const enProceso = pending.filter(pagoEnProceso);
  const sinTerminar = pending.filter((r) => !pagoEnProceso(r));

  document.title = `Inscritos: ${event.title} — Champion Sport Events`;
  document.getElementById('ev-meta').textContent =
    `${CATEGORY_LABELS[event.category] || 'Evento'} · ${formatEventDate(event)}`;
  document.getElementById('ev-title').textContent = event.title;
  document.getElementById('ev-subtitle').textContent = event.location;
  // El CSV trae solo a los pagados: sin ninguno seria un archivo vacio.
  const csvLink = document.getElementById('csv-link');
  csvLink.href = `api/events/${encodeURIComponent(event.id)}/registrations.csv`;
  csvLink.hidden = paid.length === 0;

  // Indicadores del evento.
  const kpis = document.getElementById('kpis');
  // Cupos, no personas: el capitan que paga ocupa todos los puestos del equipo
  // aunque sus compañeros todavia no hayan entrado (D67).
  const cupos = event.registered_count;
  const occupancy = event.capacity ? Math.round((cupos / event.capacity) * 100) : null;
  const gratis = !(event.price_cents > 0);
  // Anunciado sin abrir: el precio todavia no existe, no es "Gratis".
  const sinAbrir = !registrationOpen(event);
  // En la unidad en que se venden, como en la mesa de control (D78): un equipo son
  // cinco cupos.
  const porGrupo = event.team_size || 1;
  const unidad = unidadDeCupos(event);
  const tituloCupos = { equipos: 'Equipos pagados', parejas: 'Parejas pagadas' }[unidad] || 'Cupos pagados';
  const totalCupos = event.capacity ? Math.floor(event.capacity / porGrupo) : null;
  // Lo que entro de verdad, no cupos por el precio de hoy: el precio pudo cambiar y
  // aqui tambien van las polizas y las camisetas.
  const { recaudo } = data;
  const recaudado = recaudo.inscripciones + recaudo.polizas + recaudo.camisetas;
  const tiles = [
    [tituloCupos, String(Math.ceil(cupos / porGrupo)), `${totalCupos ? `de ${totalCupos} ${unidad || 'lugares'} · ` : ''}${cuentaTexto(paid.length, 'persona adentro', 'personas adentro')}`],
    ['Pendientes de pago', String(pending.length), enProceso.length
      ? `${sinTerminar.length} sin terminar · ${enProceso.length} en proceso` : 'Pagos sin terminar'],
    ['Ocupación', occupancy === null ? '—' : `${occupancy}%`, event.capacity
      ? `Quedan ${Math.floor(Math.max(event.capacity - cupos, 0) / porGrupo)} ${unidad || 'lugares'}` : 'El evento no tiene cupo máximo'],
    // Antes decia "Gratis" y debajo "Gratis por persona".
    sinAbrir && !recaudado
      ? ['Recaudado', '—', 'Inscripciones sin abrir: precio por confirmar']
      : gratis && !recaudado
        ? ['Recaudado', 'Gratis', 'Evento sin costo de inscripción']
        : ['Recaudado', formatMoney(recaudado, event.currency), detalleDeRecaudo(recaudo, event.currency)],
  ];
  for (const [label, value, sub] of tiles) kpis.append(createKpiTile(label, value, sub));

  // Una pastilla por dato: "M 5", "Principiante · Hombres 2".
  function chip(label, n) {
    const span = document.createElement('span');
    span.className = 'summary-chip';
    const count = document.createElement('strong');
    count.textContent = String(n);
    span.append(label, count);
    return span;
  }

  // Resumen de tallas: es lo que hay que encargar para el kit. La talla es un
  // dato opcional de cada cuenta: quien no la agrego cuenta aparte. Si el evento
  // vende la camiseta aparte (D66) o nadie la puso, no le sirve a nadie: la talla de
  // cada pedido va en Camisetas.
  const conTallas = !data.vende_camisetas && paid.some((r) => r.shirt_size);
  document.getElementById('th-talla').hidden = !conTallas;
  if (conTallas) {
    const sinTalla = paid.filter((r) => !r.shirt_size).length;
    document.getElementById('sizes-values').append(
      ...SHIRT_SIZES.map((s) => chip(s, paid.filter((r) => r.shirt_size === s).length)),
      ...(sinTalla ? [chip('Sin indicar', sinTalla)] : [])
    );
    document.getElementById('sizes-line').hidden = false;
  }

  // La categoria de cada inscripcion: la que eligio ("Open", "Carrera 10K ·
  // Libre femenina").
  const categoriaDe = (r) => r.division_label;
  const hasDivisions = registrations.some((r) => categoriaDe(r));
  const hasTeams = registrations.some((r) => r.team_name);

  // Resumen por categoria de competencia: es como se arman las llaves.
  if (hasDivisions && paid.length) {
    const cuenta = new Map();
    for (const r of paid) {
      const c = categoriaDe(r);
      if (c) cuenta.set(c, (cuenta.get(c) || 0) + 1);
    }
    const chips = [...cuenta].map(([label, n]) => chip(label, n));
    if (chips.length) {
      document.getElementById('divisions-values').append(...chips);
      document.getElementById('divisions-line').hidden = false;
    }
  }

  // La regla de composicion ("3 hombres y 2 mujeres") de la categoria a la
  // que pertenece una division, si tiene.
  function reglaDe(divisionId) {
    const cat = divisions.find((c) => c.id === divisionId || c.subcategories.some((x) => x.id === divisionId));
    return cat && (cat.men != null || cat.women != null) ? { men: cat.men, women: cat.women } : null;
  }

  // Equipos con sala: cuantos estan completos, a cuales les falta gente y
  // cuales no cuadran con la composicion de su categoria. Solo cuenta lo
  // pagado, que es lo que llega a la salida. Nada de esto bloquea: avisa.
  // Quien todavia no paga aparece en la ficha de su equipo, marcado.
  const equipos = new Map();
  for (const r of registrations.filter((x) => x.team_id && x.status !== 'cancelled')) {
    const e = equipos.get(r.team_id) || {
      name: r.team_name, size: r.team_size, code: r.team_code, division: r.division_label,
      n: 0, hombres: 0, mujeres: 0, otros: 0, regla: reglaDe(r.division_id), miembros: [], poliza: false,
    };
    e.miembros.push(r);
    if (r.status === 'paid') {
      e.n += 1;
      if (r.is_captain && r.poliza_cents > 0) e.poliza = true;
      if (r.gender === 'masculino') e.hombres += 1;
      else if (r.gender === 'femenino') e.mujeres += 1;
      else e.otros += 1;
    }
    equipos.set(r.team_id, e);
  }
  const conPagos = [...equipos.values()].filter((e) => e.n > 0);
  if (conPagos.length) {
    const completos = conPagos.filter((e) => e.n >= e.size).length;
    const noCuadran = conPagos.filter((e) => e.n >= e.size && compositionNote(e)).length;
    document.getElementById('teams-values').textContent =
      `${completos} de ${conPagos.length} completos${noCuadran ? ` · ${noCuadran} no ${noCuadran === 1 ? 'cuadra' : 'cuadran'} con la composición` : ''}`;
    document.getElementById('teams-line').hidden = false;
  }

  // Los equipos que pagaron la poliza (D71): a ellos hay que asegurarlos.
  const polizas = conPagos.filter((e) => e.poliza).length;
  if (polizas) {
    const recaudo = paid.reduce((suma, r) => suma + r.poliza_cents, 0);
    document.getElementById('polizas-values').textContent = `${cuentaTexto(polizas, 'equipo', 'equipos')} · ${formatMoney(recaudo, event.currency)}`;
    document.getElementById('polizas-line').hidden = false;
  }

  // Lo que entro fuera de Mercado Pago (D79): esa plata no sale en su cuenta, y hay que
  // poder cuadrarla.
  const aMano = paid.filter((r) => r.metodo_pago);
  if (aMano.length) {
    const recibido = aMano.reduce((suma, r) => suma + r.amount_cents + r.poliza_cents, 0);
    document.getElementById('manual-values').textContent = `${cuentaTexto(aMano.length, 'inscripción', 'inscripciones')} · ${formatMoney(recibido, event.currency)}`;
    document.getElementById('manual-line').hidden = false;
  }

  // --- Equipos: pared de carteles y la tabla del elegido ------------------
  // A la izquierda, los equipos como carteles chicos pegados en una pared:
  // numero por orden de creacion (01, 02...) en su tinta, nombre, barras de
  // puestos y si algo falta. Al elegir uno, a la derecha sale su cartel
  // grande (codigo y ultimos cambios) con la tabla de integrantes debajo. En
  // celular la pared es una tira que se desliza de lado. Quien pago en una
  // categoria por equipos pero quedo sin equipo va aparte, en "Sin equipo".
  const infoEquipo = new Map((data.teams || []).map((t) => [t.id, t]));
  const ordenEquipos = [...equipos.keys()].sort((a, b) => a - b);
  const numeroDe = new Map(ordenEquipos.map((id, i) => [id, infoEquipo.get(id)?.numero || String(i + 1).padStart(2, '0')]));
  const esPorEquipos = (divisionId) => {
    const cat = divisions.find((c) => c.id === divisionId || c.subcategories.some((x) => x.id === divisionId));
    return Boolean(cat && cat.mode !== 'individual');
  };
  const sinEquipo = registrations.filter((r) => !r.team_id && r.status !== 'cancelled' && esPorEquipos(r.division_id));

  // "hace 3 h", o la fecha si ya pasaron dos dias.
  function hace(sql) {
    const min = Math.round((Date.now() - new Date(sqlToIso(sql))) / 60_000);
    if (min < 2) return 'hace un momento';
    if (min < 60) return `hace ${min} min`;
    const horas = Math.round(min / 60);
    return horas < 48 ? `hace ${horas} h` : formatShortDate(sqlToIso(sql));
  }
  const CAMBIOS = {
    nombre: (c) => `Nombre: ${c.detail}`,
    nuevo: (c) => `${c.name || 'Alguien'} armó el equipo`,
    entrada: (c) => `${c.name || 'Alguien'} entró`,
    salida: (c) => `${c.name || 'Alguien'} se salió`,
    capitan: (c) => `${c.name || 'Alguien'} quedó de capitán`,
  };

  // Lo que dice el cartel sobre un equipo.
  function estadoDe(e) {
    if (e.n < e.size) {
      const faltan = e.size - e.n;
      return { texto: `${faltan === 1 ? 'Falta' : 'Faltan'} ${cuentaTexto(faltan, 'integrante', 'integrantes')} por entrar`, aviso: true };
    }
    const nota = compositionNote(e);
    return nota ? { texto: nota.replace(/\.$/, ''), aviso: true } : { texto: 'Completo', aviso: false };
  }

  const grupos = ordenEquipos.map((id) => {
    const e = equipos.get(id);
    const estado = estadoDe(e);
    if (e.poliza) estado.texto += ' · Con póliza';
    return { key: String(id), numero: numeroDe.get(id), ...e, info: infoEquipo.get(id) || null, estado };
  });
  if (sinEquipo.length) {
    grupos.push({
      key: 'sin', numero: '—', name: 'Sin equipo', miembros: sinEquipo, n: sinEquipo.filter((r) => r.status === 'paid').length,
      estado: { texto: cuentaTexto(sinEquipo.length, 'persona', 'personas'), aviso: true },
    });
  }
  const tintaDe = (g) => (g.key === 'sin' ? 'tinta-0' : tintaDeEquipo(g.numero));
  const nodo = (tag, className, texto) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };

  // --- Antes del evento ----------------------------------------------------
  // Cada dato ya estaba en la lista, pero repartido fila por fila: a quien
  // escribirle para que termine de pagar, que equipos estan incompletos,
  // quien es menor de edad y las indicaciones medicas para el equipo de salud.
  // Aqui va junto, solo lo que tiene algo, y nada cuando el evento ya empezo.
  const VISIBLES = 5;
  const inicio = Date.parse(event.starts_at);

  // WhatsApp solo para celulares de Colombia (10 digitos que empiezan por 3,
  // con o sin el 57): con otro formato no se puede adivinar el pais.
  function enlaceWhatsApp(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    if (d.length === 10 && d.startsWith('3')) return `https://wa.me/57${d}`;
    if (d.length === 12 && d.startsWith('573')) return `https://wa.me/${d}`;
    return null;
  }

  function contacto(phone, antes) {
    const caja = nodo('span', 'antes-contacto');
    if (antes) caja.append(nodo('span', 'antes-quien', antes));
    if (!phone) {
      caja.append(nodo('span', 'antes-quien', 'Sin teléfono'));
      return caja;
    }
    const tel = nodo('a', 'team-phone', phone);
    tel.href = `tel:${phone.replace(/[^\d+]/g, '')}`;
    caja.append(tel);
    const wa = enlaceWhatsApp(phone);
    if (wa) {
      const a = nodo('a', 'antes-wa', 'WhatsApp');
      a.href = wa;
      a.target = '_blank';
      a.rel = 'noopener';
      caja.append(a);
    }
    return caja;
  }

  function filaAntes(nombre, detalle, extra) {
    const li = nodo('li', 'antes-fila');
    const textos = nodo('div', 'antes-textos');
    textos.append(nodo('span', 'antes-nombre', nombre));
    if (detalle) textos.append(nodo('span', 'antes-detalle', detalle));
    li.append(textos);
    if (extra) li.append(extra);
    return li;
  }

  // Una celda de la hoja: titulo con su cuenta, para que sirve y la lista. Con
  // muchas filas se ven cinco y un boton abre el resto.
  function celdaAntes(titulo, nota, filas) {
    const celda = nodo('section', 'antes-celda');
    const cabeza = nodo('div', 'antes-celda-cabeza');
    cabeza.append(nodo('h3', '', titulo), nodo('span', 'antes-n', String(filas.length)));
    const lista = nodo('ul', 'antes-lista');
    filas.forEach((fila, i) => {
      fila.hidden = i >= VISIBLES;
      lista.append(fila);
    });
    celda.append(cabeza, nodo('p', 'antes-nota', nota), lista);
    if (filas.length > VISIBLES) {
      const mas = nodo('button', 'link-btn antes-mas', `Ver los ${filas.length}`);
      mas.type = 'button';
      mas.addEventListener('click', () => {
        for (const fila of filas) fila.hidden = false;
        mas.remove();
      });
      celda.append(mas);
    }
    return celda;
  }

  // Edad el dia del evento, no hoy: es la que cuenta para el reglamento. El
  // dia en hora de Colombia: a las 7 p. m. del 12 ya es 13 en UTC.
  function edadAlEvento(birthDate) {
    if (!birthDate) return null;
    const [a, m, d] = birthDate.split('-').map(Number);
    const dia = new Date(inicio - 5 * 3_600_000);
    let edad = dia.getUTCFullYear() - a;
    if (dia.getUTCMonth() + 1 < m || (dia.getUTCMonth() + 1 === m && dia.getUTCDate() < d)) edad -= 1;
    return edad;
  }

  // "Ninguna", "no", "N/A"... no son indicaciones: no se listan.
  const SIN_NOTA = /^(no|ninguna?|ninguno|nada|n\/?a|no aplica|no tengo|sin (indicaciones|novedad(es)?|restricciones|alergias)|ok)$/;
  const tieneNota = (texto) => {
    const limpio = sinTildes(String(texto || '').trim().toLowerCase()).replace(/[.\-–—\s]+$/g, '').replace(/^[.\-–—\s]+/, '');
    return limpio.length > 0 && !SIN_NOTA.test(limpio);
  };

  function hojaAntes() {
    const celdas = [];
    const porNombre = (a, b) => a.name.localeCompare(b.name, 'es');

    if (enProceso.length) {
      const filas = [...enProceso].sort(porNombre).map((r) => filaAntes(r.name, [r.team_name, 'Pago en proceso'].filter(Boolean).join(' · '), contacto(r.phone)));
      celdas.push(celdaAntes('Pagos en proceso',
        'Mercado Pago los está procesando (PSE, transferencia o tarjeta en revisión). Su cupo está guardado: no les pidas que paguen de nuevo.', filas));
    }

    if (sinTerminar.length) {
      const filas = [...sinTerminar].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r) => {
        const cuando = hace(r.created_at);
        const empezo = cuando.startsWith('hace') ? `Empezó ${cuando}` : `Empezó el ${cuando}`;
        return filaAntes(r.name, [r.team_name, empezo].filter(Boolean).join(' · '), contacto(r.phone));
      });
      celdas.push(celdaAntes('Pagos sin terminar', 'Empezaron a inscribirse y no pagaron. Escríbeles para que terminen.', filas));
    }

    const incompletos = grupos.filter((g) => g.key !== 'sin' && g.estado.aviso);
    if (incompletos.length || sinEquipo.length) {
      const filas = incompletos.map((g) => {
        const capitan = g.miembros.find((m) => m.is_captain);
        // Lo que le falta, separado: gente que todavia no entra y gente que
        // entro sin pagar. Si no falta nada, el aviso es la composicion.
        const faltan = Math.max(g.size - g.miembros.length, 0);
        const conPagoEnProceso = g.miembros.filter(pagoEnProceso).length;
        const sinPagar = g.miembros.filter((m) => m.status !== 'paid' && !pagoEnProceso(m)).length;
        const partes = [
          faltan ? `Le ${faltan === 1 ? 'falta' : 'faltan'} ${cuentaTexto(faltan, 'integrante', 'integrantes')}` : '',
          sinPagar ? `${cuentaTexto(sinPagar, 'integrante', 'integrantes')} sin pagar` : '',
          conPagoEnProceso ? `${cuentaTexto(conPagoEnProceso, 'integrante', 'integrantes')} con el pago en proceso` : '',
        ].filter(Boolean);
        const detalle = partes.length ? partes.join(' · ') : g.estado.texto;
        return filaAntes(`${g.numero} · ${g.name}`, detalle, contacto(capitan?.phone, capitan ? `Capitán: ${capitan.name}` : ''));
      });
      for (const r of [...sinEquipo].sort(porNombre)) {
        const estado = r.status === 'paid' ? 'Pagó y no tiene equipo' : pagoEnProceso(r) ? 'Sin equipo y con el pago en proceso' : 'Sin equipo y sin pagar';
        filas.push(filaAntes(r.name, estado, contacto(r.phone)));
      }
      // Despues de inscribirse nadie cambia de equipo (D50): los que faltan
      // entran con el codigo, y a quien quedo sin equipo lo ubica la organizacion.
      celdas.push(celdaAntes('Equipos por revisar',
        'Los que faltan se inscriben con el código del equipo. Si hay un error, usa Cambiar en la lista de personas.', filas));
    }

    const activas = registrations.filter((r) => r.status !== 'cancelled');
    const menores = activas
      .map((r) => ({ r, edad: edadAlEvento(r.birth_date) }))
      .filter(({ edad }) => edad !== null && edad < 18)
      .sort((a, b) => porNombre(a.r, b.r));
    if (menores.length) {
      const filas = menores.map(({ r, edad }) =>
        filaAntes(r.name, `${edad} años el día del evento${r.status === 'paid' ? '' : ' · sin pagar'}`, contacto(r.phone)));
      celdas.push(celdaAntes('Menores de edad', 'Revisa que el reglamento del evento lo permita.', filas));
    }

    const conNotas = paid.filter((r) => tieneNota(r.medical_notes)).sort(porNombre);
    if (conNotas.length) {
      const filas = conNotas.map((r) => filaAntes(r.name, r.medical_notes.trim(),
        contacto(r.emergency_phone, r.emergency_name ? `Emergencia: ${r.emergency_name}` : 'Emergencia')));
      celdas.push(celdaAntes('Indicaciones médicas', 'Para el equipo de salud del evento. Solo inscritos pagados.', filas));
    }

    return celdas;
  }

  if (event.status !== 'cancelled' && Date.now() < inicio) {
    const celdas = hojaAntes();
    if (celdas.length) {
      const dias = daysUntil(event.starts_at);
      document.getElementById('antes-plazo').textContent =
        dias === 0 ? 'El evento es hoy.' : dias === 1 ? 'El evento es mañana.' : `Faltan ${dias} días.`;
      document.getElementById('antes-hoja').append(...celdas);
      document.getElementById('antes').hidden = false;
    }
  }

  // Una fila por integrante, como la lista de Personas pero solo lo del
  // equipo: el capitan primero.
  function tablaDe(g) {
    const tabla = nodo('table', 'table table--card table--stack table--dense team-table');
    const cabeza = tabla.createTHead().insertRow();
    const titulos = ['Integrante', 'Documento', 'Teléfono', 'Edad', 'Género', ...(conTallas ? ['Talla'] : []), 'Pago', 'Kit'];
    for (const titulo of titulos) cabeza.append(nodo('th', '', titulo));
    const cuerpo = tabla.createTBody();
    const orden = [...g.miembros].sort((a, b) => (b.is_captain || 0) - (a.is_captain || 0)
      || (b.status === 'paid') - (a.status === 'paid') || a.name.localeCompare(b.name, 'es'));
    for (const m of orden) {
      const fila = cuerpo.insertRow();
      stackedCell(fila, null, m.name, [m.is_captain ? 'Capitán' : '', m.city].filter(Boolean).join(' · ')).className = 'cell-title';
      textCell(fila, 'Documento', formatDocument(m.document_type, m.document_number) || '—');
      const tel = fila.insertCell();
      tel.dataset.label = 'Teléfono';
      if (m.phone) {
        const a = nodo('a', 'team-phone', m.phone);
        a.href = `tel:${m.phone.replace(/[^\d+]/g, '')}`;
        tel.append(a);
      } else {
        tel.textContent = '—';
      }
      textCell(fila, 'Edad', m.age ?? '—');
      textCell(fila, 'Género', { masculino: 'H', femenino: 'M' }[m.gender] || '—');
      if (conTallas) textCell(fila, 'Talla', m.shirt_size || '—');
      textCell(fila, 'Pago', m.status === 'paid' ? 'Pagado' : 'Sin pagar', m.status === 'paid' ? 'team-paid' : 'team-unpaid');
      textCell(fila, 'Kit', m.kit_delivered_at ? 'Entregado' : '—');
    }
    return tabla;
  }

  // El cartel grande del equipo elegido.
  function cartelDe(g) {
    const cartel = nodo('div', `cartel team-cartel ${tintaDe(g)}`);
    const cabeza = nodo('header', 'cartel-cabeza');
    const numero = nodo('p', 'cartel-num');
    numero.setAttribute('aria-hidden', 'true');
    numero.append(nodo('span', 'cartel-num-valor', g.numero));
    const textos = nodo('div');
    const titulo = nodo('h3', 'cartel-nombre team-detail-name');
    // El numero grande es solo visual: para el lector de pantalla va aqui.
    if (g.key === 'sin') {
      titulo.textContent = 'Sin equipo';
    } else {
      titulo.append(nodo('span', 'visually-hidden', `Equipo ${g.numero}: `), g.name);
    }
    const meta = nodo('p', 'cartel-meta team-detail-meta');
    if (g.key === 'sin') {
      meta.textContent = 'Pagaron en una categoría por equipos y no están en ninguno. Escríbeles y pásalos a uno con Cambiar, en la lista de personas.';
    } else {
      const [general, ...resto] = (g.division || '').split(' · ');
      meta.textContent = [
        resto.length ? resto.join(' · ') : general,
        g.regla ? `${g.hombres} H · ${g.mujeres} M${g.otros ? ` · ${g.otros} s/d` : ''}` : '',
      ].filter(Boolean).join(' · ');
    }
    textos.append(titulo, meta);
    cabeza.append(numero, textos);
    if (g.key !== 'sin') {
      const cupo = nodo('p', 'cartel-cupo');
      const cuenta = nodo('span', 'team-detail-count', `${g.n} de ${g.size} pagaron`);
      cuenta.title = `${g.n} de ${g.size} pagados`;
      cupo.append(barrasDeCupo(g.n, g.size), cuenta);
      cabeza.append(cupo);
    }
    cartel.append(cabeza);

    // Abajo, como el talon de una boleta: el estado, el codigo y lo ultimo
    // que le paso al equipo, para saber si alguien se esta moviendo.
    const pie = nodo('div', 'cartel-pie');
    if (g.key !== 'sin') {
      pie.append(nodo('p', g.estado.aviso ? 'team-detail-state is-warn' : 'team-detail-state', g.estado.texto));
      if (g.code) {
        const codigo = nodo('p', 'cartel-codigo');
        codigo.append(nodo('span', 'cartel-etiqueta', 'Código'), nodo('strong', '', g.code));
        pie.append(codigo);
      }
    }
    const cambios = g.info?.changes || [];
    if (cambios.length) {
      const lista = nodo('ul', 'team-log');
      lista.setAttribute('aria-label', 'Últimos cambios del equipo');
      for (const c of cambios) {
        const li = nodo('li');
        li.append((CAMBIOS[c.kind] || (() => c.kind))(c), nodo('span', 'team-log-when', hace(c.at)));
        lista.append(li);
      }
      pie.append(lista);
    }
    if (pie.childElementCount) cartel.append(pie);
    return cartel;
  }

  // La alineacion (D82): un puesto por integrante pagado, con su genero y la edad que
  // tendra el dia del evento, y los libres con lo que les falta segun la regla de la
  // categoria ("3 hombres y 2 mujeres"). Arriba, si el equipo cumple.
  const GENERO_LARGO = { masculino: 'Hombre', femenino: 'Mujer' };
  function alineacionDe(g) {
    if (g.key === 'sin' || !g.size) return null;
    const caja = nodo('section', 'alineacion');
    caja.setAttribute('aria-label', `Alineación de ${g.name}`);
    const nota = g.regla ? compositionNote(g) : '';
    const reglaTexto = g.regla ? [
      g.regla.men != null ? cuentaTexto(g.regla.men, 'hombre', 'hombres') : '',
      g.regla.women != null ? cuentaTexto(g.regla.women, 'mujer', 'mujeres') : '',
    ].filter(Boolean).join(' y ') : '';
    let veredicto;
    if (g.n >= g.size) veredicto = nota ? `No cumple: ${nota.replace(/\.$/, '').toLowerCase()}` : `Completo${reglaTexto ? `: cumple ${reglaTexto}` : ''}`;
    else veredicto = nota ? nota.replace(/\.$/, '') : `${g.size - g.n === 1 ? 'Falta 1 integrante' : `Faltan ${g.size - g.n} integrantes`}`;
    caja.append(nodo('p', `alineacion-veredicto${g.n >= g.size && !nota ? '' : ' is-warn'}`, veredicto));

    const lista = nodo('ol', 'alineacion-puestos');
    const pagados = g.miembros.filter((m) => m.status === 'paid')
      .sort((a, b) => (b.is_captain || 0) - (a.is_captain || 0) || a.name.localeCompare(b.name, 'es'));
    for (const m of pagados) {
      const li = nodo('li', 'alineacion-puesto');
      const edad = ageAt(m.birth_date, event.starts_at);
      const minima = findSubdivision(divisions, m.division_id)?.age_min;
      li.append(
        nodo('strong', '', m.name),
        nodo('span', '', [GENERO_LARGO[m.gender] || 'Sin especificar', edad != null ? `${edad} años` : '', m.is_captain ? 'Capitán' : ''].filter(Boolean).join(' · ')),
      );
      if (minima != null && edad != null && edad < minima) li.append(nodo('span', 'alineacion-aviso', `Menor de ${minima}`));
      lista.append(li);
    }
    // Los puestos libres dicen que falta: primero los hombres y las mujeres de la regla.
    let faltanH = g.regla?.men != null ? Math.max(g.regla.men - g.hombres, 0) : 0;
    let faltanM = g.regla?.women != null ? Math.max(g.regla.women - g.mujeres, 0) : 0;
    for (let i = pagados.length; i < g.size; i += 1) {
      const li = nodo('li', 'alineacion-puesto is-libre');
      let texto = 'Puesto libre';
      if (faltanH) { texto = 'Falta un hombre'; faltanH -= 1; } else if (faltanM) { texto = 'Falta una mujer'; faltanM -= 1; }
      li.append(nodo('strong', '', texto));
      lista.append(li);
    }
    caja.append(lista);
    return caja;
  }

  const detalle = document.getElementById('team-detail');
  const menu = document.getElementById('team-menu');
  let elegido = grupos[0]?.key;

  function mostrar(key) {
    elegido = key;
    const g = grupos.find((x) => x.key === key);
    for (const b of menu.querySelectorAll('button')) {
      if (b.dataset.key === key) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
    detalle.replaceChildren();
    if (!g) return;
    const envoltura = nodo('div', 'table-wrap');
    envoltura.append(tablaDe(g));
    const alineacion = alineacionDe(g);
    detalle.append(cartelDe(g), ...(alineacion ? [alineacion] : []), envoltura);
  }

  // La pared: un cartel chico por equipo.
  for (const g of grupos) {
    const item = nodo('li');
    const boton = nodo('button', `team-menu-item ${tintaDe(g)}${g.estado.aviso ? ' is-warn' : ''}`);
    boton.type = 'button';
    boton.dataset.key = g.key;
    const nombre = nodo('span', 'team-menu-name', g.name);
    const cupo = nodo('span', 'team-menu-cupo');
    if (g.key !== 'sin') cupo.append(barrasDeCupo(g.n, g.size), nodo('span', 'team-menu-count', `${g.n}/${g.size}`));
    boton.append(nodo('span', 'team-menu-num', g.numero), nombre, nodo('span', 'team-menu-state', g.estado.texto), cupo);
    boton.addEventListener('click', () => {
      mostrar(g.key);
      // En celular la tabla queda debajo de la tira: se baja hasta ella.
      if (window.matchMedia('(max-width: 860px)').matches) detalle.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    item.append(boton);
    menu.append(item);

    g.buscar = sinTildes([g.name, g.numero, g.info?.code, ...g.miembros.flatMap((m) => [m.name, m.document_number, m.email, m.phone])]
      .filter(Boolean).join(' '));
  }

  // El buscador tambien filtra la pared; si el equipo abierto queda fuera, se
  // abre el primero que coincide.
  function filtrarEquipos(texto) {
    const visibles = grupos.filter((g) => !texto || g.buscar.includes(texto)).map((g) => g.key);
    for (const b of menu.querySelectorAll('button')) b.parentElement.hidden = !visibles.includes(b.dataset.key);
    document.getElementById('team-no-match').hidden = visibles.length > 0 || grupos.length === 0;
    document.querySelector('.team-browser').hidden = visibles.length === 0;
    if (visibles.length && !visibles.includes(elegido)) mostrar(visibles[0]);
  }

  // Pestanas Personas / Equipos: solo la activa entra en el orden de
  // tabulacion y las flechas pasan de una a otra.
  const pestanas = [...document.querySelectorAll('#reg-tabs [role="tab"]')];
  function elegirPestana(tab) {
    for (const t of pestanas) {
      const activa = t === tab;
      t.setAttribute('aria-selected', String(activa));
      t.tabIndex = activa ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !activa;
    }
  }
  if (grupos.length) {
    mostrar(elegido);
    document.getElementById('count-personas').textContent = String(registrations.length);
    document.getElementById('count-equipos').textContent = String(equipos.size);
    for (const [i, t] of pestanas.entries()) {
      const panel = document.getElementById(t.getAttribute('aria-controls'));
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', t.id);
      t.addEventListener('click', () => elegirPestana(t));
      t.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        const otra = pestanas[(i + 1) % pestanas.length];
        otra.focus();
        elegirPestana(otra);
      });
    }
    document.getElementById('reg-tabs').hidden = false;
    // El boton "Ver equipos" de la mesa de control llega aqui.
    if (window.location.hash === '#equipos') document.getElementById('tab-equipos').click();
  }

  // Con equipos la lista va agrupada: cada equipo junto, el capitan primero.
  if (hasTeams) {
    registrations.sort((a, b) =>
      (b.status === 'paid') - (a.status === 'paid')
      || (a.team_name || '').localeCompare(b.team_name || '', 'es')
      || (b.is_captain || 0) - (a.is_captain || 0)
      || a.name.localeCompare(b.name, 'es'));
  }

  // Los equipos que todavia reciben gente: su capitan ya pago y tienen puestos.
  const equiposAbiertos = grupos
    .filter((g) => g.key !== 'sin' && g.n < g.size && g.miembros.some((m) => m.is_captain && m.status === 'paid'))
    .map((g) => ({ code: g.code, nombre: g.name, numero: g.numero, n: g.n, size: g.size }));
  const manual = iniciarInscripcionManual({ event, divisions, equiposAbiertos });

  // Tabla.
  const body = document.getElementById('reg-body');
  if (hasDivisions) document.getElementById('th-division').hidden = false;
  if (hasTeams) document.getElementById('th-team').hidden = false;
  document.getElementById('reg-table').hidden = registrations.length === 0;
  document.getElementById('reg-empty').hidden = registrations.length > 0;
  for (const r of registrations) {
    const row = body.insertRow();
    // Nombre y, debajo, documento y ciudad: con el documento se cruza la
    // lista en la entrega de kits y con el seguro.
    stackedCell(row, null, r.name, [formatDocument(r.document_type, r.document_number), r.city].filter(Boolean).join(' · ')).className = 'cell-title';
    stackedCell(row, 'Contacto', r.phone, r.email, { phone: 'main' });
    textCell(row, 'Edad', r.age ?? '—');
    if (conTallas) textCell(row, 'Talla', r.shirt_size || '—');
    // En dos renglones: "Open · Equipos mixtos" se partia justo despues del
    // punto. Arriba lo especifico (la subcategoria) y abajo lo general (la
    // categoria).
    if (hasDivisions) {
      const [general, ...resto] = (r.division_label || '').split(' · ');
      const celdaCategoria = stackedCell(row, 'Categoría', resto.length ? resto.join(' · ') : general, resto.length ? general : '');
      // Si la subcategoria pide otra rama u otra edad, se avisa: la
      // organizacion decide si la cambia.
      const sub = findSubdivision(divisions, r.division_id);
      // La edad que cuenta es la que tendra el dia del evento.
      const motivos = sub ? divisionMismatch(sub, { gender: r.gender, age: ageAt(r.birth_date, event.starts_at) }) : [];
      if (motivos.length) {
        const aviso = document.createElement('span');
        aviso.className = 'cell-warn';
        aviso.textContent = `No corresponde: ${motivos.join(' y ')}`;
        celdaCategoria.firstChild.append(aviso);
      }
    }
    if (hasTeams) stackedCell(row, 'Equipo', r.team_name, [numeroDe.has(r.team_id) ? `Equipo ${numeroDe.get(r.team_id)}` : '', r.is_captain ? 'Capitán' : ''].filter(Boolean).join(' · '));
    stackedCell(row, 'Emergencia', r.emergency_name, r.emergency_phone, { phone: 'sub' });
    textCell(row, 'Indicaciones médicas', tieneNota(r.medical_notes) ? r.medical_notes : '—', tieneNota(r.medical_notes) ? 'cell-medical' : '');
    const [label, variant] = pagoEnProceso(r) ? ['En proceso', 'badge-pending'] : REG_STATUS[r.status] || [r.status, 'badge-neutral'];
    const statusCell = row.insertCell();
    statusCell.dataset.label = 'Estado';
    const b = document.createElement('span');
    b.className = `badge ${variant}`;
    b.textContent = label;
    statusCell.append(b);
    if (r.metodo_pago) statusCell.append(nodo('span', 'cell-sub', FORMA_DE_PAGO[r.metodo_pago]));
    // Con el evento cancelado solo queda devolver lo pagado por Mercado Pago (D81).
    const devolverTras = event.status === 'cancelled' && r.pago_mp && !r.registrado_por && r.amount_cents + r.poliza_cents > 0;
    if (r.status === 'paid' && (event.status !== 'cancelled' || devolverTras)) {
      const cambiar = nodo('button', 'link-btn reg-cambiar', event.status === 'cancelled' ? 'Devolver' : 'Cambiar');
      cambiar.type = 'button';
      cambiar.setAttribute('aria-label', `Cambiar la inscripción de ${r.name}`);
      cambiar.addEventListener('click', () => manual.abrirCambio(r));
      statusCell.append(cambiar);
    }

    const kitCell = row.insertCell();
    kitCell.dataset.label = 'Kit';
    if (r.status === 'paid') pintarKit(kitCell, r);
    else kitCell.textContent = '—';

    // Lo que se puede escribir en el buscador, sin tildes ni mayusculas.
    row.dataset.buscar = sinTildes([r.name, r.document_number, r.team_name, r.email, r.phone].filter(Boolean).join(' '));
  }

  // --- Entrega de kits ---------------------------------------------------
  // En la mesa de entrega: se busca a la persona y se marca. Si fue un error,
  // "Deshacer" lo desmarca.
  function horaEntrega(sql) {
    const d = new Date(sqlToIso(sql));
    const hora = d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA });
    return diaColombia(d) === diaColombia(new Date()) ? hora : `${formatShortDate(d.toISOString())}, ${hora}`;
  }

  function contarKits() {
    const entregados = paid.filter((r) => r.kit_delivered_at).length;
    document.getElementById('reg-kits').textContent = paid.length
      ? `Kits entregados: ${entregados} de ${paid.length}`
      : 'Aún no hay inscripciones pagadas para entregar kit.';
  }

  function pintarKit(cell, r) {
    cell.textContent = '';
    const boton = document.createElement('button');
    boton.type = 'button';
    if (r.kit_delivered_at) {
      const hecho = document.createElement('span');
      hecho.className = 'kit-done';
      hecho.textContent = `Entregado · ${horaEntrega(r.kit_delivered_at)}`;
      boton.className = 'link-btn kit-undo';
      boton.textContent = 'Deshacer';
      boton.setAttribute('aria-label', `Marcar el kit de ${r.name} como no entregado`);
      cell.append(hecho, boton);
    } else {
      boton.className = 'btn btn-secondary btn-sm kit-btn';
      boton.textContent = 'Entregar';
      boton.setAttribute('aria-label', `Marcar el kit de ${r.name} como entregado`);
      cell.append(boton);
    }
    boton.addEventListener('click', async () => {
      boton.disabled = true;
      try {
        const res = await apiRequest(`api/events/${encodeURIComponent(event.id)}/registrations/${encodeURIComponent(r.id)}/kit`, {
          method: 'POST',
          body: { delivered: !r.kit_delivered_at },
        });
        r.kit_delivered_at = res.kit_delivered_at;
        pintarKit(cell, r);
        contarKits();
        // Lista para la siguiente persona de la fila.
        const buscador = document.getElementById('reg-search');
        if (r.kit_delivered_at && buscador.value) {
          buscador.value = '';
          filtrar();
          buscador.focus();
        }
      } catch (err) {
        const box = document.getElementById('page-alert');
        box.textContent = err.message;
        box.hidden = false;
        boton.disabled = false;
      }
    });
  }

  function sinTildes(texto) {
    return String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function filtrar() {
    const texto = sinTildes(document.getElementById('reg-search').value.trim());
    let visibles = 0;
    for (const fila of body.rows) {
      const coincide = !texto || fila.dataset.buscar.includes(texto);
      fila.hidden = !coincide;
      if (coincide) visibles += 1;
    }
    document.getElementById('reg-no-match').hidden = visibles > 0 || registrations.length === 0;
    filtrarEquipos(texto);
  }

  if (registrations.length) {
    contarKits();
    document.getElementById('reg-search').addEventListener('input', filtrar);
    document.getElementById('reg-toolbar').hidden = false;
  }

  // Cancelar / reactivar.
  const statusBtn = document.getElementById('status-btn');
  let status = event.status;
  const paintStatus = () => {
    statusBtn.textContent = status === 'cancelled' ? 'Reactivar evento' : 'Cancelar evento';
    document.getElementById('status-text').textContent = status === 'cancelled'
      ? 'Este evento está cancelado: no se muestra en el sitio ni admite inscripciones.'
      : '¿El evento no se va a hacer? Cancelarlo lo quita del sitio y cierra las inscripciones.';
    // Cancelar se pinta en rojo: con el mismo azul que "Descargar CSV" no se
    // notaba que es la accion que deja a todos sin evento.
    statusBtn.classList.toggle('btn-danger', status !== 'cancelled');
    document.getElementById('ev-subtitle').textContent =
      status === 'cancelled' ? `${event.location} · Evento cancelado` : event.location;
  };
  paintStatus();

  statusBtn.addEventListener('click', async () => {
    const cancelling = status !== 'cancelled';
    const question = cancelling
      ? '¿Cancelar este evento? Deja de mostrarse en el sitio, no admite nuevas inscripciones y les llega un correo a los inscritos. Lo que ya se pagó por Mercado Pago lo devuelves aquí, con «Devolver» en cada inscripción.'
      : '¿Reactivar este evento? Vuelve a mostrarse y a aceptar inscripciones.';
    if (!window.confirm(question)) return;

    statusBtn.disabled = true;
    try {
      const res = await apiRequest(`api/events/${encodeURIComponent(event.id)}/status`, {
        method: 'POST',
        body: { status: cancelling ? 'cancelled' : 'published' },
      });
      status = res.event.status;
      paintStatus();
    } catch (err) {
      const box = document.getElementById('page-alert');
      box.textContent = err.message;
      box.hidden = false;
    } finally {
      statusBtn.disabled = false;
    }
  });

  page.hidden = false;
})();
