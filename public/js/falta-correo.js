// Sin un correo para los avisos nadie se entera de un cliente nuevo ni de una falla:
// Admin y Panel no se pueden usar hasta ponerlo. Solo se lo pide al admin, que es quien
// puede guardarlo (Admin > Ajustes > Avisos). Se guarda en la misma API de Ajustes.
(async function pedirCorreoDeAvisos() {
  const { user } = await sesionActual();
  if (user?.role !== 'root') return;
  const { datos } = await apiRequest('api/admin/avisos').catch(() => ({ datos: null }));
  if (!datos || datos.find((d) => d.clave === 'correo')?.valor) return;

  // La ventana viene en la pagina: public/partes/falta-correo.html.
  const dialogo = document.getElementById('falta-correo');
  const form = dialogo.querySelector('form');
  const alerta = dialogo.querySelector('.alert');
  const boton = dialogo.querySelector('button');
  let guardado = false;
  // Con Esc o un clic afuera vuelve a salir: es obligatorio.
  dialogo.addEventListener('close', () => { if (!guardado) dialogo.showModal(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (guardado) { window.location.reload(); return; }
    alerta.hidden = true;
    boton.disabled = true;
    try {
      const { prueba } = await apiRequest('api/admin/avisos', { method: 'PUT', body: { correo: form.elements.correo.value } });
      guardado = true;
      dialogo.querySelector('h2').textContent = 'Listo';
      dialogo.querySelector('.dialog-lead').textContent = prueba
        ? 'Te mandamos un correo de prueba. Si no lo ves, mira en spam.'
        : 'Quedó guardado, pero el correo de prueba no salió. Mira en Admin > Resumen si los correos están activos.';
      dialogo.querySelector('.field').hidden = true;
      dialogo.querySelector('.dialog-actions a').hidden = true;
      boton.textContent = 'Seguir';
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
    } finally {
      boton.disabled = false;
    }
  });
  dialogo.showModal();
}());
