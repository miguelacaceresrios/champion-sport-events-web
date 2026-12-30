// /organizadores (D89): el celular que cambia de pantalla con cada paso, la cuenta de cuanto le queda a quien organiza y el formulario, que
// llega a Panel > Interesados.
(function initOrganizadores() {
  const $ = (id) => document.getElementById(id);
  const pesos = (v) => `$ ${v.toLocaleString('es-CO')}`;

  // --- El celular fijo -------------------------------------------------------------------
  // Copia las pantallas de los pasos a un solo celular. En pantallas angostas, o sin este
  // script, cada paso muestra la suya.
  const recorrido = $('recorrido');
  const tramos = [...recorrido.querySelectorAll('.tramo')];
  const lista = tramos[0].parentElement;
  const marco = document.createElement('div');
  marco.className = 'tramos-marco';
  const fijo = document.createElement('div');
  fijo.className = 'fijo';
  fijo.setAttribute('aria-hidden', 'true');
  const telefono = document.createElement('div');
  telefono.className = 'telefono';
  const pantallas = tramos.map((t) => t.querySelector('img').cloneNode());
  const vidrio = document.createElement('div');
  vidrio.className = 'telefono-vidrio';
  vidrio.append(...pantallas);
  telefono.append(vidrio);
  fijo.append(telefono);
  lista.replaceWith(marco);
  marco.append(lista, fijo);
  const mostrar = (n) => [tramos, pantallas].forEach((g) => g.forEach((x, i) => x.classList.toggle('va', i === n)));
  mostrar(0);
  recorrido.classList.add('con-fijo');
  const mira = new IntersectionObserver((vistos) => {
    vistos.filter((v) => v.isIntersecting).forEach((v) => mostrar(tramos.indexOf(v.target)));
  }, { rootMargin: '-46% 0px -54% 0px' });
  tramos.forEach((t) => mira.observe(t));

  // --- La cuenta -------------------------------------------------------------------
  // La comision la pone el servidor: se cambia en Admin > Ajustes.
  const comision = Number($('cuenta').dataset.comision);
  const pasos = [...document.querySelectorAll('.plata-paso')];
  function hacerCuenta() {
    const atletas = Number($('cuenta-atletas').value);
    const precio = Number($('cuenta-precio').value);
    $('cuenta-atletas-valor').textContent = `${atletas} atletas`;
    $('cuenta-precio-valor').textContent = pesos(precio);
    $('cuenta-total').textContent = pesos(atletas * precio);
    $('cuenta-champion').textContent = pesos(atletas * comision);
    $('cuenta-tuyo').textContent = pesos(atletas * (precio - comision));
    $('cuenta-barra').style.setProperty('--champion', `${(comision / precio) * 100}%`);
    // Hasta donde se llena cada bloque, y si ya no se puede bajar o subir mas.
    [$('cuenta-atletas'), $('cuenta-precio')].forEach((r) => {
      r.parentElement.style.setProperty('--v', (r.value - r.min) / (r.max - r.min));
      pasos.filter((b) => b.dataset.de === r.id).forEach((b) => { b.disabled = r.value === (b.dataset.paso > 0 ? r.max : r.min); });
    });
  }
  // Un evento abre con un precio de al menos el doble de la comision.
  const minimo = $('cuenta-precio');
  if (comision * 2 > Number(minimo.min)) minimo.min = String(Math.ceil((comision * 2) / 5000) * 5000);
  pasos.forEach((b) => b.addEventListener('click', () => {
    const r = $(b.dataset.de);
    if (b.dataset.paso > 0) r.stepUp(); else r.stepDown();
    hacerCuenta();
  }));
  $('cuenta-atletas').addEventListener('input', hacerCuenta);
  minimo.addEventListener('input', hacerCuenta);
  hacerCuenta();

  // --- Cuentanos de tu evento -------------------------------------------------------------
  const form = $('interes-form');
  const alerta = $('interes-alert');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const boton = $('interes-enviar');
    alerta.hidden = true;
    boton.disabled = true;
    try {
      await apiRequest('api/interesados', {
        method: 'POST',
        body: {
          nombre: f.nombre.value.trim(),
          telefono: f.telefono.value.trim(),
          evento: f.evento.value.trim(),
          cuando: f.cuando.value.trim(),
          personas: f.personas.value.trim(),
        },
      });
      form.hidden = true;
      $('interes-listo').hidden = false;
      $('interes-listo').focus();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      alerta.scrollIntoView({ block: 'nearest' });
    } finally {
      boton.disabled = false;
    }
  });
})();
