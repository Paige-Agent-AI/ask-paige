// Server-only transport for the three original reviewed Memory overloads.
// executeSelected must use the existing authenticated native SQL transaction and
// hold the customer's source/project/operation grant through execution. It must
// refuse unknown selections. Never set auth claims from an HTTP body here.
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

const caller = `WITH identity AS MATERIALIZED (
  SELECT cloud_accounts.find_verified_identity(:issuer, :subject) AS account_id,
         auth.uid() AS native_actor
), eligible AS MATERIALIZED (
  SELECT native_actor FROM identity
  WHERE auth.role() = 'authenticated' AND native_actor = account_id
    AND EXISTS (
      SELECT 1 FROM cloud_accounts.registry_list_applications(account_id, CAST(:org AS uuid), :registryProject) AS entry(value)
      WHERE (CAST(NULLIF(value, '') AS jsonb)->>'id') = :application
        AND (CAST(NULLIF(value, '') AS jsonb)->'environments') @> jsonb_build_array(CAST(:environment AS text))
    )
)`;

const calls = Object.freeze({
  get_paige_memory: "public.get_paige_memory(NULL::text[], 1, NULL::uuid, NULL::uuid, payload->'p_review')",
  record_paige_memory: `public.record_paige_memory(payload->>'p_memory_type', payload->>'p_content',
    CAST(payload->>'p_source_thread_id' AS uuid), '{}'::jsonb, CAST(payload->>'p_supersede_prior' AS boolean),
    'confirmed', NULL::uuid, NULL::uuid, payload->'p_review')`,
  forget_paige_memory: "public.forget_paige_memory(CAST(payload->>'p_id' AS uuid), NULL::uuid, NULL::uuid, payload->'p_review')",
});

// Only the signed-in server selects the registration. A deployment project is
// distinct from the customer's working project or source selection.
export function createReviewedPostgresClient({ identity, deployment, tenant, executeSelected }) {
  if (!identity?.issuer || !identity.subject || !uuid(tenant) || !uuid(deployment?.organization) ||
      !deployment.project || !deployment.application || !deployment.environment ||
      typeof executeSelected !== "function") throw new Error("No verified Memory database binding");
  const parameters = { issuer: identity.issuer, subject: identity.subject, tenant, org: deployment.organization,
    registryProject: deployment.project, application: deployment.application, environment: deployment.environment };
  return {
    async getScope() {
      const row = await executeSelected({ operation: "scope", sql: caller +
        ` SELECT jsonb_build_object('actorId', native_actor, 'tenantId',
          public.get_paige_memory(NULL::text[], 1, NULL::uuid, NULL::uuid,
          jsonb_build_object('schema_version', 1, 'expected_actor', native_actor, 'expected_tenant', CAST(:tenant AS uuid),
                             'intent_id', gen_random_uuid()))->>'tenant_id') AS result FROM eligible`, parameters });
      if (!uuid(row?.actorId) || row.tenantId !== tenant) throw new Error("Memory account unavailable");
      return row;
    },
    async rpc(operation, args) {
      if (!Object.hasOwn(calls, operation) || !uuid(args?.p_review?.expected_actor) ||
          args.p_review.expected_tenant !== tenant || args.p_user_id !== null || args.p_tenant_id !== null)
        throw new Error("Unrecognized reviewed selection");
      const sql = caller + ", request AS (SELECT CAST(:args AS jsonb) AS payload)" +
        " SELECT to_jsonb(" + calls[operation] + ") AS result FROM eligible CROSS JOIN request" +
        " WHERE native_actor = CAST(payload->'p_review'->>'expected_actor' AS uuid)" +
        " AND CAST(:tenant AS uuid) = CAST(payload->'p_review'->>'expected_tenant' AS uuid)";
      const data = await executeSelected({ operation, review: structuredClone(args.p_review), sql,
        parameters: { ...parameters, args: JSON.stringify(args) } });
      if (data == null) throw new Error("Memory operation unavailable");
      return { data, error: null };
    },
  };
}
