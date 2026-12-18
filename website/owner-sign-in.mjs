import { mountAccountSession } from './account-session.mjs';

const base = '/api/ask-owner/auth';
const errorMessages = {
  invalid: 'That email and password didn’t match.',
  invalid_code: 'That verification code didn’t work. Check it and try again.',
  try_later: 'You’ve tried several times. Wait a moment and try again.',
  unavailable: 'Sign-in is temporarily unavailable. Try again in a moment.',
};
const factorMessages = {
  app: 'Enter the six-digit code from your authenticator app.',
  text: 'Enter the six-digit code sent to your phone.',
  email: 'Enter the six-digit code sent to your PAIGE account email.',
};

export function mountOwnerSignIn(view, request = fetch) {
  const status = view.querySelector('[data-account-status]');
  const login = view.querySelector('[data-owner-password]');
  const verify = view.querySelector('[data-owner-code]');
  const instructions = view.querySelector('[data-owner-code-instructions]');
  const back = view.querySelector('[data-owner-back]');
  if (!status || !login || !verify || !instructions || !back) return;
  const workspaceLink = view.querySelector('[data-owner-workspace-link]');
  const account = mountAccountSession(view, request, {
    base,
    signedOutMessage: '',
    signedInMessage: 'You’re signed in to Ask PAIGE.',
  });
  if (!account) return;

  let busy = false;
  function showForm(form) {
    login.hidden = form !== login;
    verify.hidden = form !== verify;
  }

  async function confirmSignIn() {
    const state = await account.refresh();
    if (state === 'signed-in' && workspaceLink) window.location.replace(workspaceLink.href);
    return state;
  }

  async function submit(form, leaf, pending) {
    if (busy) return;
    const button = form.querySelector('[type="submit"]');
    const input = JSON.stringify(Object.fromEntries(new FormData(form)));
    busy = true;
    button.disabled = true;
    status.textContent = pending;
    try {
      const checksum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      const hash = Array.from(new Uint8Array(checksum), (value) => value.toString(16).padStart(2, '0')).join('');
      const result = await request(`${base}/${leaf}`, {
        method: 'POST', body: input, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-amz-content-sha256': hash }, signal: AbortSignal.timeout(18000),
      });
      if (result.status === 204) {
        login.reset();
        verify.reset();
        showForm(login);
        await confirmSignIn();
        status.focus();
        return;
      }
      const { status: outcome } = await result.json();
      if (result.status === 202 && Object.hasOwn(factorMessages, outcome)) {
        login.elements.password.value = '';
        instructions.textContent = factorMessages[outcome];
        showForm(verify);
        status.textContent = '';
        verify.elements.code.focus();
        return;
      }
      status.textContent = errorMessages[outcome] ?? errorMessages.unavailable;
      status.focus();
    } catch {
      const state = await confirmSignIn();
      if (state !== 'signed-in') status.textContent = errorMessages.unavailable;
      status.focus();
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  login.addEventListener('submit', (event) => { event.preventDefault(); void submit(login, 'sign-in', 'Signing in…'); });
  verify.addEventListener('submit', (event) => { event.preventDefault(); void submit(verify, 'verify-code', 'Checking your code…'); });
  back.addEventListener('click', () => {
    verify.reset();
    showForm(login);
    login.elements.password.focus();
  });
  for (const button of view.querySelectorAll('[data-owner-password] [type="submit"], [data-owner-code] [type="submit"]')) button.disabled = false;
  void account.refresh();
  return account;
}

function mountOwnerWorkspace(view) {
  const account = mountAccountSession(view, fetch, {
    base,
    initiallySignedIn: true,
    signedInMessage: '',
    signedOutMessage: 'Your session ended.',
    onSignedOut: () => window.location.replace('/account.html'),
  });
  if (!account) return;
  view.querySelector('[data-account-sign-out]').disabled = false;
  window.addEventListener('pagehide', () => { view.querySelector('[data-account-signed-in]').hidden = true; });
  window.addEventListener('pageshow', (event) => { if (event.persisted) void account.refresh(); });

  const copy = view.querySelector('[data-owner-copy]');
  const number = view.querySelector('[data-owner-account-number]');
  const feedback = view.querySelector('[data-owner-copy-status]');
  if (copy && number && feedback && navigator.clipboard?.writeText) {
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(number.textContent);
        feedback.textContent = 'Account number copied.';
      } catch { feedback.textContent = 'Select the account number to copy it.'; }
    });
  }
}

const workspace = typeof document !== 'undefined' && document.querySelector('[data-owner-workspace]');
if (workspace) mountOwnerWorkspace(workspace);
const view = typeof document !== 'undefined' && document.querySelector('[data-owner-account]');
if (view) {
  const account = mountOwnerSignIn(view);
  window.addEventListener('pageshow', (event) => { if (event.persisted) void account?.refresh(); });
}
