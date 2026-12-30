// Lee la tabla que sube quien organiza (D98): un Excel (.xlsx), un CSV o lo que se pega
// desde una hoja de calculo. Todo pasa en el navegador: el archivo no se sube.

const numeroDeColumna = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Un .xlsx es un zip. Se lee su indice, que va al final, y se abren solo las partes que hacen falta.
async function abrirZip(buffer) {
  const v = new DataView(buffer);
  let fin = buffer.byteLength - 22;
  while (fin >= 0 && v.getUint32(fin, true) !== 0x06054b50) fin -= 1;
  if (fin < 0) throw new Error('no es un zip');
  const partes = new Map();
  let p = v.getUint32(fin + 16, true);
  for (let i = v.getUint16(fin + 10, true); i > 0; i -= 1) {
    const largo = v.getUint16(p + 28, true);
    partes.set(new TextDecoder().decode(new Uint8Array(buffer, p + 46, largo)), {
      metodo: v.getUint16(p + 10, true), bytes: v.getUint32(p + 20, true), real: v.getUint32(p + 24, true), inicio: v.getUint32(p + 42, true),
    });
    p += 46 + largo + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (nombre) => {
    const parte = partes.get(nombre);
    if (!parte) return null;
    if (parte.real > 60 * 1024 * 1024) throw new Error('muy grande');
    const desde = parte.inicio + 30 + v.getUint16(parte.inicio + 26, true) + v.getUint16(parte.inicio + 28, true);
    const datos = new Blob([new Uint8Array(buffer, desde, parte.bytes)]);
    const texto = parte.metodo === 0 ? await datos.text() : await new Response(datos.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    return new DOMParser().parseFromString(texto, 'application/xml');
  };
}

const deEtiqueta = (nodo, nombre) => [...nodo.getElementsByTagNameNS('*', nombre)];
const textoDe = (nodo) => deEtiqueta(nodo, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');

// Excel guarda 0:42:15 como una fraccion del dia: hay que mirar el formato de la celda.
function tiempoDeExcel(dias, conDecimas) {
  const total = Math.round(dias * 86400 * (conDecimas ? 10 : 1)) / (conDecimas ? 10 : 1);
  const s = total % 60;
  const segundos = conDecimas ? s.toFixed(1).padStart(4, '0') : String(Math.round(s)).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  return h ? `${h}:${m}:${segundos}` : `${m}:${segundos}`;
}

async function leerXlsx(buffer) {
  const parte = await abrirZip(buffer);
  const libro = await parte('xl/workbook.xml');
  const relaciones = await parte('xl/_rels/workbook.xml.rels');
  const primera = deEtiqueta(libro, 'sheet').find((s) => !/hidden/i.test(s.getAttribute('state') || ''));
  const rid = [...primera.attributes].find((a) => a.localName === 'id' && a.name !== 'id').value;
  const destino = deEtiqueta(relaciones, 'Relationship').find((r) => r.getAttribute('Id') === rid).getAttribute('Target');
  const [hoja, compartidos, estilos] = await Promise.all([
    parte(destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`), parte('xl/sharedStrings.xml'), parte('xl/styles.xml'),
  ]);
  const cadenas = compartidos ? deEtiqueta(compartidos, 'si').map(textoDe) : [];
  const propios = new Map(estilos ? deEtiqueta(estilos, 'numFmt').map((f) => [f.getAttribute('numFmtId'), f.getAttribute('formatCode')]) : []);
  const marcos = estilos ? deEtiqueta(estilos, 'cellXfs')[0] : null;
  const formatos = marcos ? deEtiqueta(marcos, 'xf').map((x) => {
    const id = x.getAttribute('numFmtId');
    const codigo = (propios.get(id) || '').replace(/"[^"]*"|\\./g, '');
    const hora = ['18', '19', '20', '21', '45', '46', '47'].includes(id) || (/h|s/i.test(codigo) && !/d|y/i.test(codigo));
    return hora ? { conDecimas: id === '47' || /s[.,]0/i.test(codigo) } : null;
  }) : [];

  return deEtiqueta(hoja, 'row').map((fila) => {
    const celdas = [];
    for (const c of deEtiqueta(fila, 'c')) {
      const tipo = c.getAttribute('t');
      const crudo = deEtiqueta(c, 'v')[0]?.textContent ?? '';
      let valor = crudo;
      if (tipo === 's') valor = cadenas[Number(crudo)] ?? '';
      else if (tipo === 'inlineStr') valor = textoDe(c);
      else if (tipo === 'e') valor = '';
      else if (!tipo || tipo === 'n') {
        const formato = formatos[Number(c.getAttribute('s') || 0)];
        if (crudo !== '' && formato) valor = tiempoDeExcel(Number(crudo), formato.conDecimas);
        else if (crudo !== '') valor = String(Number(Number(crudo).toFixed(3)));
      }
      const ref = c.getAttribute('r');
      celdas[ref ? numeroDeColumna(ref) : celdas.length] = valor.trim();
    }
    return Array.from(celdas, (x) => x ?? '');
  });
}

// CSV o pegado: el separador es el que mas se repite en el primer renglon con varios.
function leerTexto(texto) {
  const limpio = texto.replace(/^\uFEFF/, '');
  const muestra = limpio.split(/\r?\n/).slice(0, 15).join('\n');
  const separador = ['\t', ';', ','].map((s) => [s, muestra.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const filas = [[]];
  let celda = '';
  let comillas = false;
  const cerrar = () => { filas.at(-1).push(celda.trim()); celda = ''; };
  for (let i = 0; i < limpio.length; i += 1) {
    const c = limpio[i];
    if (comillas) {
      if (c !== '"') celda += c;
      else if (limpio[i + 1] === '"') { celda += '"'; i += 1; } else comillas = false;
    } else if (c === '"' && !celda) comillas = true;
    else if (c === separador) cerrar();
    else if (c === '\n') { cerrar(); filas.push([]); } else if (c !== '\r') celda += c;
  }
  cerrar();
  return filas;
}

async function leerArchivo(archivo) {
  if (archivo.size > 8 * 1024 * 1024) throw new Error('El archivo pesa demasiado. Deja solo la hoja de resultados.');
  const buffer = await archivo.arrayBuffer();
  const [a, b] = new Uint8Array(buffer);
  if (a === 0x50 && b === 0x4b) {
    try {
      return await leerXlsx(buffer);
    } catch {
      throw new Error('No pudimos leer ese Excel. Copia la tabla y pégala aquí abajo.');
    }
  }
  if (a === 0xd0 && b === 0xcf) throw new Error('Ese Excel es de un formato viejo o tiene clave. Guárdalo como .xlsx, o copia la tabla y pégala abajo.');
  if (/\.(pdf|jpe?g|png|docx?)$/i.test(archivo.name)) throw new Error('Tiene que ser un Excel (.xlsx) o un CSV, no un PDF ni una foto.');
  // Excel en español guarda los CSV sin UTF-8: las tildes salian rotas.
  try {
    return leerTexto(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
  } catch {
    return leerTexto(new TextDecoder('windows-1252').decode(buffer));
  }
}

// Que columna es cual, por su titulo. En cada lista va primero el nombre mas preciso.
const TITULOS = {
  puesto: ['puesto general', 'puesto', 'posicion general', 'posicion', 'pos', 'lugar', 'ranking', 'rank', 'place', 'general'],
  nombre: ['nombre completo', 'nombres y apellidos', 'nombre y apellido', 'nombre', 'nombres', 'atleta', 'participante', 'corredor', 'competidor', 'name'],
  apellido: ['apellido', 'apellidos'],
  equipo: ['equipo', 'nombre del equipo', 'pareja', 'team', 'club', 'box'],
  categoria: ['categoria', 'cat', 'division', 'modalidad', 'category'],
  rama: ['rama', 'genero', 'sexo'],
  marca: ['tiempo oficial', 'tiempo final', 'tiempo total', 'tiempo', 'tiempo chip', 'time', 'puntos totales', 'puntaje total', 'total puntos', 'puntos', 'puntaje', 'marca', 'resultado', 'kilometros', 'km', 'vueltas', 'total'],
};
const RAMAS = { f: 'Femenina', femenino: 'Femenina', femenina: 'Femenina', mujer: 'Femenina', m: 'Masculina', masculino: 'Masculina', masculina: 'Masculina', hombre: 'Masculina' };
const comoTitulo = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

function entenderTabla(tabla) {
  let mejor = null;
  tabla.slice(0, 20).forEach((fila, i) => {
    const titulos = fila.map(comoTitulo);
    const columnas = {};
    for (const [campo, nombres] of Object.entries(TITULOS)) {
      const hallado = nombres.find((n) => titulos.includes(n));
      if (hallado) columnas[campo] = titulos.indexOf(hallado);
    }
    const cuantas = Object.keys(columnas).length;
    if (cuantas >= 2 && (!mejor || cuantas > mejor.cuantas)) mejor = { i, columnas, cuantas, fila };
  });
  if (!mejor || (mejor.columnas.nombre === undefined && mejor.columnas.equipo === undefined)) {
    throw new Error('No encontramos los títulos de las columnas. La primera fila tiene que decir, por ejemplo: Puesto, Nombre, Categoría, Tiempo.');
  }
  const { columnas: c, fila: cabeza } = mejor;
  const usadas = new Set(Object.values(c));
  const filas = [];
  for (const fila of tabla.slice(mejor.i + 1)) {
    const de = (campo) => (c[campo] === undefined ? '' : String(fila[c[campo]] ?? '').replace(/\s+/g, ' ').trim());
    const persona = [de('nombre'), de('apellido')].filter(Boolean).join(' ');
    const nombre = persona || de('equipo');
    if (!nombre) continue;
    const rama = RAMAS[comoTitulo(de('rama'))] || '';
    const categoria = de('categoria');
    filas.push({
      puesto: de('puesto').replace(/[°º.]+$/, ''),
      nombre,
      equipo: persona ? de('equipo') : '',
      categoria: [categoria, rama && !comoTitulo(categoria).includes(rama.slice(0, 5).toLowerCase()) ? rama : ''].filter(Boolean).join(' · '),
      marca: de('marca'),
    });
  }
  if (!filas.length) throw new Error('Los títulos están, pero debajo no hay nombres.');
  return {
    filas,
    nombreMarca: c.marca === undefined ? '' : cabeza[c.marca].replace(/\s+/g, ' ').trim().slice(0, 30),
    ignoradas: cabeza.filter((t, i) => t && !usadas.has(i)),
  };
}
