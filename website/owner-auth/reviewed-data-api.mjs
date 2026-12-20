import { isDeepStrictEqual } from "node:util";
import { createReviewedPostgresClient } from "./reviewed-postgres.mjs";

// Uses the same AWS SDK already required by commercial account registration.
// Load lazily so a closed Memory configuration cannot make a provider call.
async function awsTransport() {
  const { RDSDataClient, BeginTransactionCommand, ExecuteStatementCommand,
    CommitTransactionCommand, RollbackTransactionCommand } = await import("@aws-sdk/client-rds-data");
  const client = new RDSDataClient({ maxAttempts: 1 });
  const send = (Command, input) => client.send(new Command(input), { abortSignal: AbortSignal.timeout(5000) });
  return {
    begin: input => send(BeginTransactionCommand, input),
    execute: input => send(ExecuteStatementCommand, input),
    commit: input => send(CommitTransactionCommand, input),
    rollback: input => send(RollbackTransactionCommand, input),
  };
}
let sharedTransport;

// The host supplies its fixed database target and original authority for this
// purpose, selection and transaction. This transport never manufactures claims.
export function createReviewedDataApiClient({ identity, deployment, tenant, database, transport, authorizeTransaction }) {
  if (!database?.resourceArn || !database.secretArn || !database.database ||
      typeof authorizeTransaction !== "function") throw new Error("Missing protected Memory binding");
  return createReviewedPostgresClient({ identity, deployment, tenant, async executeSelected(query) {
    const api = transport ?? await (sharedTransport ??= awsTransport());
    const { transactionId } = await api.begin(database);
    if (!transactionId) throw new Error("Memory transaction unavailable");
    const target = { ...database, transactionId };
    let committing = false;
    try {
      // The authority must pin the active native actor and selected customer
      // project/source for the lifetime of THIS transaction, including writes.
      const request = { transactionId, identity: { issuer: identity.issuer, subject: identity.subject },
        deployment: { organization: deployment.organization, project: deployment.project,
          application: deployment.application, environment: deployment.environment }, tenant, operation: query.operation,
        review: query.review ?? null };
      const grant = await authorizeTransaction(structuredClone(request));
      if (grant?.authorized !== true || !isDeepStrictEqual(grant.bound, request) ||
          typeof grant.current !== "function" || await grant.current() !== true)
        throw new Error("Memory selection denied");
      const parameters = Object.entries(query.parameters).map(([name, stringValue]) => ({ name, value: { stringValue } }));
      const result = await api.execute({ ...target, sql: query.sql, parameters });
      const rows = result.records;
      if (rows?.length !== 1 || rows[0].length !== 1 || typeof rows[0][0]?.stringValue !== "string")
        throw new Error("Memory readback unavailable");
      const value = JSON.parse(rows[0][0].stringValue);
      if (value == null || await grant.current() !== true) throw new Error("Memory selection changed");
      committing = true;
      await api.commit(target);
      return value;
    } catch (error) {
      if (!committing) await api.rollback(target).catch(() => {});
      // A lost commit response is ambiguous. Recovery inspects the original intent.
      throw error;
    }
  }});
}
