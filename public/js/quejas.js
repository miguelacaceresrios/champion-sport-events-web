// /quejas (D79): radicar una peticion, queja o reclamo y consultar como va. Con sesion,
// el nombre y el correo ya vienen escritos. El servidor valida todo de nuevo.
(async function initQuejas() {
  const form = document.getElementById('queja-form');
  const alerta = document.getElementById('queja-alert');
  const enviar = document.getElementById('queja-enviar');
  const comprobante = document.getElementById('queja-radicado');
  const consulta = document.getElementById('consulta-form');
  const avisoConsulta = document.getElementById('consulta-alert');
  const resultado = document.getElementById('consulta-resultado');
  const TIPOS = { peticion: 'Petición', queja: 'Queja', reclamo: 'Reclamo', retracto: 'Retracto o devolución' };

  const fechaHora = (fecha) => new Date(fecha).toLocaleString('es-CO', {
    day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota',
  });

  function fila(titulo, dato) {
    const caja = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = titulo;
    const dd = document.createElement('dd');
    dd.textContent = dato;
    caja.append(dt, dd);
    return caja;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    enviar.disabled = true;
    const f = form.elements;
    try {
      const { radicado, creada } = await apiRequest('api/quejas', {
        method: 'POST',
        body: {
          tipo: f.tipo.value,
          nombre: f.nombre.value.trim(),
          correo: f.correo.value.trim(),
          telefono: f.telefono.value.trim(),
          evento_id: f.evento_id.value,
          mensaje: f.mensaje.value.trim(),
        },
      });
      document.getElementById('queja-numero').textContent = radicado;
      document.getElementById('queja-fecha').textContent = `Recibida el ${fechaHora(creada)}.`;
      form.hidden = true;
      comprobante.hidden = false;
      comprobante.focus();
      consulta.elements.radicado.value = radicado;
      consulta.elements.correo.value = f.correo.value.trim();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      alerta.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } finally {
      enviar.disabled = false;
    }
  });

  consulta.addEventListener('submit', async (e) => {
    e.preventDefault();
    avisoConsulta.hidden = true;
    resultado.hidden = true;
    const f = consulta.elements;
    try {
      const { queja: q } = await apiRequest('api/quejas/consultar', {
        method: 'POST',
        body: { radicado: f.radicado.value.trim(), correo: f.correo.value.trim() },
      });
      resultado.replaceChildren(
        fila('Radicado', q.radicado),
        fila('Tipo', TIPOS[q.tipo]),
        fila('Recibida', fechaHora(sqlToIso(q.created_at))),
        ...(q.evento ? [fila('Evento', q.evento)] : []),
        fila('Estado', q.estado === 'respondida' ? 'Respondida' : 'En revisión'),
        ...(q.respuesta ? [fila('Respuesta', q.respuesta), fila('Respondida', fechaHora(sqlToIso(q.respondida_at)))] : []),
      );
      resultado.hidden = false;
    } catch (err) {
      avisoConsulta.textContent = err.message;
      avisoConsulta.hidden = false;
    }
  });

  // Desde el enlace del correo el radicado ya viene escrito; desde los terminos, el retracto.
  const enlace = new URLSearchParams(window.location.search);
  if (enlace.get('radicado')) consulta.elements.radicado.value = enlace.get('radicado');
  if (enlace.get('tipo') === 'retracto') form.elements.tipo.value = 'retracto';

  try {
    const { events } = await apiRequest('api/events');
    const lista = form.elements.evento_id;
    for (const ev of events) lista.append(new Option(ev.title, ev.id));
  } catch {
    // Sin la lista se puede radicar igual: el evento es opcional.
  }

  try {
    const { user } = await sesionActual();
    if (!user) return;
    form.elements.nombre.value = user.name || '';
    form.elements.correo.value = user.email || '';
    consulta.elements.correo.value = user.email || '';
  } catch {
    // Sin sesion se escribe a mano.
  }
})();
