const routes = {
  register: '/api/cloud/auth/register',
  resend: '/api/cloud/auth/register/resend',
  complete: '/api/cloud/auth/register/complete',
};

const errors = {
  400: new Set(['invalid_email', 'invalid_name', 'invalid_password', 'invalid_enrollment_link']),
  429: new Set(['try_again_later']),
  503: new Set(['enrollment_password_unverified']),
};
const cannotConfirmMail = 'We couldn’t confirm that a link was sent. Check your inbox before trying again.';
const retryMailLater = 'You’ve reached the request limit. Wait a little before requesting another link.';
const checkInbox = 'Look in your inbox for a new verification link.';

export function readVerificationLink(browser) {
  const { location, history } = browser;
  const links = new URLSearchParams(location.hash.slice(1)).getAll('enrollment');
  if (!links.length) return '';
  history.replaceState(null, '', location.pathname);
  return links.length === 1 && links[0].length <= 2055 ? links[0] : '';
}

export async function requestEnrollment(action, fields, request = fetch) {
  try {
    const response = await request(routes[action], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields),
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.redirected) return 'unavailable';
    if (response.status === 204 && action === 'complete') return 'verified';
    const payload = await response.json();
    if (response.status === 202 && action !== 'complete' && payload?.next === 'check_email') return 'check_email';
    if (errors[response.status]?.has(payload?.error)) return payload.error;
  } catch {
    // Requests with an unknown result are reconciled by the customer through inbox or sign-in.
  }
  return 'unavailable';
}

function showMailError(error, result) {
  if (result === 'invalid_name') error.textContent = 'Enter your first and last names.';
  else if (result === 'invalid_email') error.textContent = 'Enter a valid email address.';
  else if (result === 'try_again_later') error.textContent = retryMailLater;
  else error.textContent = cannotConfirmMail;
}

export function mountEnrollment(root, browser) {
  const find = (selector) => root.querySelector(selector);
  const request = browser.fetch.bind(browser);
  const heading = find('h1');
  const status = find('[data-enrollment-status]');
  const error = find('[data-enrollment-error]');

  function changeHeading(text) {
    heading.textContent = text;
    heading.focus();
  }

  async function submit(button, action, fields, finish) {
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = '';
    error.textContent = '';
    try {
      finish(await requestEnrollment(action, fields, request));
    } finally {
      button.disabled = false;
    }
  }

  if (root.dataset.enrollment === 'signup') {
    const register = find('[data-register]');
    const check = find('[data-check-email]');
    const resend = find('[data-resend-link]');
    const changeEmail = find('[data-change-email]');
    let registeredAddress = '';
    register.addEventListener('submit', (event) => {
      event.preventDefault();
      const fields = Object.fromEntries(new browser.FormData(register));
      void submit(register.querySelector('button'), 'register', fields, (result) => {
        if (result !== 'check_email') return showMailError(error, result);
        registeredAddress = fields.email.trim();
        find('[data-email-address]').textContent = registeredAddress;
        register.hidden = true;
        check.hidden = false;
        changeHeading('Check your email');
      });
    });
    resend.addEventListener('click', () => {
      void submit(resend, 'resend', { email: registeredAddress }, (result) => {
        if (result === 'check_email') status.textContent = checkInbox;
        else showMailError(error, result);
      });
    });
    changeEmail.addEventListener('click', () => {
      if (resend.disabled) return;
      registeredAddress = '';
      status.textContent = '';
      error.textContent = '';
      check.hidden = true;
      register.hidden = false;
      heading.textContent = 'Create your account';
      register.elements.email.focus();
    });
    register.hidden = false;
    return;
  }

  let link = '';
  let pendingLink = '';
  let verificationVersion = 0;
  const passwordForm = find('[data-set-password]');
  const passwordButton = passwordForm.querySelector('button');
  const resendForm = find('[data-request-link]');
  const recovery = find('[data-account-recovery]');
  function showRecovery(message, resend) {
    link = '';
    passwordForm.reset();
    passwordForm.hidden = true;
    resendForm.hidden = !resend;
    recovery.hidden = resend;
    changeHeading(message);
  }
  function showPassword(next) {
    verificationVersion += 1;
    link = next;
    pendingLink = '';
    passwordForm.reset();
    resendForm.reset();
    resendForm.hidden = true;
    recovery.hidden = true;
    status.textContent = '';
    error.textContent = '';
    passwordForm.hidden = false;
    changeHeading('Set your password');
  }
  const initialLink = readVerificationLink(browser);
  if (initialLink) showPassword(initialLink);
  else showRecovery('Your verification link is missing', true);

  browser.addEventListener('hashchange', () => {
    const next = readVerificationLink(browser);
    if (!next || next === link) return;
    if (passwordButton.disabled) pendingLink = next;
    else showPassword(next);
  });

  passwordForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!link) return;
    const password = new browser.FormData(passwordForm).get('password');
    void submit(passwordButton, 'complete', { link, password }, (result) => {
      if (pendingLink) {
        showPassword(pendingLink);
      } else if (result === 'verified') {
        link = '';
        passwordForm.reset();
        browser.location.replace('/sign-in');
      } else if (result === 'invalid_enrollment_link') {
        showRecovery('This verification link can’t be used', true);
      } else if (result === 'invalid_password') {
        error.textContent = 'Choose a password with 15 to 256 characters and no spaces.';
      } else if (result === 'try_again_later') {
        error.textContent = 'Wait a little before trying again.';
      } else {
        showRecovery('Check your sign-in', false);
        error.textContent = 'We couldn’t confirm that your password was saved.';
      }
    });
  });

  resendForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = new browser.FormData(resendForm).get('email');
    const versionAtRequest = verificationVersion;
    void submit(resendForm.querySelector('button'), 'resend', { email }, (result) => {
      if (resendForm.hidden || versionAtRequest !== verificationVersion) return;
      if (result === 'check_email') status.textContent = checkInbox;
      else showMailError(error, result);
    });
  });
}

if (typeof document !== 'undefined') {
  const enrollment = document.querySelector('[data-enrollment]');
  if (enrollment) mountEnrollment(enrollment, window);
}
