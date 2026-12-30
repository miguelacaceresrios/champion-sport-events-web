// Editor de categorias y subcategorias del panel de organizador.
//
// Los datos los guarda CategoriasStore (categorias-store.js); aqui solo se
// dibuja y se escucha. Todo se edita en el sitio, sin ventanas ni botones de
// "guardar": cada cambio queda guardado al momento, y borrar se puede deshacer.
//
// Lo que escribe la persona entra siempre con textContent o value, nunca con
// innerHTML. SVG_NS viene de charts.js, que se carga antes en el panel.
(function () {
  // Cada icono es una lista de [etiqueta, atributos] que se arma con
  // createElementNS: ni siquiera el marcado fijo pasa por innerHTML. Solo los
  // que hacen algo (borrar, mover, arrastrar): los de adorno de las plantillas
  // y de los botones con texto se quitaron (D32).
  const ICONOS = {
    borrar: [['path', { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3' }]],
    arriba: [['path', { d: 'M12 19V5M6 11l6-6 6 6' }]],
    abajo: [['path', { d: 'M12 5v14M6 13l6 6 6-6' }]],
    agarrar: [['path', { d: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01' }]],
  };

  // Con este numero o mas aparece el buscador de la lista. Con menos, era una
  // caja de busqueda encima de tres categorias.
  const BUSCADOR_DESDE = 8;

  // Atajos del generador: lo que mas se repite en carreras y competencias.
  const ATAJOS = [
    ['Por décadas', '18-29, 30-39, 40-49, 50+'],
    ['Libre y master', 'Libre, Master, Veteranos'],
    ['Niveles', 'Principiante, Intermedio, Avanzado'],
    ['Scaled y RX', 'Scaled, RX, Élite'],
    ['Infantil', '4-6, 7-9, 10-12, 13-15'],
  ];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icono(nombre) {
    const span = el('span', 'icono');
    span.setAttribute('aria-hidden', 'true');
    const svg = document.createElementNS(SVG_NS, 'svg');
    const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    for (const [k, v] of Object.entries(base)) svg.setAttribute(k, String(v));
    for (const [tag, attrs] of ICONOS[nombre]) {
      const parte = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) parte.setAttribute(k, String(v));
      svg.append(parte);
    }
    span.append(svg);
    return span;
  }

  function botonIcono(nombre, etiqueta, className = '') {
    const b = el('button', `icon-btn ${className}`.trim());
    b.type = 'button';
    b.title = etiqueta;
    b.setAttribute('aria-label', etiqueta);
    b.append(icono(nombre));
    return b;
  }

  function plural(n, uno, varios) {
    return `${n} ${n === 1 ? uno : varios}`;
  }

  // Arrastrar con el puntero: mouse, dedo o lapiz. El arrastre nativo del
  // navegador (draggable) no funciona con el dedo, y el editor se usa mucho
  // desde el celular. Sobre que cae lo decide quien llama, con alMover y
  // alSoltar. Una ficha con la etiqueta sigue al puntero y, cerca del borde
  // de la pantalla, la pagina se desplaza sola.
  function arrastrar(asa, { etiqueta, clase = '', alEmpezar, alMover, alSoltar, alTerminar }) {
    asa.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX;
      const y0 = e.clientY;
      let ficha = null;
      let punto = { x: x0, y: y0 };
      let desplazar = 0;
      asa.setPointerCapture(e.pointerId);

      function avanzar() {
        if (!ficha) return;
        if (desplazar) window.scrollBy(0, desplazar);
        requestAnimationFrame(avanzar);
      }

      function mover(ev) {
        punto = { x: ev.clientX, y: ev.clientY };
        if (!ficha) {
          // Unos pixeles de margen: un clic con pulso no es un arrastre.
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          ficha = el('div', `drag-ghost ${clase}`.trim(), etiqueta());
          ficha.setAttribute('aria-hidden', 'true');
          document.body.append(ficha);
          document.body.classList.add('is-arrastrando');
          if (alEmpezar) alEmpezar();
          requestAnimationFrame(avanzar);
        }
        // Por CSSOM: la CSP del sitio no deja estilos en linea, esto si.
        ficha.style.left = `${ev.clientX}px`;
        ficha.style.top = `${ev.clientY}px`;
        desplazar = ev.clientY < 70 ? -14 : ev.clientY > window.innerHeight - 70 ? 14 : 0;
        if (alMover) alMover(ev.clientX, ev.clientY);
      }

      function terminar(cancelado) {
        asa.removeEventListener('pointermove', mover);
        asa.removeEventListener('pointerup', alSubir);
        asa.removeEventListener('pointercancel', alCancelar);
        if (!ficha) return;
        ficha.remove();
        ficha = null;
        desplazar = 0;
        document.body.classList.remove('is-arrastrando');
        // El clic que el navegador manda al soltar no cuenta como clic.
        const tragar = (c) => { c.preventDefault(); c.stopPropagation(); };
        asa.addEventListener('click', tragar, { capture: true, once: true });
        setTimeout(() => asa.removeEventListener('click', tragar, { capture: true }), 0);
        if (!cancelado && alSoltar) alSoltar(punto.x, punto.y);
        if (alTerminar) alTerminar();
      }
      const alSubir = () => terminar(false);
      const alCancelar = () => terminar(true);

      asa.addEventListener('pointermove', mover);
      asa.addEventListener('pointerup', alSubir);
      asa.addEventListener('pointercancel', alCancelar);
    });
  }

  // Lo que hay debajo del puntero, sin contar la ficha que lo sigue.
  function debajo(x, y, selector) {
    const nodo = document.elementFromPoint(x, y);
    return nodo ? nodo.closest(selector) : null;
  }

  // Espera a que la persona deje de escribir para no guardar en cada tecla.
  function retrasar(fn, ms = 250) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  window.iniciarEditorCategorias = function iniciarEditorCategorias({ store, eventos, toast }) {
    const panel = document.getElementById('panel-categorias');
    const inicio = document.getElementById('cat-inicio');
    const layout = document.getElementById('cat-layout');
    const lista = document.getElementById('cat-lista');
    const editor = document.getElementById('cat-editor');
    const buscar = document.getElementById('cat-buscar');
    const guardado = document.getElementById('cat-guardado');
    const dialogoPlantillas = document.getElementById('plantillas-dialog');

    let seleccion = store.categorias[0]?.id || null;
    let filtro = '';
    // El generador conserva lo que tenia escrito al cambiar de categoria.
    const generador = { abierto: false, ramas: new Set(['femenina', 'masculina']), grupos: '' };

    // --- Plantillas ----------------------------------------------------
    function tarjetaPlantilla(plantilla) {
      const b = el('button', 'plantilla-card');
      b.type = 'button';
      const datos = plantilla ? plantilla.build() : null;
      b.append(
        el('strong', '', plantilla ? plantilla.name : 'Desde cero'),
        el('span', 'plantilla-hint', plantilla ? plantilla.hint : 'Una categoría en blanco para armarla a tu manera'),
        el('span', 'plantilla-count', !plantilla ? 'Libre'
          : datos.subcategories.length ? plural(datos.subcategories.length, 'subcategoría', 'subcategorías')
            : store.modalidadTexto(datos))
      );
      if (!plantilla) b.classList.add('plantilla-card--vacia');
      b.addEventListener('click', () => {
        crearCategoria(plantilla ? plantilla.build() : {});
        if (dialogoPlantillas.open) dialogoPlantillas.close();
      });
      return b;
    }

    // En la galeria de la primera vez no va "Desde cero": arriba esta el
    // boton "Nueva categoría", que hace lo mismo.
    function pintarPlantillas(mount, { desdeCero }) {
      mount.textContent = '';
      for (const p of store.PLANTILLAS) mount.append(tarjetaPlantilla(p));
      if (desdeCero) mount.append(tarjetaPlantilla(null));
    }
    pintarPlantillas(document.getElementById('cat-plantillas-inicio'), { desdeCero: false });
    pintarPlantillas(document.getElementById('cat-plantillas-dialog'), { desdeCero: true });
    const botonPlantilla = document.getElementById('cat-plantilla-btn');

    function crearCategoria(datos) {
      try {
        const nueva = store.agregarCategoria(datos);
        seleccion = nueva.id;
        filtro = '';
        buscar.value = '';
        render();
        // Recien creada lo primero es ponerle nombre.
        const nombre = document.getElementById('cat-nombre');
        if (nombre) {
          nombre.focus();
          if (datos.name) nombre.select();
        }
        editor.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (err) {
        toast(err.message);
      }
    }

    document.getElementById('cat-nueva-btn').addEventListener('click', () => crearCategoria({}));
    botonPlantilla.addEventListener('click', () => dialogoPlantillas.showModal());

    // --- Lista lateral -------------------------------------------------
    function metaCategoria(cat) {
      const nEventos = store.eventosDeCategoria(cat.id).length;
      const partes = [];
      if (cat.mode !== 'individual') partes.push(store.modalidadTexto(cat));
      partes.push(cat.subcategories.length ? plural(cat.subcategories.length, 'subcategoría', 'subcategorías') : 'Sin subcategorías');
      if (nEventos) partes.push(plural(nEventos, 'evento', 'eventos'));
      return partes.join(' · ');
    }

    function renderLista() {
      const conBuscador = store.categorias.length >= BUSCADOR_DESDE;
      buscar.hidden = !conBuscador;
      if (!conBuscador && filtro) {
        filtro = '';
        buscar.value = '';
      }
      lista.textContent = '';
      const texto = filtro.toLowerCase();
      const visibles = store.categorias.filter((c) => !texto || (c.name || 'sin nombre').toLowerCase().includes(texto));
      for (const cat of visibles) {
        const li = el('li');
        const b = el('button', `cat-item cat-c-${cat.color}`);
        b.type = 'button';
        b.dataset.id = cat.id;
        if (cat.id === seleccion) b.setAttribute('aria-current', 'true');
        const main = el('span', 'cat-item-main');
        main.append(el('span', 'cat-item-name', cat.name || 'Sin nombre'), el('span', 'cat-item-meta', metaCategoria(cat)));
        // El agarre: con el dedo se arrastra solo desde aqui (en el resto
        // del boton el dedo desplaza la lista); con el mouse, desde todo.
        const agarre = el('span', 'cat-item-grip');
        agarre.title = 'Arrastra hasta un evento, o para ordenar';
        agarre.append(icono('agarrar'));
        b.append(agarre, el('span', 'cat-dot'), main);
        b.addEventListener('click', () => {
          seleccion = cat.id;
          render();
        });
        arrastrarCategoria(b, cat);
        li.append(b);
        lista.append(li);
      }
      if (!visibles.length) lista.append(el('li', 'cat-lista-vacia', 'Ninguna categoría coincide.'));
    }

    buscar.addEventListener('input', () => {
      filtro = buscar.value.trim();
      renderLista();
    });

    // --- Arrastrar una categoria ----------------------------------------
    // Sobre la caja de un evento la asigna; sobre otra categoria de la lista,
    // la cambia de lugar.
    function limpiarMarcas() {
      for (const n of panel.querySelectorAll('.is-over, .is-drop-antes, .is-drop-despues')) {
        n.classList.remove('is-over', 'is-drop-antes', 'is-drop-despues');
      }
    }

    // En la lista vertical cuenta la mitad de arriba o de abajo; en la tira
    // horizontal del celular, la de la izquierda o la derecha.
    function antesDe(item, x, y) {
      const caja = item.getBoundingClientRect();
      const horizontal = getComputedStyle(lista).flexDirection === 'row';
      return horizontal ? x < caja.left + caja.width / 2 : y < caja.top + caja.height / 2;
    }

    function arrastrarCategoria(boton, cat) {
      arrastrar(boton, {
        etiqueta: () => cat.name || 'Sin nombre',
        clase: `cat-c-${cat.color}`,
        alEmpezar: () => boton.classList.add('is-dragging'),
        alMover(x, y) {
          limpiarMarcas();
          const caja = debajo(x, y, '.cat-drop');
          if (caja) {
            caja.classList.add('is-over');
            return;
          }
          const item = debajo(x, y, '.cat-item[data-id]');
          if (item && item !== boton) item.classList.add(antesDe(item, x, y) ? 'is-drop-antes' : 'is-drop-despues');
        },
        alSoltar(x, y) {
          const caja = debajo(x, y, '.cat-drop');
          if (caja) {
            asignarAEvento(cat.id, Number(caja.dataset.evento));
            return;
          }
          const item = debajo(x, y, '.cat-item[data-id]');
          if (!item || item === boton) return;
          const ids = store.categorias.map((c) => c.id);
          const desde = ids.indexOf(cat.id);
          let destino = ids.indexOf(item.dataset.id) + (antesDe(item, x, y) ? 0 : 1);
          if (desde < destino) destino -= 1;
          store.moverCategoria(cat.id, destino);
          render();
        },
        alTerminar() {
          boton.classList.remove('is-dragging');
          limpiarMarcas();
        },
      });
    }

    // --- Asignar a eventos (tablero) --------------------------------------
    const tablero = document.getElementById('cat-tablero');
    const tableroGrid = document.getElementById('cat-tablero-grid');

    // Solo los que vienen: a uno que ya paso no se le asigna nada.
    function eventosProximos() {
      const ahora = new Date();
      return eventos()
        .filter((e) => e.status !== 'cancelled' && new Date(e.starts_at) >= ahora)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    }

    function asignarAEvento(catId, eventoId) {
      const cat = store.categoria(catId);
      const evento = eventos().find((e) => e.id === eventoId);
      if (!cat || !evento) return;
      if (store.categoriasDeEvento(eventoId).some((c) => c.id === catId)) {
        toast(`«${cat.name || 'Sin nombre'}» ya estaba en ${evento.title}.`);
        return;
      }
      store.alternarEvento(catId, eventoId, true);
      render();
      toast(`«${cat.name || 'Sin nombre'}» quedó en ${evento.title}.`, () => {
        store.alternarEvento(catId, eventoId, false);
        render();
      });
    }

    function quitarDeEvento(catId, eventoId) {
      const cat = store.categoria(catId);
      const evento = eventos().find((e) => e.id === eventoId);
      store.alternarEvento(catId, eventoId, false);
      render();
      toast(`Se quitó «${cat?.name || 'Sin nombre'}» de ${evento?.title || 'el evento'}.`, () => {
        store.alternarEvento(catId, eventoId, true);
        render();
      });
    }

    function renderTablero() {
      const proximos = eventosProximos();
      tablero.hidden = !store.categorias.length || !proximos.length;
      tableroGrid.textContent = '';
      if (tablero.hidden) return;

      for (const evento of proximos) {
        const caja = el('div', 'cat-drop');
        caja.dataset.evento = String(evento.id);
        const cabeza = el('div', 'cat-drop-head');
        cabeza.append(el('strong', 'cat-drop-title', evento.title), el('span', 'cat-drop-date', formatDayMonth(evento.starts_at)));

        const asignadas = store.categoriasDeEvento(evento.id);
        const fichas = el('ul', 'cat-drop-chips');
        for (const cat of asignadas) {
          const li = el('li', `cat-chip cat-drop-chip cat-c-${cat.color}`);
          li.append(el('span', 'cat-drop-chip-name', cat.name || 'Sin nombre'));
          const quitar = el('button', 'cat-drop-quitar', '×');
          quitar.type = 'button';
          quitar.setAttribute('aria-label', `Quitar ${cat.name || 'Sin nombre'} de ${evento.title}`);
          quitar.addEventListener('click', () => quitarDeEvento(cat.id, evento.id));
          li.append(quitar);
          fichas.append(li);
        }
        const vacio = el('p', 'cat-drop-vacio', asignadas.length ? 'Suelta aquí otra categoría' : 'Suelta aquí una categoría');

        // Sin arrastrar: un selector con las que le faltan.
        const libres = store.categorias.filter((c) => !asignadas.some((a) => a.id === c.id));
        const pie = el('div', 'cat-drop-pie');
        if (libres.length) {
          const elegir = el('select', 'cat-drop-add');
          elegir.setAttribute('aria-label', `Agregar una categoría a ${evento.title}`);
          elegir.append(new Option('Agregar categoría…', ''));
          for (const c of libres) elegir.append(new Option(c.name || 'Sin nombre', c.id));
          elegir.addEventListener('change', () => {
            if (elegir.value) asignarAEvento(elegir.value, evento.id);
          });
          pie.append(elegir);
        }
        caja.append(cabeza, fichas, vacio, pie);
        tableroGrid.append(caja);
      }
    }

    // Al escribir el nombre no se redibuja todo: solo la fila de la lista.
    function refrescarItem(cat) {
      const item = lista.querySelector(`[data-id="${CSS.escape(cat.id)}"]`);
      if (!item) return;
      item.className = `cat-item cat-c-${cat.color}`;
      item.querySelector('.cat-item-name').textContent = cat.name || 'Sin nombre';
      item.querySelector('.cat-item-meta').textContent = metaCategoria(cat);
    }

    // --- Editor --------------------------------------------------------
    function render() {
      // Sin categorias cargadas no se puede crear nada: no se guardaria.
      document.getElementById('cat-nueva-btn').disabled = !store.disponible;
      const hay = store.categorias.length > 0;
      inicio.hidden = hay;
      layout.hidden = !hay;
      // Mientras la galeria esta a la vista, el boton abriria lo mismo.
      botonPlantilla.hidden = !hay;
      renderTablero();
      if (!hay) {
        seleccion = null;
        editor.textContent = '';
        return;
      }
      if (!store.categoria(seleccion)) seleccion = store.categorias[0].id;
      renderLista();
      renderEditor();
    }

    function renderEditor() {
      const cat = store.categoria(seleccion);
      editor.textContent = '';
      editor.className = `cat-editor cat-c-${cat.color}`;
      editor.append(tarjetaCabecera(cat), tarjetaSubcategorias(cat), tarjetaEventos(cat));
    }

    function tarjetaCabecera(cat) {
      const card = el('div', 'cat-card cat-card--head');

      // Sin selector de color: cada categoria recibe uno solo al crearse (el
      // menos usado). Eran ocho circulos encima del nombre para una decision
      // que casi nadie necesita tomar.
      const top = el('div', 'cat-head-top');
      const acciones = el('div', 'cat-head-actions');
      const subir = botonIcono('arriba', 'Mover arriba en la lista');
      const bajar = botonIcono('abajo', 'Mover abajo en la lista');
      const indice = store.categorias.indexOf(cat);
      subir.disabled = indice === 0;
      bajar.disabled = indice === store.categorias.length - 1;
      subir.addEventListener('click', () => { store.moverCategoria(cat.id, indice - 1); render(); });
      bajar.addEventListener('click', () => { store.moverCategoria(cat.id, indice + 1); render(); });

      const duplicar = el('button', 'btn btn-ghost btn-sm');
      duplicar.type = 'button';
      duplicar.append('Duplicar');
      duplicar.addEventListener('click', () => {
        try {
          const copia = store.duplicarCategoria(cat.id);
          seleccion = copia.id;
          render();
          toast(`Se creó "${copia.name}".`);
        } catch (err) {
          toast(err.message);
        }
      });

      const borrar = el('button', 'btn btn-ghost btn-sm btn-ghost--danger');
      borrar.type = 'button';
      borrar.append('Eliminar');
      borrar.addEventListener('click', () => {
        const respaldo = store.borrarCategoria(cat.id);
        render();
        toast(`Se eliminó "${cat.name || 'Sin nombre'}".`, () => {
          store.restaurarCategoria(respaldo);
          seleccion = respaldo.categoria.id;
          render();
        });
      });
      acciones.append(subir, bajar, duplicar, borrar);
      top.append(acciones);

      const nombreLabel = el('label', 'visually-hidden', 'Nombre de la categoría');
      nombreLabel.htmlFor = 'cat-nombre';
      const nombre = el('input', 'cat-nombre-input');
      nombre.id = 'cat-nombre';
      nombre.maxLength = 80;
      nombre.placeholder = 'Nombre: Open, 10K, MTB rally...';
      nombre.value = cat.name;
      const guardarNombre = retrasar(() => {
        store.editarCategoria(cat.id, { name: nombre.value });
        refrescarItem(store.categoria(cat.id));
      }, 150);
      nombre.addEventListener('input', guardarNombre);

      const descLabel = el('label', 'visually-hidden', 'Descripción de la categoría');
      descLabel.htmlFor = 'cat-desc';
      const desc = el('input', 'cat-desc-input');
      desc.id = 'cat-desc';
      desc.maxLength = 300;
      desc.placeholder = 'Descripción corta (opcional): distancia, recorrido, reglas...';
      desc.value = cat.description;
      desc.addEventListener('input', retrasar(() => store.editarCategoria(cat.id, { description: desc.value })));

      // Modalidad: individual, parejas o equipos de N.
      const modalidad = el('div', 'cat-modalidad');
      modalidad.append(el('span', 'cat-label', 'Modalidad'));
      const grupo = el('div', 'segmented');
      grupo.setAttribute('role', 'radiogroup');
      grupo.setAttribute('aria-label', 'Modalidad');
      const integrantes = el('label', 'cat-team');
      const nIntegrantes = el('input');
      nIntegrantes.type = 'number';
      nIntegrantes.min = '2';
      nIntegrantes.max = '50';
      nIntegrantes.value = String(cat.team_size);
      nIntegrantes.setAttribute('aria-label', 'Integrantes por equipo');
      integrantes.append('de', nIntegrantes, 'integrantes');
      integrantes.hidden = cat.mode !== 'equipos';
      nIntegrantes.addEventListener('input', retrasar(() => store.editarCategoria(cat.id, { team_size: nIntegrantes.value })));

      for (const [valor, etiqueta] of Object.entries(store.MODALIDADES)) {
        const b = el('button', 'segmented-opt', etiqueta);
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(cat.mode === valor));
        b.addEventListener('click', () => {
          if (store.categoria(cat.id).mode === valor) return;
          store.editarCategoria(cat.id, { mode: valor }, 'estructura');
          // Se redibuja: la columna de cupo de las subcategorias cambia de
          // nombre (personas, parejas o equipos) y aparece o no la ayuda.
          renderEditor();
          refrescarItem(store.categoria(cat.id));
          if (valor === 'equipos') document.querySelector('.cat-team input')?.focus();
        });
        grupo.append(b);
      }
      modalidad.append(grupo, integrantes);

      // Composicion (opcional): "3 hombres y 2 mujeres". Se cumple al entrar al
      // equipo (D81): no entra un cuarto hombre ni una tercera mujer.
      const composicion = el('div', 'cat-composicion');
      composicion.hidden = cat.mode === 'individual';
      composicion.append(el('span', 'cat-label', 'Composición'));
      const campos = el('div', 'cat-composicion-campos');
      const numero = (valor, etiqueta) => {
        const input = el('input');
        input.type = 'number';
        input.min = '0';
        input.max = '50';
        input.inputMode = 'numeric';
        input.placeholder = '—';
        input.value = valor === null ? '' : String(valor);
        input.setAttribute('aria-label', etiqueta);
        return input;
      };
      const hombres = numero(cat.men, 'Hombres por equipo');
      const mujeres = numero(cat.women, 'Mujeres por equipo');
      const guardarComposicion = retrasar(() => store.editarCategoria(cat.id, { men: hombres.value, women: mujeres.value }));
      hombres.addEventListener('input', guardarComposicion);
      mujeres.addEventListener('input', guardarComposicion);
      campos.append(hombres, el('span', '', 'hombres y'), mujeres, el('span', '', 'mujeres'));
      composicion.append(campos, el('p', 'cat-card-sub cat-composicion-hint',
        'Opcional. Se cumple: la web no deja entrar a más hombres o mujeres de los que dice aquí. Quien marcó «Otro» o «Prefiero no decir» en su género solo entra si sobra un puesto.'));

      card.append(top, nombreLabel, nombre, descLabel, desc, modalidad, composicion);
      // Lo que cambia para quien se inscribe: en equipos y parejas, la sala.
      if (cat.mode !== 'individual') {
        card.append(el('p', 'cat-card-sub cat-mode-hint', cat.mode === 'parejas'
          ? 'Uno crea la pareja, le pone el nombre y paga las dos inscripciones; el otro pide entrar con el código y el primero lo acepta.'
          : 'El capitán crea el equipo, le pone el nombre y paga el equipo completo; sus compañeros piden entrar con el código y él los acepta. El cupo cuenta equipos.'));
      }
      return card;
    }

    // --- Subcategorias ---------------------------------------------------
    function tarjetaSubcategorias(cat) {
      const card = el('div', 'cat-card');
      const head = el('div', 'cat-card-head');
      const titulo = el('h3', '', 'Subcategorías ');
      const contador = el('span', 'cat-count', String(cat.subcategories.length));
      titulo.append(contador);
      const cupoTotal = el('p', 'cat-card-sub');
      head.append(titulo, cupoTotal);

      const filas = el('div', 'sub-table');
      filas.setAttribute('role', 'list');
      const vacio = el('div', 'sub-empty');
      vacio.append(
        el('strong', '', 'Sin subcategorías: quien se inscribe elige esta categoría tal cual.'),
        el('span', '', 'Agrégalas si quieres dividirla por rama, edad o nivel: escribe la primera abajo o genera varias de una vez.')
      );

      function actualizarTotales() {
        const actual = store.categoria(cat.id);
        contador.textContent = String(actual.subcategories.length);
        const conCupo = actual.subcategories.filter((s) => s.capacity);
        const total = conCupo.reduce((n, s) => n + s.capacity, 0);
        cupoTotal.textContent = conCupo.length
          ? `Cupo total: ${total}${conCupo.length < actual.subcategories.length ? ' (algunas sin límite)' : ''}`
          : 'Sin límite de cupo por subcategoría';
        refrescarItem(actual);
      }

      function pintarFilas(enfocar) {
        const actual = store.categoria(cat.id);
        filas.textContent = '';
        filas.hidden = actual.subcategories.length === 0;
        vacio.hidden = actual.subcategories.length > 0;
        if (actual.subcategories.length) {
          const cabecera = el('div', 'sub-row sub-row--head');
          cabecera.setAttribute('aria-hidden', 'true');
          // En equipos y parejas el cupo cuenta equipos o parejas, no personas.
          const cupo = { individual: 'Cupo', parejas: 'Cupo (parejas)', equipos: 'Cupo (equipos)' }[actual.mode] || 'Cupo';
          for (const t of ['', 'Nombre', 'Rama', 'Edad', cupo, '']) cabecera.append(el('span', '', t));
          filas.append(cabecera);
        }
        actual.subcategories.forEach((s, i) => filas.append(filaSub(actual, s, i)));
        actualizarTotales();
        if (enfocar) {
          const objetivo = filas.querySelector(`[data-sub="${CSS.escape(enfocar.id)}"] ${enfocar.selector || '.sub-nombre'}`);
          if (objetivo) objetivo.focus();
        }
      }

      function filaSub(actual, s, i) {
        const fila = el('div', 'sub-row');
        fila.setAttribute('role', 'listitem');
        fila.dataset.sub = s.id;

        const agarrar = el('span', 'sub-handle');
        agarrar.title = 'Arrastra para ordenar';
        agarrar.append(icono('agarrar'));
        agarrar.setAttribute('aria-hidden', 'true');

        const nombre = el('input', 'sub-nombre');
        nombre.value = s.name;
        nombre.maxLength = 80;
        nombre.placeholder = 'Sin nombre';
        nombre.setAttribute('aria-label', `Nombre de la subcategoría ${i + 1}`);
        nombre.addEventListener('input', retrasar(() => store.editarSub(actual.id, s.id, { name: nombre.value })));
        // Enter en el nombre salta al campo de agregar: se arma la lista de
        // corrido sin tocar el raton.
        nombre.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            nuevaInput.focus();
          }
        });

        const rama = el('select', 'sub-rama');
        rama.setAttribute('aria-label', 'Rama');
        for (const [valor, etiqueta] of Object.entries(store.RAMAS)) {
          const opt = el('option', '', etiqueta);
          opt.value = valor;
          if (valor === s.branch) opt.selected = true;
          rama.append(opt);
        }
        rama.addEventListener('change', () => store.editarSub(actual.id, s.id, { branch: rama.value }));

        const edad = el('div', 'sub-edad');
        const min = el('input');
        const max = el('input');
        for (const [input, valor, etiqueta, ph] of [[min, s.age_min, 'Edad mínima', 'Desde'], [max, s.age_max, 'Edad máxima', 'Hasta']]) {
          input.type = 'number';
          input.min = '0';
          input.max = '120';
          input.inputMode = 'numeric';
          input.placeholder = ph;
          input.value = valor === null ? '' : String(valor);
          input.setAttribute('aria-label', etiqueta);
        }
        function revisarEdad() {
          const a = min.value === '' ? null : Number(min.value);
          const b = max.value === '' ? null : Number(max.value);
          const mal = a !== null && b !== null && a > b;
          edad.classList.toggle('is-invalid', mal);
          edad.title = mal ? 'La edad mínima es mayor que la máxima' : '';
        }
        const guardarEdad = retrasar(() => store.editarSub(actual.id, s.id, { age_min: min.value, age_max: max.value }));
        for (const input of [min, max]) {
          input.addEventListener('input', () => { revisarEdad(); guardarEdad(); });
        }
        revisarEdad();
        edad.append(el('span', 'sub-edad-label', 'Edad'), min, el('span', 'sub-edad-sep', '–'), max);

        const cupo = el('input', 'sub-cupo');
        cupo.type = 'number';
        cupo.min = '1';
        cupo.inputMode = 'numeric';
        cupo.placeholder = 'Sin límite';
        cupo.value = s.capacity === null ? '' : String(s.capacity);
        cupo.setAttribute('aria-label', 'Cupo');
        cupo.addEventListener('input', retrasar(() => {
          store.editarSub(actual.id, s.id, { capacity: cupo.value });
          actualizarTotales();
        }));

        const acciones = el('div', 'sub-acciones');
        const subir = botonIcono('arriba', 'Subir');
        const bajar = botonIcono('abajo', 'Bajar');
        const borrar = botonIcono('borrar', 'Eliminar subcategoría', 'icon-btn--danger');
        subir.disabled = i === 0;
        bajar.disabled = i === actual.subcategories.length - 1;
        subir.addEventListener('click', () => { store.moverSub(actual.id, s.id, i - 1); pintarFilas({ id: s.id, selector: '.icon-btn' }); });
        bajar.addEventListener('click', () => { store.moverSub(actual.id, s.id, i + 1); pintarFilas({ id: s.id, selector: '.icon-btn:nth-child(2)' }); });
        borrar.addEventListener('click', () => {
          const respaldo = store.borrarSub(actual.id, s.id);
          pintarFilas();
          toast(`Se eliminó "${s.name || 'Sin nombre'}".`, () => {
            store.restaurarSub(respaldo);
            seleccion = actual.id;
            render();
          });
        });
        acciones.append(subir, bajar, borrar);

        fila.append(agarrar, nombre, rama, edad, cupo, acciones);
        activarArrastre(fila, actual, s);
        return fila;
      }

      // Arrastrar para ordenar, con mouse o con el dedo. Solo desde el agarre,
      // para no robarle la seleccion de texto a los campos. Las flechas hacen
      // lo mismo con teclado.
      function activarArrastre(fila, actual, s) {
        const marcas = () => {
          for (const f of filas.querySelectorAll('.is-drop-antes, .is-drop-despues')) f.classList.remove('is-drop-antes', 'is-drop-despues');
        };
        const mitadDeArriba = (otra, y) => {
          const caja = otra.getBoundingClientRect();
          return y < caja.top + caja.height / 2;
        };
        arrastrar(fila.querySelector('.sub-handle'), {
          etiqueta: () => store.categoria(actual.id).subcategories.find((x) => x.id === s.id)?.name || 'Sin nombre',
          clase: `cat-c-${actual.color}`,
          alEmpezar: () => fila.classList.add('is-dragging'),
          alMover(x, y) {
            marcas();
            const otra = debajo(x, y, '.sub-row[data-sub]');
            if (otra && otra !== fila && filas.contains(otra)) otra.classList.add(mitadDeArriba(otra, y) ? 'is-drop-antes' : 'is-drop-despues');
          },
          alSoltar(x, y) {
            const otra = debajo(x, y, '.sub-row[data-sub]');
            if (!otra || otra === fila || !filas.contains(otra)) return;
            const subs = store.categoria(actual.id).subcategories;
            const desde = subs.findIndex((x2) => x2.id === s.id);
            let destino = subs.findIndex((x2) => x2.id === otra.dataset.sub) + (mitadDeArriba(otra, y) ? 0 : 1);
            if (desde < destino) destino -= 1;
            store.moverSub(actual.id, s.id, destino);
            pintarFilas();
          },
          alTerminar() {
            fila.classList.remove('is-dragging');
            marcas();
          },
        });
      }

      // Agregar de a una: Enter agrega y deja el cursor listo para la siguiente.
      const agregar = el('form', 'sub-add');
      const nuevaLabel = el('label', 'visually-hidden', 'Nueva subcategoría');
      nuevaLabel.htmlFor = 'sub-nueva';
      const nuevaInput = el('input');
      nuevaInput.id = 'sub-nueva';
      nuevaInput.maxLength = 80;
      nuevaInput.placeholder = 'Nueva subcategoría, ej: Libre femenina';
      nuevaInput.autocomplete = 'off';
      const nuevaBtn = el('button', 'btn btn-secondary');
      nuevaBtn.type = 'submit';
      nuevaBtn.append('Agregar');
      agregar.append(nuevaLabel, nuevaInput, nuevaBtn);
      agregar.addEventListener('submit', (e) => {
        e.preventDefault();
        const nombre = nuevaInput.value.trim();
        if (!nombre) {
          nuevaInput.focus();
          return;
        }
        // Si el nombre trae la rama, se marca sola: "Libre femenina" -> femenina.
        const branch = /\bmixt[oa]s?\b/i.test(nombre) ? 'mixta'
          : /\b(femenin[oa]s?|mujeres|damas)\b/i.test(nombre) ? 'femenina'
            : /\b(masculin[oa]s?|hombres|varones)\b/i.test(nombre) ? 'masculina' : 'abierta';
        try {
          store.agregarSubs(cat.id, [{ name: nombre, branch }]);
          nuevaInput.value = '';
          pintarFilas();
          nuevaInput.focus();
        } catch (err) {
          toast(err.message);
        }
      });

      card.append(head, filas, vacio, agregar, generadorRapido(cat, pintarFilas));
      pintarFilas();
      return card;
    }

    // Cruza ramas con grupos de edad o niveles y crea todas de una vez.
    function generadorRapido(cat, pintarFilas) {
      const det = el('details', 'sub-gen');
      det.open = generador.abierto;
      det.addEventListener('toggle', () => { generador.abierto = det.open; });
      const summary = el('summary');
      summary.append(el('span', '', 'Generar varias de una vez'));
      const cuerpo = el('div', 'sub-gen-body');

      const paso1 = el('div', 'gen-paso');
      paso1.append(el('span', 'cat-label', '1. Ramas'));
      const ramas = el('div', 'check-chips');
      for (const valor of ['femenina', 'masculina', 'mixta']) {
        const chip = el('button', 'chip chip--sm', store.RAMAS[valor]);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(generador.ramas.has(valor)));
        chip.addEventListener('click', () => {
          if (generador.ramas.has(valor)) generador.ramas.delete(valor);
          else generador.ramas.add(valor);
          chip.setAttribute('aria-pressed', String(generador.ramas.has(valor)));
          previsualizar();
        });
        ramas.append(chip);
      }
      paso1.append(ramas, el('p', 'field-hint', 'Sin ninguna marcada, cada grupo queda como rama abierta.'));

      const paso2 = el('div', 'gen-paso');
      const gruposLabel = el('label', 'cat-label', '2. Grupos de edad o niveles');
      gruposLabel.htmlFor = 'gen-grupos';
      const grupos = el('input', 'gen-input');
      grupos.id = 'gen-grupos';
      grupos.placeholder = '18-29, 30-39, 40-49, 50+';
      grupos.value = generador.grupos;
      grupos.autocomplete = 'off';
      grupos.addEventListener('input', () => {
        generador.grupos = grupos.value;
        previsualizar();
      });
      const atajos = el('div', 'gen-atajos');
      atajos.append(el('span', '', 'Atajos:'));
      for (const [etiqueta, valor] of ATAJOS) {
        const b = el('button', 'link-btn', etiqueta);
        b.type = 'button';
        b.addEventListener('click', () => {
          grupos.value = valor;
          generador.grupos = valor;
          previsualizar();
        });
        atajos.append(b);
      }
      paso2.append(
        gruposLabel,
        grupos,
        atajos,
        el('p', 'field-hint', 'Separa con comas. Un rango como 18-29, 40+ o Sub-23 se guarda como edad; cualquier otra palabra queda como nombre.')
      );

      const vista = el('div', 'gen-preview');
      const vistaTitulo = el('p', 'gen-preview-title');
      const chips = el('ul', 'gen-chips');
      const crear = el('button', 'btn btn-primary btn-sm');
      crear.type = 'button';
      vista.append(vistaTitulo, chips, crear);

      let propuestas = [];
      function previsualizar() {
        propuestas = store.generar({ grupos: generador.grupos, ramas: [...generador.ramas] });
        chips.textContent = '';
        for (const p of propuestas.slice(0, 24)) {
          const li = el('li', `gen-chip gen-chip--${p.branch}`, p.name);
          const detalle = store.resumenSub(p);
          if (detalle) li.title = detalle;
          chips.append(li);
        }
        if (propuestas.length > 24) chips.append(el('li', 'gen-chip gen-chip--mas', `y ${propuestas.length - 24} más`));
        vistaTitulo.textContent = propuestas.length
          ? `Se van a crear ${plural(propuestas.length, 'subcategoría', 'subcategorías')}:`
          : 'Marca al menos una rama o escribe un grupo para ver lo que se va a crear.';
        crear.textContent = propuestas.length ? `Agregar ${propuestas.length === 1 ? 'esta' : `estas ${propuestas.length}`}` : 'Agregar';
        crear.disabled = propuestas.length === 0;
      }
      crear.addEventListener('click', () => {
        try {
          const nuevas = store.agregarSubs(cat.id, propuestas);
          pintarFilas();
          toast(`Se agregaron ${plural(nuevas.length, 'subcategoría', 'subcategorías')}.`, () => {
            for (const s of nuevas) store.borrarSub(cat.id, s.id);
            seleccion = cat.id;
            render();
          });
        } catch (err) {
          toast(err.message);
        }
      });
      previsualizar();

      cuerpo.append(paso1, paso2, vista);
      det.append(summary, cuerpo);
      return det;
    }

    // --- Eventos que usan la categoria ----------------------------------
    function tarjetaEventos(cat) {
      const card = el('div', 'cat-card');
      const head = el('div', 'cat-card-head');
      head.append(el('h3', '', 'Eventos donde se compite'));
      card.append(head);

      const vivos = eventos().filter((e) => e.status !== 'cancelled');
      if (!vivos.length) {
        card.append(el('p', 'cat-card-sub', 'Cuando publiques un evento podrás asignarle esta categoría desde aquí.'));
        return card;
      }
      card.append(el('p', 'cat-card-sub', 'Marca los eventos que la usan: quien se inscribe a ellos la elige en el formulario. También puedes asignarla desde la tabla de Mis eventos.'));

      const ahora = new Date();
      const chips = el('div', 'check-chips');
      for (const evento of vivos) {
        const label = el('label', 'check-chip');
        if (new Date(evento.starts_at) < ahora) label.classList.add('check-chip--pasado');
        const input = el('input');
        input.type = 'checkbox';
        input.checked = store.categoriasDeEvento(evento.id).some((c) => c.id === cat.id);
        input.addEventListener('change', () => {
          store.alternarEvento(cat.id, evento.id, input.checked);
          refrescarItem(store.categoria(cat.id));
          renderTablero();
        });
        const textos = el('span', 'check-chip-text');
        textos.append(el('span', 'check-chip-title', evento.title), el('span', 'check-chip-sub', formatDayMonth(evento.starts_at)));
        label.append(input, textos);
        chips.append(label);
      }
      card.append(chips);
      return card;
    }

    // --- Guardado ----------------------------------------------------------
    // Todo se guarda solo en el servidor. Esta linea dice en que va: antes
    // decia "Guardado en este navegador" y habia que descargar una copia para
    // no perder nada. data-estado sirve para esperar el guardado (pruebas).
    function marcarGuardado() {
      const estado = store.estadoGuardado;
      guardado.dataset.estado = estado;
      guardado.classList.toggle('is-error', estado === 'error' || !store.disponible);
      guardado.textContent = '';
      if (!store.disponible) {
        guardado.append(el('span', '', 'No se pudieron cargar tus categorías. Recarga la página para editarlas.'));
        return;
      }
      if (estado === 'error') {
        const reintentar = el('button', 'link-btn', 'Reintentar');
        reintentar.type = 'button';
        reintentar.addEventListener('click', () => store.reintentar());
        guardado.append(el('span', '', `No se pudo guardar: ${store.errorGuardado} `), reintentar);
        return;
      }
      if (estado === 'pendiente' || estado === 'guardando') {
        guardado.append(el('span', '', 'Guardando…'));
        return;
      }
      const texto = el('span', '', 'Todo guardado');
      if (store.actualizado) {
        const hora = new Date(store.actualizado).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: ZONA });
        texto.append(el('span', 'cat-guardado-hora', `Último cambio: ${hora}`));
      }
      guardado.append(texto);
    }

    store.alGuardar(marcarGuardado);
    store.alCambiar((motivo) => {
      // Cambios que llegan de afuera del editor: la tabla de eventos o el
      // formulario de nuevo evento.
      if (motivo === 'externo' || (motivo === 'asignacion' && panel.hidden) || (motivo === 'estructura' && panel.hidden)) render();
    });

    marcarGuardado();
    render();

    return {
      render,
      seleccionar(id) {
        if (store.categoria(id)) seleccion = id;
        render();
      },
    };
  };
})();
