// Escribirles a todos los inscritos de un evento (D81): un cambio de hora o de lugar,
// algo que tienen que traer. Les llega por correo a quienes tienen la inscripcion
// pagada, y aqui queda lo que ya se mando.
(async function initMensajes() {
  const boton = document.getElementById('escribir-btn');
  const eventoId = idDeLaRuta();
  if (!boton || !eventoId) return;
  const ruta = `api/events/${encodeURIComponent(eventoId)}/mensajes`;

  const dialogo = document.getElementById('escribir-dialog');
  const form = document.getElementById('escribir-form');
  const alerta = document.getElementById('escribir-alert');
  const listo = document.getElementById('escribir-ok');
  const enviar = document.getElementById('escribir-enviar');
  let personas = 0;

  const nodo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };

  async function cargar() {
    const datos = await apiRequest(ruta);
    personas = datos.personas;
    boton.hidden = !datos.se_puede;
    document.getElementById('escribir-cuantos').textContent = personas
      ? `Les llega por correo a ${cuentaTexto(personas, 'persona inscrita', 'personas inscritas')}, aunque hayan apagado los recordatorios.`
      : 'Todavía no hay inscritos pagados: cuando los haya, les puedes escribir desde aquí.';
    enviar.disabled = !personas;
    const historial = document.getElementById('escribir-historial');
    historial.hidden = !datos.mensajes.length;
    document.getElementById('escribir-lista').replaceChildren(...datos.mensajes.map((m) => {
      const li = nodo('li');
      const cuando = new Date(sqlToIso(m.created_at)).toLocaleString('es-CO', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: ZONA });
      li.append(
        nodo('strong', '', m.asunto),
        nodo('span', 'cell-sub', `${cuando} · ${cuentaTexto(m.personas, 'persona', 'personas')}${m.autor ? ` · ${m.autor}` : ''}`),
        nodo('p', '', m.mensaje),
      );
      return li;
    }));
  }

  try {
    await cargar();
  } catch {
    return;
  }

  boton.addEventListener('click', () => {
    alerta.hidden = true;
    listo.hidden = true;
    dialogo.showModal();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    listo.hidden = true;
    if (!window.confirm(`¿Enviar este correo a ${cuentaTexto(personas, 'persona', 'personas')}? No se puede deshacer.`)) return;
    enviar.disabled = true;
    try {
      const r = await apiRequest(ruta, {
        method: 'POST',
        body: { asunto: form.elements.asunto.value, mensaje: form.elements.mensaje.value },
      });
      form.reset();
      listo.textContent = `Enviado a ${cuentaTexto(r.personas, 'persona', 'personas')}.`;
      listo.hidden = false;
      await cargar();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
    } finally {
      enviar.disabled = !personas;
    }
  });

  dialogo.addEventListener('click', (e) => {
    if (e.target.closest('[data-cerrar]')) dialogo.close();
  });
})();
