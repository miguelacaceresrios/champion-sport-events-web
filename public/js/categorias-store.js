// Categorias y subcategorias de competencia que arma cada organizador.
//
// Viven en el servidor (GET y PUT /api/organizer/categories), una copia por
// organizador, y quien se inscribe a un evento elige una de las que tiene
// asignadas. Antes vivian en el navegador: otro equipo no las tenia y los
// participantes nunca las veian. Lo que haya quedado en el navegador de esa
// epoca se sube solo la primera vez (ver crear()).
//
// Forma de los datos (la misma que valida server/utils/categories.js; si se
// cambia un tope aqui, cambiarlo alla):
//   {
//     version: 1,
//     categories: [{
//       id, name, description, color, mode, team_size,
//       men, women,   (regla opcional de composicion del equipo o la pareja)
//       subcategories: [{ id, name, branch, age_min, age_max, capacity }]
//     }],
//     assignments: { "<id de evento>": ["<id de categoria>", ...] },
//     updated_at
//   }
//
// Una categoria sin subcategorias se elige entera ("Open"); con
// subcategorias, se elige una de ellas ("Libre femenina").
//
// Todo se expone en un solo global: los scripts del panel comparten ambito y
// un const repetido rompe el archivo entero (ver admin.js).
(function () {
  const VERSION = 1;

  // Topes de cordura, los mismos del servidor.
  const MAX_CATEGORIAS = 80;
  const MAX_SUBCATEGORIAS = 120;
  const MAX_NOMBRE = 80;
  const MAX_DESCRIPCION = 300;

  const COLORES = ['azul', 'verde', 'ambar', 'rojo', 'morado', 'turquesa', 'rosa', 'gris'];
  const RAMAS = { abierta: 'Abierta', femenina: 'Femenina', masculina: 'Masculina', mixta: 'Mixta' };
  const MODALIDADES = { individual: 'Individual', parejas: 'Parejas', equipos: 'Equipos' };

  function nuevoId(prefijo) {
    return `${prefijo}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function texto(valor, max) {
    return typeof valor === 'string' ? valor.trim().slice(0, max) : '';
  }

  // Entero en rango o null. Un campo vacio es "sin limite", no cero.
  function entero(valor, min, max) {
    if (valor === '' || valor === null || valor === undefined) return null;
    const n = Number(valor);
    if (!Number.isInteger(n) || n < min || n > max) return null;
    return n;
  }

  function limpiarSub(sub) {
    const s = sub && typeof sub === 'object' ? sub : {};
    return {
      id: typeof s.id === 'string' && s.id ? s.id.slice(0, 40) : nuevoId('sub'),
      name: texto(s.name, MAX_NOMBRE),
      branch: Object.hasOwn(RAMAS, s.branch) ? s.branch : 'abierta',
      age_min: entero(s.age_min, 0, 120),
      age_max: entero(s.age_max, 0, 120),
      capacity: entero(s.capacity, 1, 100000),
    };
  }

  function limpiarCategoria(cat, indice = 0) {
    const c = cat && typeof cat === 'object' ? cat : {};
    const subs = Array.isArray(c.subcategories) ? c.subcategories.slice(0, MAX_SUBCATEGORIAS) : [];
    return {
      id: typeof c.id === 'string' && c.id ? c.id.slice(0, 40) : nuevoId('cat'),
      name: texto(c.name, MAX_NOMBRE),
      description: texto(c.description, MAX_DESCRIPCION),
      color: COLORES.includes(c.color) ? c.color : COLORES[indice % COLORES.length],
      mode: Object.hasOwn(MODALIDADES, c.mode) ? c.mode : 'individual',
      team_size: entero(c.team_size, 2, 50) || 4,
      men: entero(c.men, 0, 50),
      women: entero(c.women, 0, 50),
      subcategories: subs.map(limpiarSub),
    };
  }

  // Lo que llegue del servidor o del navegador se trata como no confiable:
  // se reconstruye campo por campo y lo que no encaja se descarta.
  function normalizar(datos) {
    const d = datos && typeof datos === 'object' ? datos : {};
    const categories = (Array.isArray(d.categories) ? d.categories : [])
      .slice(0, MAX_CATEGORIAS)
      .map(limpiarCategoria);
    const ids = new Set(categories.map((c) => c.id));
    const assignments = {};
    if (d.assignments && typeof d.assignments === 'object') {
      for (const [evento, lista] of Object.entries(d.assignments)) {
        if (!/^\d+$/.test(evento) || !Array.isArray(lista)) continue;
        const validos = [...new Set(lista.filter((id) => ids.has(id)))];
        if (validos.length) assignments[evento] = validos;
      }
    }
    return { version: VERSION, categories, assignments, updated_at: typeof d.updated_at === 'string' ? d.updated_at : null };
  }

  // --- Plantillas --------------------------------------------------------
  // Puntos de partida, no reglas: todo se puede renombrar y borrar despues.
  function sub(name, branch = 'abierta', ageMin = null, ageMax = null) {
    return { name, branch, age_min: ageMin, age_max: ageMax, capacity: null };
  }
  function porRama(grupo, ageMin, ageMax) {
    return [sub(`${grupo} femenina`, 'femenina', ageMin, ageMax), sub(`${grupo} masculina`, 'masculina', ageMin, ageMax)];
  }

  const PLANTILLAS = [
    {
      // Lo mas simple: una sola categoria para todos, por equipos y sin
      // subcategorias. Es la de 12 Horas Running.
      id: 'open',
      name: 'Open por equipos',
      hint: 'Una sola categoría para todos, por equipos',
      build: () => ({
        name: 'Open',
        description: 'Equipos mixtos',
        mode: 'equipos',
        team_size: 5,
        subcategories: [],
      }),
    },
    {
      id: 'ruta',
      name: 'Carrera de ruta',
      hint: 'Juvenil, libre, master y veteranos por rama',
      build: () => ({
        name: 'Carrera 10K',
        description: 'Recorrido urbano de 10 km',
        mode: 'individual',
        subcategories: [
          ...porRama('Juvenil', 15, 17),
          ...porRama('Libre', 18, 39),
          ...porRama('Master', 40, 49),
          ...porRama('Veteranos', 50, null),
        ],
      }),
    },
    {
      id: 'trail',
      name: 'Trail running',
      hint: 'Distancia corta y larga, libre y master',
      build: () => ({
        name: 'Trail 21K',
        description: 'Montaña, con desnivel positivo',
        mode: 'individual',
        subcategories: [...porRama('Libre', 18, 39), ...porRama('Master', 40, null)],
      }),
    },
    {
      id: 'ciclismo',
      name: 'Ciclismo / MTB',
      hint: 'Élite, sub-23 y master A, B y C',
      build: () => ({
        name: 'MTB rally',
        description: '',
        mode: 'individual',
        subcategories: [
          sub('Élite', 'masculina', 23, 29),
          sub('Sub-23', 'masculina', 19, 22),
          sub('Master A', 'masculina', 30, 39),
          sub('Master B', 'masculina', 40, 49),
          sub('Master C', 'masculina', 50, null),
          sub('Damas', 'femenina', 18, null),
        ],
      }),
    },
    {
      id: 'funcional',
      name: 'CrossFit / Funcional',
      hint: 'Principiante, intermedio y RX por rama',
      build: () => ({
        name: 'Competencia individual',
        description: '',
        mode: 'individual',
        subcategories: [...porRama('Principiante'), ...porRama('Intermedio'), ...porRama('RX')],
      }),
    },
    {
      id: 'equipos',
      name: 'Por equipos',
      hint: 'Equipos mixtos de 4, scaled y RX',
      build: () => ({
        name: 'Equipos 2+2',
        description: 'Dos mujeres y dos hombres por equipo',
        mode: 'equipos',
        team_size: 4,
        subcategories: [sub('Scaled', 'mixta'), sub('RX', 'mixta')],
      }),
    },
    {
      id: 'relevos',
      name: 'Relevos',
      hint: 'Postas de 4 en tres ramas',
      build: () => ({
        name: 'Relevos 4x5K',
        description: '',
        mode: 'equipos',
        team_size: 4,
        subcategories: [sub('Femenino', 'femenina'), sub('Masculino', 'masculina'), sub('Mixto', 'mixta')],
      }),
    },
    {
      id: 'infantil',
      name: 'Infantil',
      hint: 'Por edades, de 4 a 15 años',
      build: () => ({
        name: 'Carrera infantil',
        description: '',
        mode: 'individual',
        subcategories: [sub('Pre-infantil', 'abierta', 4, 6), sub('Infantil A', 'abierta', 7, 9), sub('Infantil B', 'abierta', 10, 12), sub('Prejuvenil', 'abierta', 13, 15)],
      }),
    },
  ];

  // --- Generador rapido --------------------------------------------------
  // "18-29, 30-39, 40+" o "Principiante, RX" cruzado con las ramas marcadas.
  // Cada grupo puede ser un rango de edad, "40+", "Sub-23" o un nombre libre.
  function leerGrupo(crudo) {
    const t = crudo.trim().replace(/\s+/g, ' ');
    if (!t) return null;
    let m = t.match(/^(\d{1,3})\s*(?:-|–|a|al)\s*(\d{1,3})(?:\s*años)?$/i);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
      return { label: `${a}–${b}`, age_min: a, age_max: b, esEdad: true };
    }
    m = t.match(/^(\d{1,3})\s*(?:\+|o más|y más)(?:\s*años)?$/i);
    if (m) return { label: `${Number(m[1])}+`, age_min: Number(m[1]), age_max: null, esEdad: true };
    m = t.match(/^sub\s*-?\s*(\d{1,3})$/i);
    if (m) return { label: `Sub-${Number(m[1])}`, age_min: null, age_max: Number(m[1]) - 1, esEdad: false };
    return { label: t.slice(0, MAX_NOMBRE), age_min: null, age_max: null, esEdad: false };
  }

  function generar({ grupos = '', ramas = [] }) {
    const lista = grupos.split(/[,;\n]/).map(leerGrupo).filter(Boolean);
    const conRama = ramas.filter((r) => Object.hasOwn(RAMAS, r) && r !== 'abierta');
    const salida = [];
    if (!lista.length) {
      for (const r of conRama) salida.push(sub(RAMAS[r], r));
      return salida;
    }
    for (const g of lista) {
      if (!conRama.length) {
        salida.push(sub(g.esEdad ? `${g.label} años` : g.label, 'abierta', g.age_min, g.age_max));
        continue;
      }
      for (const r of conRama) {
        const rama = RAMAS[r];
        salida.push(sub(g.esEdad ? `${rama} ${g.label}` : `${g.label} ${rama.toLowerCase()}`, r, g.age_min, g.age_max));
      }
    }
    return salida.slice(0, MAX_SUBCATEGORIAS);
  }

  // "Femenina · 18–29 años · 50 cupos": la subcategoria en una linea.
  function resumenSub(s) {
    const partes = [];
    if (s.branch !== 'abierta') partes.push(RAMAS[s.branch]);
    if (s.age_min !== null && s.age_max !== null) partes.push(`${s.age_min}–${s.age_max} años`);
    else if (s.age_min !== null) partes.push(`${s.age_min}+ años`);
    else if (s.age_max !== null) partes.push(`hasta ${s.age_max} años`);
    if (s.capacity) partes.push(`${s.capacity} cupos`);
    return partes.join(' · ');
  }

  // "Equipos de 5", "Parejas" o "Individual".
  function modalidadTexto(cat) {
    if (cat.mode === 'equipos') return `Equipos de ${cat.team_size}`;
    return MODALIDADES[cat.mode] || 'Individual';
  }

  // --- Almacen -----------------------------------------------------------
  // Cada cambio se guarda solo, medio segundo despues del ultimo: escribir un
  // nombre no manda una peticion por tecla.
  const ESPERA_MS = 500;
  const URL_API = 'api/organizer/categories';

  // soloLectura: si no se pudieron cargar, no se guarda nada. Guardar un
  // documento vacio borraria en el servidor todo lo que el organizador armo.
  function crearAlmacen(inicial, { soloLectura = false } = {}) {
    let estado = normalizar(inicial);
    let estadoGuardado = 'guardado'; // 'pendiente' | 'guardando' | 'error'
    let errorGuardado = '';
    let temporizador = null;
    let enVuelo = false;
    let otraVez = false;
    const oyentes = new Set();
    const oyentesGuardado = new Set();

    function avisarGuardado(nuevo, error = '') {
      estadoGuardado = nuevo;
      errorGuardado = error;
      for (const fn of oyentesGuardado) fn(nuevo);
    }

    // Una sola peticion a la vez, y siempre con lo ultimo: si llega un cambio
    // mientras se guarda, al terminar se manda otra.
    async function enviar() {
      clearTimeout(temporizador);
      temporizador = null;
      if (soloLectura) return false;
      if (enVuelo) {
        otraVez = true;
        return false;
      }
      enVuelo = true;
      otraVez = false;
      avisarGuardado('guardando');
      let ok = false;
      try {
        await apiRequest(URL_API, { method: 'PUT', body: { categories: estado } });
        ok = true;
        avisarGuardado(otraVez ? 'pendiente' : 'guardado');
      } catch (err) {
        avisarGuardado('error', err.message);
      } finally {
        enVuelo = false;
        if (otraVez) enviar();
      }
      return ok;
    }

    function guardar(motivo) {
      estado.updated_at = new Date().toISOString();
      for (const fn of oyentes) fn(motivo);
      if (soloLectura) return;
      avisarGuardado('pendiente');
      clearTimeout(temporizador);
      temporizador = setTimeout(enviar, ESPERA_MS);
    }

    // Si se cierra o se recarga la pagina con un cambio sin mandar, sale igual:
    // keepalive deja terminar la peticion aunque la pagina ya no exista.
    window.addEventListener('pagehide', () => {
      if (soloLectura || estadoGuardado === 'guardado') return;
      fetch(URL_API, {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories: estado }),
      }).catch(() => {});
    });

    // Con un guardado fallido, el navegador pregunta antes de salir.
    window.addEventListener('beforeunload', (e) => {
      if (estadoGuardado !== 'error') return;
      e.preventDefault();
      e.returnValue = '';
    });

    const categoria = (id) => estado.categories.find((c) => c.id === id) || null;

    const api = {
      COLORES,
      RAMAS,
      MODALIDADES,
      PLANTILLAS,
      MAX_SUBCATEGORIAS,
      generar,
      resumenSub,
      modalidadTexto,

      get categorias() { return estado.categories; },
      get actualizado() { return estado.updated_at; },
      get disponible() { return !soloLectura; },
      // 'guardado', 'pendiente', 'guardando' o 'error'.
      get estadoGuardado() { return estadoGuardado; },
      get errorGuardado() { return errorGuardado; },
      categoria,

      // motivo: 'estructura' cuando cambia algo que obliga a redibujar
      // (agregar, borrar, mover) y 'texto' cuando solo se escribio en un campo.
      alCambiar(fn) { oyentes.add(fn); return () => oyentes.delete(fn); },
      alGuardar(fn) { oyentesGuardado.add(fn); return () => oyentesGuardado.delete(fn); },
      reintentar: () => enviar(),

      agregarCategoria(datos = {}) {
        if (estado.categories.length >= MAX_CATEGORIAS) {
          throw new Error(`Puedes tener hasta ${MAX_CATEGORIAS} categorías.`);
        }
        const nueva = limpiarCategoria({ ...datos, id: undefined }, estado.categories.length);
        if (!datos.color) {
          // El color que menos se esta usando, para que dos vecinas no se confundan.
          const usos = COLORES.map((c) => estado.categories.filter((x) => x.color === c).length);
          nueva.color = COLORES[usos.indexOf(Math.min(...usos))];
        }
        nueva.subcategories = nueva.subcategories.map((s) => ({ ...s, id: nuevoId('sub') }));
        estado.categories.push(nueva);
        guardar('estructura');
        return nueva;
      },

      editarCategoria(id, cambios, motivo = 'texto') {
        const actual = categoria(id);
        if (!actual) return;
        const limpia = limpiarCategoria({ ...actual, ...cambios });
        Object.assign(actual, limpia, { id: actual.id, subcategories: actual.subcategories });
        guardar(motivo);
      },

      duplicarCategoria(id) {
        const original = categoria(id);
        if (!original) return null;
        const copia = api.agregarCategoria({
          ...original,
          color: undefined,
          name: `${original.name || 'Categoría'} (copia)`.slice(0, MAX_NOMBRE),
        });
        // agregarCategoria la deja al final; se mueve junto a la original.
        estado.categories.splice(estado.categories.indexOf(copia), 1);
        estado.categories.splice(estado.categories.indexOf(original) + 1, 0, copia);
        guardar('estructura');
        return copia;
      },

      // Devuelve lo necesario para deshacer.
      borrarCategoria(id) {
        const indice = estado.categories.findIndex((c) => c.id === id);
        if (indice === -1) return null;
        const [borrada] = estado.categories.splice(indice, 1);
        const eventos = [];
        for (const [evento, lista] of Object.entries(estado.assignments)) {
          if (!lista.includes(id)) continue;
          eventos.push(evento);
          estado.assignments[evento] = lista.filter((x) => x !== id);
          if (!estado.assignments[evento].length) delete estado.assignments[evento];
        }
        guardar('estructura');
        return { categoria: borrada, indice, eventos };
      },

      restaurarCategoria({ categoria: cat, indice, eventos }) {
        estado.categories.splice(Math.min(indice, estado.categories.length), 0, cat);
        for (const evento of eventos) {
          estado.assignments[evento] = [...(estado.assignments[evento] || []), cat.id];
        }
        guardar('estructura');
      },

      moverCategoria(id, destino) {
        const desde = estado.categories.findIndex((c) => c.id === id);
        if (desde === -1 || destino < 0 || destino >= estado.categories.length || destino === desde) return;
        const [cat] = estado.categories.splice(desde, 1);
        estado.categories.splice(destino, 0, cat);
        guardar('estructura');
      },

      agregarSubs(catId, lista) {
        const cat = categoria(catId);
        if (!cat) return [];
        const libres = MAX_SUBCATEGORIAS - cat.subcategories.length;
        if (libres <= 0) throw new Error(`Una categoría puede tener hasta ${MAX_SUBCATEGORIAS} subcategorías.`);
        const nuevas = lista.slice(0, libres).map((s) => limpiarSub({ ...s, id: undefined }));
        cat.subcategories.push(...nuevas);
        guardar('estructura');
        return nuevas;
      },

      editarSub(catId, subId, cambios) {
        const cat = categoria(catId);
        const actual = cat && cat.subcategories.find((s) => s.id === subId);
        if (!actual) return;
        Object.assign(actual, limpiarSub({ ...actual, ...cambios }), { id: actual.id });
        guardar('texto');
      },

      borrarSub(catId, subId) {
        const cat = categoria(catId);
        if (!cat) return null;
        const indice = cat.subcategories.findIndex((s) => s.id === subId);
        if (indice === -1) return null;
        const [borrada] = cat.subcategories.splice(indice, 1);
        guardar('estructura');
        return { catId, indice, sub: borrada };
      },

      restaurarSub({ catId, indice, sub: s }) {
        const cat = categoria(catId);
        if (!cat) return;
        cat.subcategories.splice(Math.min(indice, cat.subcategories.length), 0, s);
        guardar('estructura');
      },

      moverSub(catId, subId, destino) {
        const cat = categoria(catId);
        if (!cat) return;
        const desde = cat.subcategories.findIndex((s) => s.id === subId);
        if (desde === -1 || destino < 0 || destino >= cat.subcategories.length || destino === desde) return;
        const [s] = cat.subcategories.splice(desde, 1);
        cat.subcategories.splice(destino, 0, s);
        guardar('estructura');
      },

      // --- Asignacion a eventos ---
      categoriasDeEvento(eventoId) {
        return (estado.assignments[String(eventoId)] || []).map(categoria).filter(Boolean);
      },

      eventosDeCategoria(catId) {
        return Object.entries(estado.assignments)
          .filter(([, lista]) => lista.includes(catId))
          .map(([evento]) => Number(evento));
      },

      asignar(eventoId, catIds) {
        const ids = [...new Set(catIds.filter((id) => categoria(id)))];
        if (ids.length) estado.assignments[String(eventoId)] = ids;
        else delete estado.assignments[String(eventoId)];
        guardar('asignacion');
      },

      alternarEvento(catId, eventoId, activo) {
        const actuales = (estado.assignments[String(eventoId)] || []).filter((id) => id !== catId);
        api.asignar(eventoId, activo ? [...actuales, catId] : actuales);
      },
    };

    return api;
  }

  // Carga las categorias del organizador desde el servidor.
  async function crear() {
    const { categories } = await apiRequest(URL_API);
    return crearAlmacen(categories);
  }

  // Para cuando no se pudieron cargar: se ve vacio y no guarda nada.
  function vacio() {
    return crearAlmacen(null, { soloLectura: true });
  }

  window.CategoriasStore = { crear, vacio, RAMAS, MODALIDADES, COLORES, modalidadTexto, resumenSub };
})();
