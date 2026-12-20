// In-memory double confined to tests. Separate ports stand for separate signed-in subjects.
export function memoryFixture() {
  const rows = new Map();
  const commands = new Map();
  let revision = 0;
  let allowed = true;
  const scopes = [{ id: 'personal', label: 'My Ask workspace' }, { id: 'pilot', label: 'Pilot project' }];
  return {
    revoke() { allowed = false; },
    isCurrent() { return allowed; },
    list() { return { scopes, items: [...rows.values()] }; },
    apply(command) {
      if (!allowed) throw new Error('Revoked');
      const prior = commands.get(command.intent);
      if (prior) {
        if (prior.body !== JSON.stringify(command)) throw new Error('Intent mismatch');
        return prior.receipt;
      }
      const item = rows.get(command.id);
      if (command.action !== 'save' && (!item || item.updatedAt !== command.updatedAt)) throw new Error('Stale');
      if (command.action === 'save' && !scopes.some(scope => scope.id === command.scope)) throw new Error('Unavailable scope');
      const id = item?.id ?? crypto.randomUUID();
      if (command.action === 'forget') rows.delete(id);
      else rows.set(id, { id, scope: command.scope ?? item.scope, content: command.content,
        updatedAt: new Date(Date.UTC(2026,0,1) + ++revision).toISOString(),
        source: 'Memory settings', application: 'Ask PAIGE', reason: 'You explicitly saved this memory.' });
      const receipt = { id, intent: command.intent, verified: true };
      commands.set(command.intent, { body: JSON.stringify(command), receipt });
      return receipt;
    },
  };
}
