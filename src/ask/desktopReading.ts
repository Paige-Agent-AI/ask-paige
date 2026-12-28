// One position per desktop WebView profile. Never persist messages, prompts or file paths.
const key = "ask.desktop.reading.v1";
type Row = { role: string; turn_id?: string | null };
type Thread = { id: string; messages: readonly Row[]; updated_at: number };

export function rememberReading(view: HTMLElement, chat: Thread, latest: boolean) {
  if (!view.clientHeight || view.dataset.workspaceScroll !== "thread-" + chat.id) return;
  try {
    if (latest) { localStorage.removeItem(key); return; }
    const top = view.getBoundingClientRect().top;
    const rows = view.querySelectorAll<HTMLElement>("[data-read-index]");
    // Find the first visible turn without measuring the entire conversation.
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (rows[mid].getBoundingClientRect().bottom > top + 1) hi = mid;
      else lo = mid + 1;
    }
    const row = rows[lo];
    const message = chat.messages[lo];
    if (!row || !message) return;
    localStorage.setItem(key, JSON.stringify({
      chat: chat.id, index: lo, height: row.offsetHeight, offset: row.getBoundingClientRect().top - top,
      turn: message.turn_id ?? null, role: message.role, revision: chat.updated_at,
    }));
  } catch { /* Storage can be unavailable. Navigation must still work. */ }
}

export function restoreReading(view: HTMLElement, chat: Thread): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || saved.chat !== chat.id || !Number.isSafeInteger(saved.index) ||
        saved.index < 0 || !Number.isFinite(saved.offset) ||
        view.dataset.workspaceScroll !== "thread-" + chat.id) return false;
    const message = chat.messages[saved.index];
    if (!message || message.role !== saved.role || (message.turn_id ?? null) !== saved.turn ||
        (!saved.turn && saved.revision !== chat.updated_at)) return false;
    const anchor = view.querySelector<HTMLElement>('[data-read-index="' + saved.index + '"]');
    if (!anchor || !anchor.offsetHeight || !view.clientHeight) return false;
    // A wider window can wrap a long reply onto far fewer lines. Retain the
    // reader's progress within it, including for legacy pixel-only bookmarks.
    const height = anchor.offsetHeight;
    const relative = Number.isFinite(saved.height) && saved.height > height && saved.offset < 0
      ? saved.offset * (height / saved.height) : saved.offset;
    const offset = relative <= -height ? Math.min(0, 32 - height)
      : relative >= view.clientHeight ? 0 : relative;
    view.scrollTop += anchor.getBoundingClientRect().top - view.getBoundingClientRect().top - offset;
    return true;
  } catch { return false; }
}
