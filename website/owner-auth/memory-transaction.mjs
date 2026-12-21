// The Accounts port proves current rights and signs the original scope. The
// destination port can only open this physical transaction and close it.
export function createMemoryTransactionAuthority({ workingProject, purpose, turn, mutationIntent, accounts, destination }) {
  if (!["management", "conversation-reply"].includes(purpose) ||
      (purpose === "conversation-reply") !== Boolean(turn) ||
      (workingProject !== null && (typeof workingProject !== "string" || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(workingProject))) ||
      typeof accounts?.issue !== "function" || typeof accounts?.current !== "function" ||
      typeof accounts?.confirmDisclosure !== "function" || typeof destination?.challenge !== "function" ||
      typeof destination?.open !== "function" || typeof destination?.close !== "function")
    throw new TypeError("Expected verified Memory authority ports");
  return async function authorize(request) {
    const intent = request.operation === "forget_paige_memory" ? mutationIntent : request.review?.intent_id ?? null;
    if (request.operation !== "scope" &&
        (typeof intent !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(intent))) return null;
    const selection = { identity: request.identity, deployment: request.deployment, tenant: request.tenant,
      workingProject, purpose, turn, intent, operation: request.operation,
      argumentsDigest: request.argumentsDigest };
    const txn = request.transactionId;
    const current = () => accounts.current(selection);
    const challenge = await destination.challenge(txn);
    if (!challenge || await current() !== true) return null;
    const ticket = await accounts.issue(selection, challenge);
    if (!ticket || await destination.open(txn, ticket) !== true) return null;
    return {
      authorized: true,
      bound: request,
      current,
      close: () => destination.close(txn),
      async confirmDisclosure(bound) {
        const receipt = await accounts.confirmDisclosure(selection);
        return receipt?.state === "committed" && receipt.disclosureAllowed === true && await current() === true
          ? { state: "committed", disclosureAllowed: true, bound }
          : { state: "pending", disclosureAllowed: false, bound };
      },
    };
  };
}

// Both executors use fixed database configuration and return one scalar.
export function createMemoryContextSql({ queryAccounts, queryDestination, hosted = false }) {
  if (typeof queryAccounts !== "function" || typeof queryDestination !== "function")
    throw new TypeError("Expected Memory database executors");
  const json = value => typeof value === "string" ? JSON.parse(value) : value ?? null;
  const yes = value => value === true || value === "true";
  return {
    issue: async (selection, challenge) => json(await queryAccounts(`
      SELECT ask_memory_access.${hosted ? "issue_hosted_context" : "issue_memory_context"}(:issuer,:subject,CAST(:project AS text),:purpose,
        CAST(:intent AS uuid),:operation,:digest,:xid,CAST(:pid AS integer),CAST(:turn AS jsonb))::text`, {
      ...selection.identity, project: selection.workingProject, purpose: selection.purpose, intent: selection.intent,
      operation: selection.operation, digest: selection.argumentsDigest, ...challenge,
      turn: selection.turn ? JSON.stringify(selection.turn) : null,
    })),
    destination: {
      challenge: async transactionId => json(await queryDestination(
        "SELECT jsonb_build_object('xid',pg_current_xact_id()::text,'pid',pg_backend_pid())::text", {}, transactionId)),
      open: async (transactionId, ticket) => yes(await queryDestination(
        "SELECT memory_authority.open_memory_context(:body,:mac)", ticket, transactionId)),
      close: async transactionId => yes(await queryDestination(
        "SELECT memory_authority.close_memory_context()", {}, transactionId)),
    },
  };
}
