// One bounded pass for the existing recovery worker. Bind the port to an
// authenticated withdrawal first. Keep its database connections server-side.
// A restarted worker can start at the beginning: settled entries disappear.
export async function reconcileWithdrawnAdmissions(port, { after = null, limit = 16 } = {}) {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (!Number.isInteger(limit) || limit < 1 || limit > 64 || (after !== null && !uuid.test(after))) {
    throw new Error('Invalid withdrawal page');
  }
  const ids = await port.list(after, limit);
  if (!Array.isArray(ids) || ids.length > limit ||
      ids.some((id,i) => typeof id !== 'string' || !uuid.test(id) ||
        (i ? id <= ids[i-1] : after !== null && id <= after))) throw new Error('Invalid admission page');
  let settled = 0;
  let pending = 0;
  for (const id of ids) {
    try {
      // Resolve this exact admission at the destination. A missing receipt or
      // an expired session is not evidence that a save was cancelled.
      const outcome = await port.cancelOrObserve(id);
      if (outcome === 'committed') {
        const current = await port.readTerminal(id);
        if (current === 'present') await port.retire(id);
        else if (current !== 'retired') {
          pending++;
          continue;
        }
      } else if (outcome !== 'cancelled') {
        pending++;
        continue;
      }
      const expected = outcome === 'committed' ? 'retired' : 'cancelled';
      const observed = await port.readTerminal(id);
      if (observed !== expected) {
        pending++;
        continue;
      }
      await port.settle(id, observed);
      settled++;
    } catch {
      // Continue independent items on this page. Ambiguous acknowledgements
      // remain recoverable from the original admission on the next sweep.
      pending++;
    }
  }
  return { settled, pending, next: ids.length === limit ? ids.at(-1) : null };
}
