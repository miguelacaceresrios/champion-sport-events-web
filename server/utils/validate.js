const { AppError } = require('./errors');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Listas cerradas: sirven para validar y para que las estadisticas agrupen
// limpio (texto libre terminaria con "Stgo", "santiago" y "Santiago " como
// tres ciudades distintas). Para cambiarlas basta con editar aqui y en
// public/js/events-common.js, que tiene las etiquetas.
const GENDERS = ['femenino', 'masculino', 'otro', 'prefiero_no_decir'];
const SHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const CATEGORIES = ['running', 'crossfit', 'funcional', 'yoga', 'baile', 'ciclismo', 'otro'];
// Categorias de competencia. Solo las piden los eventos marcados con

function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value);
}

function isNonEmptyString(value, maxLength = 500) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function isValidPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 200;
}

// Las que se prueban primero en cualquier ataque, y las que salen del propio
// sitio. Cumplen "8 caracteres" pero se adivinan en segundos.
const CLAVES_COMUNES = new Set([
  '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '12341234', '123123123',
  '1q2w3e4r', '1qaz2wsx', 'qwerty123', 'qwertyuiop', 'asdfghjk', 'asdf1234', 'abc12345', 'abcd1234', 'password',
  'password1', 'password123', 'iloveyou', 'contraseña', 'contrasena', 'contraseña123', 'contrasena123', 'teamo123',
  'colombia', 'colombia123', 'futbol123', 'admin123', 'administrador', 'bienvenido', 'champion', 'champion123',
  'championsport', 'championsportevents', 'saravena', 'running123',
]);

// true si la contraseña es de las comunes o repite el correo. La longitud ya
// la revisa isValidPassword.
function esClaveDebil(clave, email = '') {
  const c = String(clave).trim().toLowerCase();
  const correo = String(email).toLowerCase();
  const usuario = correo.split('@')[0];
  return CLAVES_COMUNES.has(c) || c === correo || (usuario.length >= 4 && c.includes(usuario))
    || /^(.)\1+$/.test(c);
}

// Una foto en https de otro sitio, o una de las que vienen con la web
// (images/festival-2026.webp): sin esto, editar el festival o su novedad
// fallaba por la foto que ya tenian. Nada de http, javascript: ni "..".
// Tampoco espacios, saltos de linea, comillas ni < >: antes bastaba con que
// empezara con https:// y un salto de linea al final rompia la redireccion de
// /fotos/<id> (500).
function isValidImageUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return false;
  if (/^https:\/\/[^\s"'<>\\`]+$/i.test(value)) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  return /^images\/[\w-]+(?:\/[\w-]+)*\.(?:webp|png|jpe?g|avif|gif)$/i.test(value);
}

// Acepta formatos humanos ("+56 9 1234 5678", "(02) 234-5678") pero exige
// digitos suficientes para que sea un numero y no basura.
function isValidPhone(value) {
  if (typeof value !== 'string' || value.length > 25) return false;
  if (!/^[+\d\s()-]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

// YYYY-MM-DD de una fecha real, en el pasado y con una edad plausible.
function isValidBirthDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const age = (Date.now() - date.getTime()) / (365.25 * 24 * 3600 * 1000);
  return age >= 5 && age <= 110;
}

// Documento de identidad. Saravena es frontera: ademas de cedula y tarjeta de
// identidad, mucha gente se identifica con PPT o cedula de extranjeria.
// Las etiquetas estan en el <select> de register.html y account.html.
const DOCUMENT_TYPES = ['CC', 'TI', 'CE', 'PPT', 'PA'];

// "1.098.765.432" o "1098 765 432" se guardan igual: solo los digitos. El
// pasaporte admite letras.
function parseDocument(body) {
  const type = body.document_type;
  if (!DOCUMENT_TYPES.includes(type)) throw new AppError(400, 'Selecciona tu tipo de documento.');
  const number = (typeof body.document_number === 'string' ? body.document_number : '')
    .replace(/[\s.\-]/g, '')
    .toUpperCase();
  // Cada error dice que paso con lo que se escribio: "entre 5 y 12" a secas no
  // decia de que, ni si sobraba o faltaba algo.
  if (type === 'PA') {
    if (!number) throw new AppError(400, 'Escribe el número de tu pasaporte.');
    if (!/^[A-Z0-9]+$/.test(number)) throw new AppError(400, 'El número de pasaporte lleva solo letras y números, sin otros signos.');
    if (number.length < 5) throw new AppError(400, `El número que escribiste tiene ${number.length} caracteres; un pasaporte tiene entre 5 y 15. Revisa que esté completo.`);
    if (number.length > 15) throw new AppError(400, `El número que escribiste tiene ${number.length} caracteres; un pasaporte tiene entre 5 y 15. Revisa que no sobre ninguno.`);
  } else {
    if (!number) throw new AppError(400, 'Escribe el número de tu documento.');
    if (/\D/.test(number)) throw new AppError(400, 'El número de documento lleva solo números, sin letras. Puedes escribirlo con o sin puntos.');
    if (number.length < 5) throw new AppError(400, `El número que escribiste tiene ${number.length} dígitos; un documento tiene entre 5 y 12. Revisa que esté completo.`);
    if (number.length > 12) throw new AppError(400, `El número que escribiste tiene ${number.length} dígitos; un documento tiene entre 5 y 12. Revisa que no sobre ninguno.`);
  }
  return { document_type: type, document_number: number };
}

// Datos personales del cuestionario de cuenta. Lanza AppError con un mensaje
// concreto para que el formulario pueda decir que campo corregir.
function parseProfile(body) {
  const { phone, birth_date: birthDate, gender, city } = body;
  const document = parseDocument(body);
  if (!isValidPhone(phone)) throw new AppError(400, 'Ingresa un teléfono válido.');
  if (!isValidBirthDate(birthDate)) throw new AppError(400, 'Ingresa una fecha de nacimiento válida.');
  if (!GENDERS.includes(gender)) throw new AppError(400, 'Selecciona una opción de género.');
  if (!isNonEmptyString(city, 80)) throw new AppError(400, 'Ingresa tu ciudad.');
  return { ...document, phone: phone.trim(), birth_date: birthDate, gender, city: city.trim() };
}

// La talla de camiseta de Mi cuenta: opcional. Vacia queda sin indicar.
function parseShirtSize(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  if (!SHIRT_SIZES.includes(valor)) throw new AppError(400, 'Elige una talla de la lista o déjala sin indicar.');
  return valor;
}

// Cuestionario de inscripcion a un evento. La talla ya no va aqui: es un dato
// de la cuenta.
function parseRegistrationForm(body) {
  const { emergency_name: emergencyName, emergency_phone: emergencyPhone } = body;
  if (!isNonEmptyString(emergencyName, 120)) throw new AppError(400, 'Ingresa un contacto de emergencia.');
  if (!isValidPhone(emergencyPhone)) throw new AppError(400, 'Ingresa un teléfono de emergencia válido.');
  if (body.waiver !== true) {
    throw new AppError(400, 'Debes aceptar el deslinde de responsabilidad para inscribirte.');
  }
  const medical = typeof body.medical_notes === 'string' ? body.medical_notes.trim() : '';
  if (medical.length > 500) throw new AppError(400, 'Las indicaciones médicas no pueden superar 500 caracteres.');

  return {
    emergency_name: emergencyName.trim(),
    emergency_phone: emergencyPhone.trim(),
    medical_notes: medical || null,
  };
}

module.exports = {
  GENDERS,
  DOCUMENT_TYPES,
  SHIRT_SIZES,
  CATEGORIES,
  isValidEmail,
  isNonEmptyString,
  isValidPassword,
  esClaveDebil,
  isValidImageUrl,
  isValidPhone,
  isValidBirthDate,
  parseDocument,
  parseProfile,
  parseShirtSize,
  parseRegistrationForm,
};
