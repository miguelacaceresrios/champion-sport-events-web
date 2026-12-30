// Nuevo evento, paso a paso: el formulario se ve un bloque a la vez (Lo basico,
// Fecha y lugar, Inscripcion, Categorias, Imagen) con la vista previa fija al lado.
// Antes era una sola columna larga que habia que bajar entera.
//
// Aqui solo se decide que bloque se ve. El envio, la edicion y la vista
// previa siguen en dashboard.js, que se carga despues. Sin JavaScript el
// formulario se ve completo, como siempre.
//
// Al editar un evento ya publicado se puede saltar a cualquier bloque y
// "Guardar cambios" esta siempre a mano: quien edita viene a cambiar una
// cosa, no a recorrer todos los pasos.
(function () {
  const form = document.getElementById('event-form');
  const nav = document.getElementById('pasos-nav');
  if (!form || !nav) return;

  const pasos = [...form.querySelectorAll('.paso')];
  const botones = [...nav.querySelectorAll('button[data-paso]')];
  const atras = document.getElementById('paso-atras');
  const siguiente = document.getElementById('paso-siguiente');
  const contador = document.getElementById('paso-contador');
  const enviar = document.getElementById('submit-btn');
  const alerta = document.getElementById('form-alert');
  const banner = document.getElementById('edit-banner');

  let actual = pasos[0].dataset.paso;
  // Bloques por los que la persona ya paso: esos muestran ✓ si estan bien.
  const vistos = new Set();
  // El aviso de "Falta: ..." lo pone este archivo; los errores del servidor
  // los pone dashboard.js y esos no se borran al cambiar de bloque.
  let avisoPropio = false;

  const editando = () => !banner.hidden;
  // El bloque de categorias se esconde al editar (tienen su boton en la tabla).
  const disponibles = () => pasos.filter((p) => !p.hidden);
  const pasoDe = (nombre) => pasos.find((p) => p.dataset.paso === nombre);

  // Solo lo que de verdad falta o no puede ser. La imagen puede venir como
  // ruta del sitio (images/...) y el precio no tiene que ir de mil en mil:
  // eso no se frena aqui, lo revisa el servidor.
  function faltante(paso) {
    for (const campo of paso.querySelectorAll('input[name], select[name], textarea[name]')) {
      if (campo.disabled) continue;
      const v = campo.validity;
      if (v.valueMissing || v.rangeUnderflow || v.badInput) return campo;
    }
    return null;
  }

  // Cuanto tapa la barra fija de arriba (el scroll-margin de la barra de pasos).
  const margenArriba = () => parseFloat(getComputedStyle(nav).scrollMarginTop) || 0;

  // El aviso va arriba del formulario y el campo puede estar mas abajo: se
  // marca el campo y se mueve la pantalla para que se vean los dos. Si no
  // caben juntos, manda el campo.
  function senalar(campo) {
    const label = form.querySelector(`label[for="${campo.id}"]`);
    const nombre = label ? label.textContent.trim() : campo.name;
    alerta.textContent = campo.validity.valueMissing ? `Falta: ${nombre}.` : `Revisa: ${nombre}.`;
    alerta.hidden = false;
    avisoPropio = true;
    campo.setAttribute('aria-invalid', 'true');
    campo.focus({ preventScroll: true });

    const margen = margenArriba();
    const desde = alerta.getBoundingClientRect().top;
    const hasta = campo.getBoundingClientRect().bottom;
    if (desde >= margen && hasta <= window.innerHeight) return;
    if (hasta - desde <= window.innerHeight - margen) {
      window.scrollBy({ top: desde - margen, behavior: 'smooth' });
    } else {
      campo.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function quitarAviso() {
    if (!avisoPropio) return;
    alerta.hidden = true;
    avisoPropio = false;
  }

  function pintar() {
    const lista = disponibles();
    const i = Math.max(0, lista.indexOf(pasoDe(actual)));
    const ultimo = i === lista.length - 1;
    let n = 0;
    for (const b of botones) {
      const paso = pasoDe(b.dataset.paso);
      const li = b.parentElement;
      li.hidden = paso.hidden;
      if (paso.hidden) continue;
      n += 1;
      const es = paso === lista[i];
      const hecho = !es && vistos.has(b.dataset.paso) && !faltante(paso);
      li.classList.toggle('is-actual', es);
      b.classList.toggle('is-hecho', hecho);
      if (es) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.querySelector('.pasos-num').textContent = hecho ? '✓' : String(n);
      const nombre = b.querySelector('.pasos-nombre').textContent;
      b.setAttribute('aria-label', `Paso ${n}: ${nombre}${hecho ? ' (listo)' : ''}`);
    }
    atras.hidden = i === 0;
    siguiente.hidden = ultimo;
    // Al editar, guardar no espera al ultimo bloque y "Siguiente" pasa a ser
    // el boton secundario.
    enviar.hidden = !ultimo && !editando();
    siguiente.classList.toggle('btn-primary', !editando());
    siguiente.classList.toggle('btn-secondary', editando());
    contador.textContent = `Paso ${i + 1} de ${lista.length}`;
  }

  function mostrar(nombre, { foco = false } = {}) {
    const lista = disponibles();
    const paso = lista.find((p) => p.dataset.paso === nombre) || lista[0];
    const desde = lista.indexOf(pasoDe(actual));
    const hasta = lista.indexOf(paso);
    if (paso.dataset.paso !== actual) vistos.add(actual);
    actual = paso.dataset.paso;

    for (const p of pasos) p.classList.toggle('is-actual', p === paso);
    // Se desliza desde el lado hacia donde se va.
    if (desde !== -1 && desde !== hasta) {
      paso.dataset.direccion = hasta > desde ? 'adelante' : 'atras';
      paso.classList.remove('is-entrando');
      void paso.offsetWidth;
      paso.classList.add('is-entrando');
    }
    quitarAviso();
    pintar();

    // Si la persona habia bajado hasta los botones, el bloque nuevo empieza
    // arriba y no a media pantalla.
    if (nav.getBoundingClientRect().top < margenArriba()) nav.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (foco) paso.querySelector('.form-section-title').focus({ preventScroll: true });
  }

  function indiceActual() {
    return disponibles().indexOf(pasoDe(actual));
  }

  function avanzar() {
    const lista = disponibles();
    const i = indiceActual();
    const campo = faltante(lista[i]);
    if (campo) {
      senalar(campo);
      return;
    }
    if (i < lista.length - 1) mostrar(lista[i + 1].dataset.paso, { foco: true });
  }

  function reiniciar() {
    vistos.clear();
    // Un evento que se edita ya tiene todo lleno: sus bloques salen con ✓.
    if (editando()) for (const p of disponibles()) vistos.add(p.dataset.paso);
    actual = disponibles()[0].dataset.paso;
    for (const p of pasos) {
      p.classList.toggle('is-actual', p.dataset.paso === actual);
      p.classList.remove('is-entrando');
    }
    for (const campo of form.querySelectorAll('[aria-invalid]')) campo.removeAttribute('aria-invalid');
    quitarAviso();
    pintar();
  }

  for (const b of botones) {
    b.addEventListener('click', () => mostrar(b.dataset.paso, { foco: true }));
  }
  atras.addEventListener('click', () => {
    const i = indiceActual();
    if (i > 0) mostrar(disponibles()[i - 1].dataset.paso, { foco: true });
  });
  siguiente.addEventListener('click', avanzar);

  // Enter en un campo pasa al bloque siguiente en vez de publicar a medias.
  // La categoria rapida ya usa su Enter (dashboard.js) y lo marca.
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
    const t = e.target;
    if (t.tagName !== 'INPUT' || ['checkbox', 'radio', 'button', 'submit'].includes(t.type)) return;
    if (editando() || indiceActual() === disponibles().length - 1) return;
    e.preventDefault();
    avanzar();
  });

  // Antes que el envio de dashboard.js (este archivo se carga primero y el
  // escucha va en captura): si falta algo, se va al bloque donde falta.
  form.addEventListener('submit', (e) => {
    const lista = disponibles();
    let frenar = false;
    if (!editando() && indiceActual() < lista.length - 1) {
      frenar = true;
      avanzar();
    } else {
      for (const paso of lista) {
        const campo = faltante(paso);
        if (!campo) continue;
        frenar = true;
        mostrar(paso.dataset.paso);
        senalar(campo);
        break;
      }
    }
    if (frenar) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  // Los ✓ se actualizan mientras se escribe, y el campo marcado deja de
  // estarlo en cuanto se toca.
  form.addEventListener('input', (e) => {
    e.target.removeAttribute('aria-invalid');
    pintar();
  });
  form.addEventListener('change', pintar);
  // reset() avisa antes de vaciar los campos: se espera a que termine.
  form.addEventListener('reset', () => queueMicrotask(reiniciar));
  // Entrar o salir de la edicion cambia que bloques hay y que botones van.
  const observador = new MutationObserver(pintar);
  observador.observe(banner, { attributes: true, attributeFilter: ['hidden'] });
  observador.observe(pasoDe('categorias'), { attributes: true, attributeFilter: ['hidden'] });

  form.classList.add('pasos-activo');
  reiniciar();

  window.PasosEvento = { reiniciar, ir: (nombre) => mostrar(nombre) };
})();
