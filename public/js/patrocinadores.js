// Los logos de los patrocinadores, en la portada (D73, D78). Sin ninguno la seccion
// no sale y, si la lista no carga, la pagina sigue igual. El logo con enlace pasa
// por /patrocinadores/<id>/ir, que cuenta el clic.
async function mostrarPatrocinadores() {
  let patrocinadores;
  try {
    ({ patrocinadores } = await apiRequest('api/patrocinadores'));
  } catch {
    return;
  }
  if (!patrocinadores.length) return;

  document.getElementById('patrocinan-lista').replaceChildren(...patrocinadores.map((p) => {
    const marco = document.createElement(p.con_enlace ? 'a' : 'span');
    marco.className = 'patrocinan-logo';
    if (p.con_enlace) {
      marco.href = `/patrocinadores/${encodeURIComponent(p.id)}/ir`;
      marco.target = '_blank';
      marco.rel = 'noopener sponsored';
    }
    const logo = document.createElement('img');
    logo.src = p.logo;
    logo.alt = p.nombre;
    logo.loading = 'lazy';
    logo.decoding = 'async';
    marco.append(logo);
    const item = document.createElement('li');
    item.append(marco);
    return item;
  }));
  document.getElementById('patrocinan').hidden = false;
}
