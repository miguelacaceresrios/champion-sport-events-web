// Recuperar la contrasena, en dos pasos en la misma pagina (/recuperar):
// sin enlace, se pide uno por correo; con el enlace (?token=...), se pone la
// contrasena nueva. El token no se muestra en pantalla ni se guarda en ningun
// lado del navegador.

// Paso 1: pedir el enlace. La respuesta es la misma exista o no la cuenta.
function initPedirEnlace() {
  const form = document.getElementById('forgot-form');
  const alertBox = document.getElementById('forgot-alert');
  const successBox = document.getElementById('forgot-success');
  const boton = document.getElementById('forgot-btn');
  document.getElementById('reset-form').hidden = true;
  form.hidden = false;
  document.title = 'Recuperar contraseña — Champion Sport Events';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const email = form.elements.email.value.trim();
    if (!email) {
      alertBox.textContent = 'Escribe el correo con el que te registraste.';
      alertBox.hidden = false;
      return;
    }
    boton.disabled = true;
    boton.textContent = 'Enviando...';
    try {
      const { mensaje } = await apiRequest('api/auth/forgot-password', { method: 'POST', body: { email } });
      successBox.textContent = mensaje;
      successBox.hidden = false;
      document.getElementById('forgot-field').hidden = true;
      boton.hidden = true;
    } catch (err) {
      alertBox.textContent = err.message;
      alertBox.hidden = false;
      boton.disabled = false;
      boton.textContent = 'Enviarme el enlace';
    }
  });
}

// Paso 2: la contrasena nueva, con el enlace del correo (o del admin).
(function initReset() {
  const form = document.getElementById('reset-form');
  const alertBox = document.getElementById('form-alert');
  const successBox = document.getElementById('form-success');
  const submitBtn = document.getElementById('submit-btn');
  const token = new URLSearchParams(window.location.search).get('token') || '';

  function showError(message) {
    alertBox.textContent = message;
    alertBox.hidden = false;
  }

  if (!token) {
    initPedirEnlace();
    return;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const f = form.elements;

    if (f.password.value.length < 8) {
      showError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (f.password.value !== f.password2.value) {
      showError('Las dos contraseñas no son iguales.');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Guardando...';
    try {
      await apiRequest('api/auth/reset-password', {
        method: 'POST',
        body: { token, password: f.password.value },
      });
      // El enlace ya se gasto: se esconde el formulario para que nadie lo
      // reenvie y se deja solo el aviso con el enlace al login.
      form.querySelectorAll('.field').forEach((field) => { field.hidden = true; });
      submitBtn.hidden = true;
      successBox.hidden = false;
    } catch (err) {
      showError(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Guardar contraseña';
    }
  });
})();
