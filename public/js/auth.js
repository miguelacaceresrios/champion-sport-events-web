// Solo se vuelve a una pagina de este mismo sitio. Comprobar que `next` empiece
// con "/" no basta: "//otro.com", "/\otro.com" o "/<tab>/otro.com" tambien
// empiezan asi y el navegador los lleva a otro dominio. Se resuelve la URL con
// el mismo parser que usa el navegador y se compara el origen.
// Sin `next`, quien organiza cae en su panel y los demas en el inicio.
function redirectTarget(user) {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next) {
    try {
      const target = new URL(next, window.location.origin);
      if (target.origin === window.location.origin) {
        return target.pathname + target.search + target.hash;
      }
    } catch {
      // URL imposible de interpretar: se ignora y se va al inicio.
    }
  }
  return ['empresa', 'root'].includes(user?.role) ? '/panel' : '/';
}

const loginForm = document.getElementById('login-form');
if (loginForm) {
  const alertBox = document.getElementById('form-alert');
  const submitBtn = document.getElementById('submit-btn');

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Iniciando sesión...';

    try {
      const { user } = await apiRequest('api/auth/login', {
        method: 'POST',
        body: {
          email: loginForm.email.value.trim(),
          password: loginForm.password.value,
        },
      });
      window.location.href = redirectTarget(user);
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Iniciar sesión';
    }
  });
}

const registerForm = document.getElementById('register-form');
if (registerForm) {
  const alertBox = document.getElementById('form-alert');
  const submitBtn = document.getElementById('submit-btn');

  // El pasaporte lleva letras: con el teclado numerico del celular no se
  // podria escribir.
  const docType = registerForm.elements.document_type;
  docType.addEventListener('change', () => {
    registerForm.elements.document_number.inputMode = docType.value === 'PA' ? 'text' : 'numeric';
    document.getElementById('document-hint').textContent = ayudaDocumento(docType.value);
  });

  // Contraseña: un medidor de cuatro rayas y, en el segundo campo, si ya
  // coinciden. Solo orienta: el servidor exige los 8 caracteres.
  const clave = registerForm.elements.password;
  const repetida = registerForm.elements.password_confirm;
  const medidor = document.getElementById('pass-meter');
  const pista = document.getElementById('pass-hint');
  const coincide = document.getElementById('pass-match');

  function nivelClave(valor) {
    if (!valor) return 0;
    if (valor.length < 8) return 1;
    let nivel = 2;
    if (/[a-zñ]/i.test(valor) && /\d/.test(valor)) nivel += 1;
    if (valor.length >= 12 || /[^a-z0-9ñ]/i.test(valor)) nivel += 1;
    return nivel;
  }

  function pintarClave() {
    const nivel = nivelClave(clave.value);
    medidor.dataset.nivel = String(nivel);
    const faltan = 8 - clave.value.length;
    pista.textContent = [
      'Mínimo 8 caracteres.',
      `Te faltan ${faltan} ${faltan === 1 ? 'carácter' : 'caracteres'}.`,
      'Aceptable. Con números o símbolos queda más segura.',
      'Buena.',
      'Muy buena.',
    ][nivel];
  }

  function pintarCoincidencia() {
    const iguales = repetida.value && repetida.value === clave.value;
    coincide.textContent = !repetida.value ? '' : iguales ? 'Coinciden.' : 'Todavía no coinciden.';
    coincide.classList.toggle('hint-ok', Boolean(iguales));
    coincide.classList.toggle('hint-error', Boolean(repetida.value) && !iguales && repetida.value.length >= clave.value.length);
  }

  clave.addEventListener('input', () => { pintarClave(); pintarCoincidencia(); });
  repetida.addEventListener('input', pintarCoincidencia);

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creando cuenta...';

    // .elements y no registerForm.name: "name" es tambien una propiedad nativa
    // del formulario y es facil confundirlas.
    const f = registerForm.elements;

    // El formulario es novalidate: el required de las casillas no frena solo.
    let falta = '';
    if (f.password.value && f.password.value !== f.password_confirm.value) {
      falta = 'Las contraseñas no coinciden. Escríbela igual en los dos campos.';
    } else if (!f.terms.checked) {
      falta = 'Para crear la cuenta tienes que aceptar los términos y condiciones.';
    } else if (!f.privacy.checked) {
      falta = 'Necesitamos tu autorización para tratar tus datos personales.';
    }
    if (falta) {
      alertBox.textContent = falta;
      alertBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Crear cuenta';
      alertBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    try {
      await apiRequest('api/auth/register', {
        method: 'POST',
        body: {
          name: f.name.value.trim(),
          email: f.email.value.trim(),
          password: f.password.value,
          document_type: f.document_type.value,
          document_number: f.document_number.value.trim(),
          phone: f.phone.value.trim(),
          birth_date: f.birth_date.value,
          gender: f.gender.value,
          city: f.city.value.trim(),
          privacy: f.privacy.checked,
          terms: f.terms.checked,
        },
      });
      window.location.href = redirectTarget();
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Crear cuenta';
      alertBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}
