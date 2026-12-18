const emptyHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const messages = {
  checking: 'Checking your sign-in…',
  'signed-in': 'You’re signed in. Web chat is coming.',
  'signed-out': 'You’re signed out.',
  unavailable: 'We couldn’t check your sign-in.',
};

export function mountAccountSession(view, request = fetch, {
  base = '/api/cloud/auth', signedInMessage, signedOutMessage, initiallySignedIn = false, onSignedIn, onSignedOut,
} = {}) {
  const find = (name) => view.querySelector(`[data-account-${name}]`);
  const status = find('status');
  const guest = find('guest');
  const signedIn = find('signed-in');
  const retry = find('retry');
  const endSession = find('sign-out');
  if (!status || !guest || !signedIn || !retry || !endSession) return;

  let state;
  function show(next, message = messages[next]) {
    state = next;
    status.textContent = message;
    guest.hidden = next === 'signed-in' || next === 'checking';
    signedIn.hidden = next !== 'signed-in';
    retry.hidden = next !== 'unavailable';
  }

  async function statusFor(path, method) {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10_000);
    try {
      const response = await request(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        ...(base === '/api/ask-owner/auth' && method === 'POST' ? { headers: { 'x-amz-content-sha256': emptyHash } } : {}),
        signal: abort.signal,
      });
      if (!response.redirected) return response.status;
    } catch {
      // A dropped or timed-out request provides no evidence of session state.
    } finally {
      clearTimeout(timeout);
    }
  }

  async function readSession(afterSignOut = false, confirmedRevocation = true) {
    const code = await statusFor(`${base}/session`, 'GET');
    if (code === 204) {
      show('signed-in', afterSignOut ? 'We couldn’t sign you out.' : signedInMessage);
      if (!afterSignOut) onSignedIn?.();
    } else if (code === 401) {
      const message = afterSignOut && !confirmedRevocation
        ? 'Signed out on this device. We couldn’t confirm that your PAIGE session ended.' : signedOutMessage;
      show('signed-out', message);
      if (confirmedRevocation) onSignedOut?.();
    } else {
      show('unavailable');
    }
    return state;
  }

  async function refresh() {
    if (state === 'checking') return;
    show('checking');
    return readSession();
  }

  async function signOut() {
    if (state !== 'signed-in') return;
    show('checking', 'Signing out…');
    const result = await statusFor(`${base}/sign-out`, 'POST');
    await readSession(true, base !== '/api/ask-owner/auth' || result === 204);
  }

  retry.addEventListener('click', () => {
    status.focus();
    void refresh();
  });
  endSession.addEventListener('click', () => {
    status.focus();
    void signOut();
  });
  if (initiallySignedIn) show('signed-in', signedInMessage);
  return { refresh, signOut };
}

const view = typeof document !== 'undefined' && document.querySelector('[data-account-session]');
if (view) {
  const session = mountAccountSession(view);
  if (session) {
    void session.refresh();
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void session.refresh();
    });
  }
}
