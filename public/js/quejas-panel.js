// Panel > Quejas (D79): las solicitudes que llegaron por /quejas, primero las que falta
// responder. La respuesta le llega a la persona por correo y queda en su radicado. Lo
// llama js/dashboard.js, que le pasa lo que ya tiene a mano.
function iniciarQuejas({ contar, alCambiar }) {
  const lista = document.getElementById('quejas-lista');
  const vacio = document.getElementById('quejas-vacio');
  const alerta = document.getElementById('quejas-alert');
  const TIPOS = { peticion: 'Petición', queja: 'Queja', reclamo: 'Reclamo', retracto: 'Retracto o devolución' };
  const PLAZO_HABILES = 15;
  const PLAZO_DEVOLUCION = 15;

  let quejas = [];

  function crear(tag, clase, texto) {
    const nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  // Una devolucion son 15 dias calendario (Ley 1480, art. 47). Lo demas, 15 sin contar
  // sabados ni domingos. Los festivos no se descuentan: la fecha queda un poco antes de
  // la de verdad, y es mejor responder antes.
  function limiteDe(q) {
    const fecha = new Date(sqlToIso(q.created_at));
    if (q.tipo === 'retracto') {
      fecha.setUTCDate(fecha.getUTCDate() + PLAZO_DEVOLUCION);
      return fecha.toISOString();
    }
    let faltan = PLAZO_HABILES;
    while (faltan > 0) {
      fecha.setUTCDate(fecha.getUTCDate() + 1);
      if (![0, 6].includes(fecha.getUTCDay())) faltan -= 1;
    }
    return fecha.toISOString();
  }

  function formulario(q) {
    const form = crear('form', 'queja-responder');
    form.noValidate = true;
    const id = `queja-respuesta-${q.id}`;
    const etiqueta = crear('label', '', 'Tu respuesta');
    etiqueta.htmlFor = id;
    const texto = crear('textarea');
    texto.id = id;
    texto.rows = 3;
    texto.maxLength = 2000;
    const boton = crear('button', 'btn btn-primary btn-sm', 'Responder por correo');
    boton.type = 'submit';
    form.append(etiqueta, texto, boton);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      alerta.hidden = true;
      boton.disabled = true;
      try {
        await apiRequest(`api/quejas/${encodeURIComponent(q.id)}/responder`, { method: 'POST', body: { respuesta: texto.value.trim() } });
        await cargar();
        alCambiar();
      } catch (err) {
        alerta.textContent = err.message;
        alerta.hidden = false;
        boton.disabled = false;
      }
    });
    return form;
  }

  // Lo que pago por Mercado Pago (D81): cada cosa con su boton para devolverla.
  function listaDePagos(q, pagos) {
    const caja = crear('div', 'queja-pagos');
    caja.append(crear('span', 'cell-sub', 'Lo que pagó por Mercado Pago'));
    const ul = crear('ul');
    for (const p of pagos) {
      const li = crear('li');
      const monto = formatMoney(p.monto_cents, 'cop');
      const que = p.tipo === 'camiseta' ? `Camiseta ${p.detalle}` : `Inscripción${p.detalle ? ` · ${p.detalle}` : ''}`;
      li.append(crear('span', '', `${que} · ${p.evento} · ${monto}`));
      const boton = crear('button', 'btn btn-secondary btn-sm btn-danger', 'Devolver');
      boton.type = 'button';
      boton.addEventListener('click', async () => {
        const equipo = p.es_capitan ? ' Es el capitán: su equipo también sale del evento.' : '';
        if (!window.confirm(`¿Devolverle ${monto} a ${q.nombre} por Mercado Pago?${equipo} No se puede deshacer.`)) return;
        boton.disabled = true;
        alerta.hidden = true;
        try {
          const ruta = p.tipo === 'camiseta'
            ? `api/camisetas/${encodeURIComponent(p.id)}/devolver`
            : `api/events/${encodeURIComponent(p.event_id)}/registrations/${encodeURIComponent(p.id)}/devolver`;
          const r = await apiRequest(ruta, { method: 'POST' });
          if (r.estado !== 'devuelta') window.alert('Mercado Pago recibió la devolución y la está procesando. Se cancela sola cuando la confirme.');
          await cargar();
          alCambiar();
        } catch (err) {
          alerta.textContent = err.message;
          alerta.hidden = false;
          boton.disabled = false;
        }
      });
      li.append(boton);
      ul.append(li);
    }
    caja.append(ul);
    return caja;
  }

  function tarjeta(q) {
    const item = crear('li', 'queja');
    const cabeza = crear('div', 'queja-cabeza');
    const titulo = crear('div');
    titulo.append(crear('strong', 'queja-radicado', q.radicado), crear('span', 'cell-sub', `${TIPOS[q.tipo]} · ${formatShortDate(sqlToIso(q.created_at))}${q.evento ? ` · ${q.evento}` : ''}`));
    const estado = crear('span', q.estado === 'abierta' ? 'badge badge-pending' : 'badge badge-paid', q.estado === 'abierta' ? 'Sin responder' : 'Respondida');
    cabeza.append(titulo, estado);

    const quien = crear('p', 'queja-quien');
    const correo = crear('a', 'link-underline', q.correo);
    correo.href = `mailto:${q.correo}`;
    quien.append(`${q.nombre} · `, correo);
    if (q.telefono) {
      const tel = crear('a', 'link-underline', q.telefono);
      tel.href = `tel:${q.telefono.replace(/[^\d+]/g, '')}`;
      quien.append(' · ', tel);
    }

    item.append(cabeza, quien, crear('p', 'queja-mensaje', q.mensaje));
    const pagos = q.pagos || [];
    if (q.estado === 'abierta') {
      const limite = formatDayMonth(limiteDe(q));
      item.append(crear('p', 'cell-sub', q.tipo === 'retracto'
        ? `Se devuelve todo, sin descuentos, si el evento se canceló, o si lo pidió en los 5 días hábiles después de pagar y compró con más de 5 días de anticipación. Hazlo antes del ${limite}${pagos.length ? ', aquí abajo' : ' en Mercado Pago'}.`
        : `Responder antes del ${limite}`));
    }
    if (pagos.length) item.append(listaDePagos(q, pagos));
    if (q.estado === 'abierta') {
      item.append(formulario(q));
    } else {
      const respuesta = crear('div', 'queja-respuesta');
      respuesta.append(crear('span', 'cell-sub', `Respondida el ${formatShortDate(sqlToIso(q.respondida_at))}`), crear('p', 'queja-mensaje', q.respuesta));
      item.append(respuesta);
    }
    return item;
  }

  async function cargar() {
    ({ quejas } = await apiRequest('api/quejas'));
    contar('count-quejas', quejas.filter((q) => q.estado === 'abierta').length);
    lista.replaceChildren(...quejas.map(tarjeta));
    lista.hidden = quejas.length === 0;
    vacio.hidden = quejas.length > 0;
  }

  return { cargar, abiertas: () => quejas.filter((q) => q.estado === 'abierta').length };
}
