// CSV para abrir en Excel / Google Sheets.
//
// Ojo con la inyeccion de formulas: los nombres y telefonos los escriben los
// propios participantes, y una celda que empieza con = + - @ (o tab / retorno)
// Excel la ejecuta como formula al abrir el archivo. Un nombre como
// =HYPERLINK("http://sitio-falso","Clic") terminaria siendo un enlace en la
// planilla del organizador. Esas celdas se prefijan con ' para que se lean
// como texto.
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[",\n\r;]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(headers, rows) {
  const lines = [headers.map(cell).join(',')];
  for (const row of rows) lines.push(row.map(cell).join(','));
  // El BOM hace que Excel reconozca UTF-8 y no rompa tildes ni enes.
  return `﻿${lines.join('\r\n')}\r\n`;
}

module.exports = { toCsv, cell };
