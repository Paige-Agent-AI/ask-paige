// Bind only to the separately scoped Accounts executor. This port cannot
// delete a shared identity or change an organization or project grant.
export function createAskAccountWithdrawal({ issuer, execute }) {
  if (!issuer || typeof execute !== 'function') throw new Error('Missing Ask withdrawal binding');
  function parameters(identity) {
    if (identity?.issuer !== issuer || typeof identity.subject !== 'string' ||
        !identity.subject || identity.subject.length > 512) throw new Error('Ask identity unavailable');
    return ['issuer', 'subject'].map(name => ({ name, value: { stringValue: identity[name] } }));
  }
  return {
    async isWithdrawn(identity) {
      const result = await execute('SELECT ask_memory_access.is_withdrawn(:issuer,:subject)', parameters(identity));
      const rows = result?.records;
      const value = rows?.[0]?.[0]?.booleanValue;
      if (rows?.length !== 1 || rows[0].length !== 1 || typeof value !== 'boolean') {
        throw new Error('Ask withdrawal status unavailable');
      }
      return value;
    },
    async begin(identity) {
      await execute('SELECT ask_memory_access.begin_account_withdrawal(:issuer,:subject)', parameters(identity));
    },
  };
}
