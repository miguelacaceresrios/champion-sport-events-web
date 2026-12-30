// Los resultados en la pagina del evento (D98): buscador, categoria y la tabla. Sin
// resultados la seccion no sale.
(async function initResultados() {
  const seccion = document.getElementById('resultados');
  const id = idDeLaRuta();
  if (!seccion || !id) return;
  const A_LA_VISTA = 20;

  let hoja;
  try {
    hoja = await apiRequest(`api/events/${encodeURIComponent(id)}/resultados`);
  } catch {
    return;
  }
  const { filas } = hoja;
  if (!filas.length) return;

  const nodo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto) n.textContent = texto;
    return n;
  };
  const sinTildes = (texto) => texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const buscador = document.getElementById('resultados-buscar');
  const categoria = document.getElementById('resultados-categoria');
  const lista = document.getElementById('resultados-lista');
  const nota = document.getElementById('resultados-nota');
  const mas = document.getElementById('resultados-mas');
  const textos = filas.map((f) => sinTildes([f.nombre, f.equipo].filter(Boolean).join(' ')));
  let todos = false;

  const categorias = [...new Set(filas.map((f) => f.categoria).filter(Boolean))];
  if (categorias.length > 1) {
    categoria.append(...categorias.map((c) => new Option(c, c)));
    document.getElementById('resultados-categoria-campo').hidden = false;
  }
  const conPuesto = filas.some((f) => f.puesto);
  lista.classList.toggle('sin-puesto', !conPuesto);
  document.getElementById('resultados-marca').textContent = filas.some((f) => f.marca) ? hoja.nombre_marca : '';

  function filaDe(f) {
    const li = nodo('li', 'resultado');
    if (conPuesto) li.append(nodo('span', 'resultado-puesto', f.puesto || '–'));
    const quien = nodo('div', 'resultado-quien');
    quien.append(nodo('strong', '', f.nombre));
    const sub = [f.equipo, f.categoria].filter(Boolean).join(' · ');
    if (sub) quien.append(nodo('span', '', sub));
    li.append(quien);
    if (f.marca) li.append(nodo('span', 'resultado-marca', f.marca));
    return li;
  }

  function pintar() {
    const texto = sinTildes(buscador.value.trim());
    const halladas = filas.filter((f, i) => (!categoria.value || f.categoria === categoria.value) && textos[i].includes(texto));
    lista.replaceChildren(...(todos ? halladas : halladas.slice(0, A_LA_VISTA)).map(filaDe));
    nota.textContent = halladas.length ? '' : 'Nadie coincide con esa búsqueda.';
    mas.hidden = todos || halladas.length <= A_LA_VISTA;
    mas.textContent = `Ver los ${halladas.length}`;
  }
  buscador.addEventListener('input', pintar);
  categoria.addEventListener('change', pintar);
  mas.addEventListener('click', () => { todos = true; pintar(); });

  pintar();
  seccion.hidden = false;
  // Con <base href="/">, un "#resultados" a secas llevaria al inicio.
  const ir = document.getElementById('resultados-ir');
  ir.href = `${window.location.pathname}#resultados`;
  ir.hidden = false;
  if (window.location.hash === '#resultados') seccion.scrollIntoView();
})();
