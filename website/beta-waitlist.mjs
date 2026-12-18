const form = document.querySelector('form[data-beta-waitlist]');

if (form && window.crypto?.subtle) {
  const button = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[role="status"]');
  const buttonLabel = button.textContent;
  let busy = false;
  let complete = false;
  button.disabled = false;

  const showStatus = (message, error = false) => {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || complete || !form.reportValidity()) return;

    const action = new URL(form.action);
    if (action.origin !== window.location.origin || action.pathname !== '/api/beta-waitlist') {
      showStatus('The waitlist is temporarily unavailable. Please try again later.', true);
      return;
    }

    busy = true;
    button.disabled = true;
    button.textContent = 'Joining…';
    showStatus('Submitting your email…');
    try {
      const body = JSON.stringify(Object.fromEntries(new FormData(form)));
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
      const checksum = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const response = await fetch(action, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-amz-content-sha256': checksum },
        body,
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 429) {
        showStatus('The waitlist is busy right now. Please try again later.', true);
      } else if (response.status === 400) {
        showStatus('Check your email address and try again.', true);
      } else if (response.status === 202 && (await response.json()).status === 'accepted') {
        complete = true;
        form.reset();
        showStatus('You’re on the beta waitlist. Check your email for confirmation.');
      } else {
        throw new Error('The signup response could not be confirmed.');
      }
    } catch {
      showStatus('We couldn’t confirm your signup. Your details are still here so you can try again.', true);
    } finally {
      busy = false;
      button.disabled = complete;
      button.textContent = complete ? 'Joined' : buttonLabel;
      status.focus();
    }
  });
}
