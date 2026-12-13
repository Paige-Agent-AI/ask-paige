export const publicDraftKey = 'ask-paige.public-draft.v1';
export const maxDraftLength = 8000;

export function stagePublicDraft(text, destination, currentUrl, storage, now = Date.now()) {
  const draft = text.trim();
  if (!draft || draft.length > maxDraftLength) throw new Error('invalid_draft');
  const current = new URL(currentUrl);
  const next = new URL(destination, current);
  if (next.origin !== current.origin || next.protocol !== current.protocol || next.username || next.password
    || next.search || next.hash || !next.pathname.startsWith('/') || next.pathname === '/') {
    throw new Error('invalid_destination');
  }
  storage.setItem(publicDraftKey, JSON.stringify({ text: draft, createdAt: now }));
  next.searchParams.set('entry', 'website');
  return next.href;
}

function prepareForm(form) {
  const field = form.querySelector('textarea');
  const submit = form.querySelector('button[type="submit"]');
  const feedback = form.querySelector('.start-feedback');
  const stage = () => stagePublicDraft(field.value, form.action, window.location.href, window.sessionStorage);
  const showTransferError = () => {
    feedback.textContent = 'Your draft is still here. This browser could not carry it into Ask PAIGE.';
    feedback.hidden = false;
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!field.value.trim()) {
      feedback.textContent = 'Enter a message to start a chat.';
      feedback.hidden = false;
      field.focus();
      return;
    }
    try {
      window.location.assign(stage());
    } catch {
      showTransferError();
    }
  });
  document.getElementById('start-chat-account').addEventListener('click', (event) => {
    if (!field.value.trim() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    try {
      stage();
    } catch {
      event.preventDefault();
      showTransferError();
    }
  });
  submit.disabled = false;
}

if (typeof document !== 'undefined') {
  const form = document.getElementById('start-chat-form');
  if (form) prepareForm(form);
}
