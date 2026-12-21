import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createAskAccountWithdrawal } from "./ask-account-withdrawal.mjs";
import { createMemoryConsentStore } from "./memory-consent-store.mjs";
import { createMemoryContextSql, createMemoryTransactionAuthority } from "./memory-transaction.mjs";
import { createReviewedDataApiClient, memoryDataApiTransport } from "./reviewed-data-api.mjs";
import { createMemoryTurnAdapter } from "../inference/memory-turn.mjs";
import { reconcileWithdrawnAdmissions } from "./reconcile-withdrawn-admissions.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash = value => createHash("sha256").update(value, "utf8").digest("hex");
const scopeKey = project => project === null ? "personal" : "project_" + project;
const names = "ask-paige/ask-paige/production";
const pageSize = 10;

function params(values) {
  return Object.entries(values).map(([name, value]) => ({
    name,
    value: value == null ? { isNull: true } :
      typeof value === "number" && Number.isSafeInteger(value) ? { longValue: value } :
        { stringValue: String(value) },
  }));
}

function scalar(result) {
  const rows = result?.records;
  if (rows?.length !== 1 || rows[0]?.length !== 1) throw new Error("Memory store returned no exact result");
  const field = rows[0][0];
  if (field.isNull === true) return null;
  if (typeof field.stringValue === "string") return field.stringValue;
  if (typeof field.booleanValue === "boolean") return field.booleanValue;
  throw new Error("Unexpected Memory result");
}

const identityArguments = ":issuer,:subject,CAST(:project AS text)";

export function createMemoryAccountsExecutor(database) {
  if (!database?.resourceArn || !database.secretArn || !database.database) throw new Error("Missing Accounts binding");
  return async (sql, parameters) => (await memoryDataApiTransport()).execute({ ...database, sql, parameters });
}

/** Assemble the hosted entry points over the original two databases. */
export function createHostedMemory({ execute, database, transport, reviewed, issuer, organization,
  acceptWithoutMemory }) {
  if (!uuid.test(organization ?? "") || typeof issuer !== "string" || !issuer ||
      typeof execute !== "function" || !database?.resourceArn || !database.secretArn || !database.database ||
      !["inspectReviewedPaigeMemory","saveReviewedPaigeMemory","forgetReviewedPaigeMemory"]
        .every(name => typeof reviewed?.[name] === "function")) throw new Error("Incomplete hosted Memory binding");
  const deployment = { organization, project: "ask-paige", application: "ask-paige", environment: "production" };
  const accounts = async (sql, values) => scalar(await execute(sql, params(values)));
  const destination = async (sql, values, transactionId) => scalar(await (transport ?? await memoryDataApiTransport())
    .execute({ ...database, ...(transactionId ? { transactionId } : {}), sql, parameters: params(values) }));
  const { issue, destination: context } = createMemoryContextSql({ queryAccounts: accounts, queryDestination: destination, hosted: true });
  const consent = createMemoryConsentStore({ issuer, execute });
  const withdrawal = createAskAccountWithdrawal({ issuer, execute });
  const turn = acceptWithoutMemory ? createMemoryTurnAdapter({ execute: accounts, acceptWithoutMemory }) : null;

  function matches(choice, workingProject) {
    return choice?.organization === organization && choice.tenant === organization &&
      choice.application === deployment.application && choice.environment === deployment.environment &&
      choice.workingProject === workingProject && uuid.test(choice.actor ?? "");
  }

  async function settle(intent, selection, state) {
    return await accounts("SELECT ask_memory_access.settle_hosted_admission(CAST(:intent AS uuid),CAST(:selection AS jsonb),:state)",
      { intent, selection: JSON.stringify(selection), state }) === true;
  }

  async function observe(operation) {
    return destination("SELECT memory_authority.observe_memory_write(CAST(:intent AS uuid),CAST(:selection AS jsonb))",
      { intent: operation.intent, selection: JSON.stringify(operation.binding) });
  }

  async function withResolutionTransaction(openTicket, sql, beforeCommit = async () => true) {
    const api = transport ?? await memoryDataApiTransport();
    const { transactionId } = await api.begin(database);
    if (!transactionId) throw new Error("Memory resolution transaction unavailable");
    const target = { ...database, transactionId };
    let committing = false;
    try {
      const challenge = await context.challenge(transactionId);
      const ticket = challenge && await openTicket(challenge);
      if (!ticket || !await context.open(transactionId, { body: ticket.body, mac: ticket.mac }))
        throw new Error("Memory resolution authorization unavailable");
      const state = await destination(sql, {}, transactionId);
      if (!await context.close(transactionId) || !await beforeCommit())
        throw new Error("Memory resolution close unconfirmed");
      committing = true;
      await api.commit(target);
      return { state, selection: ticket.selection };
    } catch (error) {
      if (!committing) await api.rollback(target).catch(() => {});
      throw error;
    }
  }

  function clientFor({ identity, choice, current, acceptedTurn, mutation }) {
    let admitted;
    const authorizeTransaction = createMemoryTransactionAuthority({
      workingProject: choice.workingProject, purpose: acceptedTurn ? "conversation-reply" : "management",
      ...(acceptedTurn ? { turn: acceptedTurn } : {}), mutationIntent: mutation?.reference.intent,
      destination: context,
      accounts: {
        current,
        async issue(selection, challenge) {
          if (["record_paige_memory","forget_paige_memory"].includes(selection.operation)) {
            const { reference, source } = mutation ?? {};
            if (!reference || selection.intent !== reference.intent || acceptedTurn ||
                (reference.action === "forget") !== (selection.operation === "forget_paige_memory") ||
                (reference.action !== "forget" && !choice.allowSave)) return null;
            const binding = { actor: choice.actor, org: organization, tenant: choice.tenant,
              app: deployment.application, environment: deployment.environment, project: reference.scope,
              source: source.documentId, revision: source.revision, sourceDigest: source.contentSha256,
              consent: choice.version, epoch: 1, operation: reference.action, argumentsDigest: selection.argumentsDigest };
            const status = await accounts(`SELECT ask_memory_access.reserve_hosted_admission(
              :issuer,:subject,CAST(:intent AS uuid),CAST(:binding AS jsonb),CAST(:reference AS jsonb))`, {
              ...identity, intent: reference.intent, binding: JSON.stringify(binding), reference: JSON.stringify(reference),
            });
            if (status !== "fresh") return null;
            admitted = { intent: reference.intent, binding };
          }
          return issue(selection, challenge);
        },
        async confirmDisclosure(selection) {
          if (selection.operation === "scope" || selection.operation === "get_paige_memory")
            return { state: "committed", disclosureAllowed: true };
          if (admitted?.intent === selection.intent && await observe(admitted) === "committed" &&
              await settle(admitted.intent, admitted.binding, "committed")) return { state: "committed", disclosureAllowed: true };
          return null;
        },
      },
    });
    return createReviewedDataApiClient({ identity, deployment, tenant: choice.tenant, database, transport,
      transactionBound: true, authorizeTransaction, hosted: true, retirementSelection: mutation?.reference.action === "forget" ?
        { memoryId: mutation.reference.target, originalIntent: mutation.reference.originalIntent } : undefined });
  }

  async function resolve(identity) {
    if (identity.issuer !== issuer) return null;
    const workspace = await consent.readWorkspace(identity);
    if (!workspace) return null;
    const workingProject = workspace.project;
    const choice = await consent.readConsent({ ...identity, workingProject });
    if (!matches(choice, workingProject)) return null;
    let scopeCurrent = true;
    const scope = { actorId: choice.actor, tenantId: choice.tenant, isCurrent: () => scopeCurrent };
    const id = scopeKey(workingProject);
    async function authorized() {
      if (!scopeCurrent) return false;
      const fresh = await consent.readWorkspace(identity);
      scopeCurrent = fresh?.selected === workspace.selected && fresh.project === workingProject &&
        isDeepStrictEqual(await consent.readConsent({ ...identity, workingProject }), choice);
      return scopeCurrent;
    }
    async function readRows(intent = null, cursor = null) {
      const value = await accounts(`SELECT ask_memory_access.hosted_admissions(
        ${identityArguments},CAST(:intent AS uuid),CAST(:cursor AS uuid))::text`,
        { ...identity, project: workingProject, intent, cursor });
      const rows = JSON.parse(value);
      if (!Array.isArray(rows) || rows.length > (intent ? 1 : pageSize + 1) ||
          rows.some(row => !uuid.test(row?.intent ?? ""))) throw new Error("Memory catalog unavailable");
      return rows;
    }
    let mutation;
    const reader = clientFor({ identity, choice, current: authorized });
    const client = {
      getScope: reader.getScope,
      rpc(operation, args) {
        if (operation !== "record_paige_memory") return reader.rpc(operation, args);
        if (!mutation || mutation.reference.intent !== args.p_review?.intent_id) throw new Error("Memory source unconfirmed");
        return clientFor({ identity, choice, current: authorized, mutation }).rpc(operation, args);
      },
    };
    return { scope, client, authorized, async catalog({ intent = null, cursor = null } = {}) {
      if (!workspace.selected) return { scopes: [], selections: [] };
      const label = workingProject === null ? "Personal" : workspace.projects.find(project => project.id === workingProject)?.name;
      if (!label) throw new Error("Selected workspace unavailable");
      const rows = await readRows(intent, cursor);
      const selections = [];
      for (const row of rows.slice(0, pageSize)) {
        if (row.resolution !== "committed" || !["save","correct"].includes(row.reference?.action)) continue;
        const item = await reviewed.inspectReviewedPaigeMemory(reader, scope, row.intent);
        if (item.status === "retired") continue;
        if (item.status !== "present" || item.sourceState !== "current" ||
            item.review.source_reference.documentId !== row.binding.source ||
            item.review.source_reference.revision !== row.binding.revision ||
            item.review.source_reference.contentSha256 !== row.binding.sourceDigest) continue;
        selections.push({ id: item.memoryId, updatedAt: item.updatedAt, intent: row.intent, kind: item.memoryType,
          scope: id, documentId: row.binding.source, sourceReference: item.review.source_reference,
          application: "Ask PAIGE", source: "Entered in Ask PAIGE Memory", reason: "You chose to save this in " + label + "." });
      }
      const nextCursor = rows.length > pageSize ? rows[pageSize - 1].intent : undefined;
      return { scopes: [{ id, label, writable: choice.allowSave === true }], selections, nextCursor };
    },
    async prepareSource({ intent, scope: targetScope, content, kind, previous }) {
      if (!workspace.selected || !choice.allowSave || targetScope !== id || !uuid.test(intent)) throw new Error("Memory saving unavailable");
      const source = { contractVersion: 1, tenantId: choice.tenant, documentId: intent, revision: 1, contentSha256: hash(content) };
      mutation = { reference: { action: previous ? "correct" : "save", scope: id, intent,
        target: previous?.id ?? null, previous: previous?.updatedAt ?? null, originalIntent: previous?.intent ?? null }, source };
      return { scope: id, intent, memoryType: kind ?? previous?.kind ?? "preference", quote: content, reference: source };
    },
    async prepareRetirement(reference, selection) {
      if (!workspace.selected || reference.scope !== id || !selection.sourceReference) throw new Error("Retirement unavailable");
      return clientFor({ identity, choice, current: authorized, mutation: { reference, source: selection.sourceReference } });
    },
    async lookupOperation(intent, { recover, observeOnly = false, command } = {}) {
      if (!workspace.selected || !await authorized()) return null;
      const [operation] = await readRows(intent);
      if (!operation || operation.intent !== intent || operation.reference?.scope !== id) return null;
      if (recover && (!command || command.scope !== id || command.operation !== operation.reference.action ||
          (command.operation !== "save" && (command.id !== operation.reference.target ||
            command.updatedAt !== operation.reference.previous)))) return null;
      let state = operation.resolution;
      if (state === null && recover) {
        try {
          state = await observe(operation);
          if (state === null && !observeOnly) {
            // The destination arbiter waits for a concurrent original and
            // preserves its commit, or closes the exact intent without a write.
            await withResolutionTransaction(challenge => issue({
              identity, workingProject, purpose: "management", intent,
              operation: command.operation === "forget" ? "forget_paige_memory" : "record_paige_memory",
              argumentsDigest: operation.binding.argumentsDigest,
            }, challenge), "SELECT memory_authority.cancel_hosted_memory()", authorized).catch(() => {});
            state = await observe(operation);
          }
        } catch { return null; }
        if (!["committed","cancelled"].includes(state) || (observeOnly && !await authorized()) ||
            !await settle(intent, operation.binding, state)) return null;
      }
      if (state === null || !await authorized()) return null;
      return { ...operation.reference, documentId: operation.binding.source,
        status: state === "cancelled" ? "closed_without_effect" : state,
        terminalVerified: true, selectionVerified: true };
    } };
  }

  const consentedMemory = turn && {
    resolveTurn: turn.resolveTurn,
    readConsent: consent.readConsent,
    candidates: consent.candidates,
    async inspect(binding, intent) {
      const identity = { issuer: binding.issuer, subject: binding.subject };
      if (identity.issuer !== issuer || !matches(binding, binding.workingProject)) return null;
      const expected = { actor: binding.actor, chatId: binding.chat, scope: binding.scope, session: binding.session, turnId: binding.turnId };
      const current = async () => isDeepStrictEqual(await turn.resolveTurn(expected), binding);
      const client = clientFor({ identity, choice: binding, current, acceptedTurn: binding });
      return reviewed.inspectReviewedPaigeMemory(client, { actorId: binding.actor, tenantId: binding.tenant, isCurrent: () => true }, intent);
    },
  };
  const accountAllowed = (actor, scope) => accounts(`SELECT ask_memory_access.hosted_conversation_allowed(CAST(:actor AS uuid),:scope)`,
    { actor, scope });
  async function reconcileWithdrawal(identity, options) {
    if (identity.issuer !== issuer || typeof identity.subject !== "string" || !identity.subject ||
        identity.subject.length > 512 || !await withdrawal.isWithdrawn(identity)) throw new Error("Ask withdrawal is unconfirmed");
    const selections = new Map();
    async function effect(intent, phase) {
      const { state, selection } = await withResolutionTransaction(async challenge => {
        const ticket = JSON.parse(await accounts(`SELECT ask_memory_access.issue_hosted_cleanup(
          :issuer,:subject,CAST(:intent AS uuid),:phase,:xid,CAST(:pid AS integer))::text`,
        { ...identity, intent, phase, ...challenge }));
        return ticket?.selection ? ticket : null;
      }, "SELECT memory_authority.run_hosted_cleanup()");
      selections.set(intent, selection);
      return state;
    }
    return reconcileWithdrawnAdmissions({
      list: async (after, limit) => JSON.parse(await accounts(`SELECT ask_memory_access.hosted_withdrawal_batch(
        :issuer,:subject,CAST(:after AS uuid),CAST(:limit AS integer))::text`, { ...identity, after, limit })),
      cancelOrObserve: intent => effect(intent, "cancel"),
      readTerminal: intent => effect(intent, "observe"),
      retire: intent => effect(intent, "retire"),
      async settle(intent, state) {
        const selection = selections.get(intent);
        if (!selection || !await settle(intent, selection, state)) throw new Error("Withdrawal settlement unconfirmed");
      },
    }, options);
  }
  return { enterpriseMemory: { resolve, reviewed, consentStore: consent }, accountWithdrawal: withdrawal,
    turn, consentedMemory, accountAllowed, reconcileWithdrawal, productionScope: organization + "/" + names };
}
