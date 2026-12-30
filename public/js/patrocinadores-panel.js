// Panel > Patrocinadores (D73, D78): el logo, el nombre y el enlace de quienes salen
// en la portada. El logo se achica aqui, como las demas fotos, y viaja junto con los
// datos. Lo llama js/dashboard.js, que le pasa lo que ya tiene a mano.
function iniciarPatrocinadores({ achicarImagen, contar, toast }) {
  const LOGO_LADO = 640;
  const form = document.getElementById('patro-form');
  const f = form.elements;
  const alerta = document.getElementById('patro-alert');
  const listo = document.getElementById('patro-success');
  const enviar = document.getElementById('patro-submit-btn');
  const vista = document.getElementById('patro-logo-preview');
  const lista = document.getElementById('patro-lista');
  const vacio = document.getElementById('patro-empty');

  let patrocinadores = [];
  // El que se esta corrigiendo (null: uno nuevo) y el logo elegido sin subir.
  let editando = null;
  let logoPendiente = null;

  function crear(tag, clase, texto) {
    const nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  function marcoDeLogo(src) {
    const marco = crear('span', 'patro-logo');
    const logo = crear('img');
    logo.src = src;
    logo.alt = '';
    marco.append(logo);
    return marco;
  }

  function avisar(mensaje) {
    alerta.textContent = mensaje;
    alerta.hidden = false;
    alerta.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function pintarLogo() {
    const src = logoPendiente || patrocinadores.find((p) => p.id === editando)?.logo;
    vista.hidden = !src;
    if (src) vista.src = src;
    else vista.removeAttribute('src');
  }

  // --- Formulario --------------------------------------------------------------
  function terminarEdicion() {
    editando = null;
    logoPendiente = null;
    form.reset();
    pintarLogo();
    document.getElementById('patro-form-title').textContent = 'Nuevo patrocinador';
    document.getElementById('patro-edit-banner').hidden = true;
    enviar.textContent = 'Agregar patrocinador';
  }

  function empezarEdicion(p) {
    editando = p.id;
    logoPendiente = null;
    f.logo.value = '';
    f.nombre.value = p.nombre;
    f.enlace.value = p.enlace || '';
    pintarLogo();
    document.getElementById('patro-form-title').textContent = 'Editar patrocinador';
    document.getElementById('patro-edit-title').textContent = p.nombre;
    document.getElementById('patro-edit-banner').hidden = false;
    alerta.hidden = true;
    listo.hidden = true;
    enviar.textContent = 'Guardar cambios';
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    f.nombre.focus({ preventScroll: true });
  }

  // --- Lista ---------------------------------------------------------------------
  // Cada accion de la lista: si falla, se dice arriba y la lista queda igual.
  async function conAviso(accion) {
    alerta.hidden = true;
    try {
      await accion();
      await cargar();
    } catch (err) {
      avisar(err.message);
    }
  }

  function mover(indice, paso) {
    const ids = patrocinadores.map((p) => p.id);
    [ids[indice], ids[indice + paso]] = [ids[indice + paso], ids[indice]];
    return conAviso(() => apiRequest('api/patrocinadores/orden', { method: 'PUT', body: { ids } }));
  }

  function cambiarVisible(p) {
    return conAviso(async () => {
      await apiRequest(`api/patrocinadores/${encodeURIComponent(p.id)}/visible`, { method: 'POST', body: { visible: !p.visible } });
      toast(p.visible ? `${p.nombre} ya no se ve en la web.` : `${p.nombre} volvió a la web.`);
    });
  }

  function borrar(p) {
    if (!window.confirm(`¿Borrar a ${p.nombre}? Deja de verse en la web y se pierden sus clics. Si solo quieres quitarlo por un tiempo, usa Ocultar.`)) return null;
    return conAviso(async () => {
      await apiRequest(`api/patrocinadores/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      if (editando === p.id) terminarEdicion();
    });
  }

  function boton(texto, nombre, alTocar, { peligro = false, apagado = false } = {}) {
    const b = crear('button', peligro ? 'btn btn-ghost btn-sm btn-ghost--danger' : 'btn btn-ghost btn-sm', texto);
    b.type = 'button';
    b.disabled = apagado;
    b.setAttribute('aria-label', `${texto} ${nombre}`);
    b.addEventListener('click', alTocar);
    return b;
  }

  function fila(p, i) {
    const item = crear('li', p.visible ? 'patro-fila' : 'patro-fila is-oculto');

    const datos = crear('div', 'patro-datos');
    const detalle = [p.enlace ? cuentaTexto(p.clics, 'clic', 'clics') : 'Sin enlace', p.visible ? '' : 'Oculto'];
    datos.append(crear('strong', '', p.nombre), crear('span', 'cell-sub', detalle.filter(Boolean).join(' · ')));

    const acciones = crear('div', 'patro-acciones');
    acciones.append(
      boton('Subir', p.nombre, () => mover(i, -1), { apagado: i === 0 }),
      boton('Bajar', p.nombre, () => mover(i, 1), { apagado: i === patrocinadores.length - 1 }),
      boton('Editar', p.nombre, () => empezarEdicion(p)),
      boton(p.visible ? 'Ocultar' : 'Mostrar', p.nombre, () => cambiarVisible(p)),
      boton('Borrar', p.nombre, () => borrar(p), { peligro: true }),
    );

    item.append(marcoDeLogo(p.logo), datos, acciones);
    return item;
  }

  async function cargar() {
    ({ patrocinadores } = await apiRequest('api/patrocinadores/mine'));
    contar('count-patrocinadores', patrocinadores.length);
    lista.replaceChildren(...patrocinadores.map(fila));
    lista.hidden = patrocinadores.length === 0;
    vacio.hidden = patrocinadores.length > 0;
  }

  f.logo.addEventListener('change', async () => {
    const archivo = f.logo.files[0];
    if (!archivo) return;
    alerta.hidden = true;
    try {
      logoPendiente = await achicarImagen(archivo, LOGO_LADO, 0.9);
    } catch (err) {
      f.logo.value = '';
      logoPendiente = null;
      avisar(err.message);
    }
    pintarLogo();
  });

  document.getElementById('patro-edit-cancel').addEventListener('click', () => {
    terminarEdicion();
    alerta.hidden = true;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    listo.hidden = true;
    if (!editando && !logoPendiente) {
      avisar('Sube el logo del patrocinador.');
      return;
    }
    const editado = editando;
    enviar.disabled = true;
    try {
      await apiRequest(editado ? `api/patrocinadores/${encodeURIComponent(editado)}` : 'api/patrocinadores', {
        method: editado ? 'PUT' : 'POST',
        body: {
          nombre: f.nombre.value.trim(),
          enlace: f.enlace.value.trim(),
          data: logoPendiente ? logoPendiente.split(',')[1] || '' : undefined,
        },
        timeout: 60_000,
      });
      listo.textContent = editado ? 'Cambios guardados.' : 'Patrocinador agregado. Ya se ve en la web.';
      listo.hidden = false;
      terminarEdicion();
      await cargar();
    } catch (err) {
      avisar(err.message);
    } finally {
      enviar.disabled = false;
    }
  });

  return { cargar };
}
