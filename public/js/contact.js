const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const toast = (...args) => window.SyncLoom?.toast(...args);

function clearErrors() {
  $$('[data-error-for]').forEach((node) => { node.textContent = ''; });
  $$('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
  $('#contact-error').hidden = true;
  $('#contact-success').hidden = true;
}

function showErrors(errors) {
  clearErrors();
  let first = null;
  for (const [field, message] of Object.entries(errors || {})) {
    const target = $(`[data-error-for="${field}"]`);
    if (target) target.textContent = message;
    const input = document.getElementById(`contact-${field}`);
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      if (!first) first = input;
    }
  }
  if (!first) {
    $('#contact-error').hidden = false;
    $('#contact-error').textContent = Object.values(errors || {})[0] || 'Check the form and try again.';
  }
  first?.focus();
}

async function submit(event) {
  event.preventDefault();
  clearErrors();
  const payload = {
    name: $('#contact-name').value.trim(),
    email: $('#contact-email').value.trim(),
    topic: $('#contact-topic').value,
    message: $('#contact-message').value.trim(),
    consent: $('#contact-consent').checked,
    website: $('#contact-website').value,
  };
  const button = $('#contact-submit');
  button.disabled = true;
  try {
    const response = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      showErrors(data.errors || { _: data.message || 'The message could not be sent.' });
      return;
    }
    const success = $('#contact-success');
    success.hidden = false;
    success.textContent = data.message || 'Message received.';
    toast('Message sent', 'success');
    $('#contact-form').reset();
    $('#message-count').textContent = '0';
  } catch (error) {
    showErrors({ _: `Could not reach the server: ${error.message}` });
  } finally {
    button.disabled = false;
  }
}

$('#contact-form').addEventListener('submit', submit);
$('#contact-message').addEventListener('input', (event) => {
  $('#message-count').textContent = String(event.target.value.length);
});
