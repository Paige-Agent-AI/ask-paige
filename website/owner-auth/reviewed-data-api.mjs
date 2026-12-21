import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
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

export function memoryDataApiTransport() {
  return sharedTransport ??= awsTransport();
}

// The host supplies its fixed database target and original authority for this
// purpose, selection and transaction. This transport never manufactures claims.
export function createReviewedDataApiClient({ identity, deployment, tenant, database, transport, authorizeTransaction, transactionBound = false, retirementSelection, hosted = false }) {
  if (!database?.resourceArn || !database.secretArn || !database.database ||
      typeof authorizeTransaction !== "function") throw new Error("Missing protected Memory binding");
  return createReviewedPostgresClient({ identity, deployment, tenant, transactionBound, retirementSelection, hosted, async executeSelected(query) {
    const api = transport ?? await memoryDataApiTransport();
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
        review: query.review ?? null,
        argumentsDigest: createHash("sha256")
          .update(transactionBound ? query.parameters.nativeArguments : JSON.stringify(query.parameters)).digest("hex") };
      const grant = await authorizeTransaction(structuredClone(request));
      if (grant?.authorized !== true || !isDeepStrictEqual(grant.bound, request) ||
          typeof grant.current !== "function" || typeof grant.confirmDisclosure !== "function" || await grant.current() !== true)
        throw new Error("Memory selection denied");
      const parameters = Object.entries(query.parameters).map(([name, stringValue]) => ({ name, value: { stringValue } }));
      const result = await api.execute({ ...target, sql: query.sql, parameters });
      const rows = result.records;
      if (rows?.length !== 1 || rows[0].length !== 1 || typeof rows[0][0]?.stringValue !== "string")
        throw new Error("Memory readback unavailable");
      const value = JSON.parse(rows[0][0].stringValue);
      if (value == null || await grant.current() !== true) throw new Error("Memory selection changed");
      if (transactionBound && (typeof grant.close !== "function" || await grant.close() !== true))
        throw new Error("Memory transaction authorization could not close");
      committing = true;
      await api.commit(target);
      // The source connection may have closed during commit. Release the
      // result only after a fresh scoped read of authority and terminal state.
      const receipt = await grant.confirmDisclosure(structuredClone(request));
      if (receipt?.state !== "committed" || receipt?.disclosureAllowed !== true ||
          !isDeepStrictEqual(receipt.bound, request)) throw new Error("Memory disclosure unconfirmed");
      return value;
    } catch (error) {
      if (!committing) await api.rollback(target).catch(() => {});
      // A lost commit response is ambiguous. Recovery inspects the original intent.
      throw error;
    }
  }});
}
