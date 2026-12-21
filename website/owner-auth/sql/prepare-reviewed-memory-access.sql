-- Account-side prerequisite for reviewed Memory. Run all steps in ONE transaction.
-- Install only as the owner of the original registry authorization function.
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.oid = pg_catalog.to_regprocedure('cloud_accounts.registry_list_applications(uuid,uuid,text)')
      AND p.proowner = current_user::regrole
  ) THEN
    RAISE EXCEPTION 'Memory requires the original registry installation owner';
  END IF;
END
$guard$;

-- step
CREATE SCHEMA ask_memory_access;

-- step
REVOKE ALL ON SCHEMA ask_memory_access FROM PUBLIC;

-- step
CREATE TABLE ask_memory_access.installation (
  singleton boolean PRIMARY KEY CHECK (singleton),
  issuer text NOT NULL CHECK (length(issuer) BETWEEN 1 AND 512),
  organization_id uuid NOT NULL
);

-- step
REVOKE ALL ON TABLE ask_memory_access.installation FROM PUBLIC;

-- step
CREATE FUNCTION ask_memory_access.lock_registered_customer(
  verified_issuer text, verified_subject text, expected_actor uuid
) RETURNS uuid
LANGUAGE sql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT a.id
  FROM ask_memory_access.installation i
  JOIN cloud_accounts.accounts a ON a.identity_issuer = i.issuer
  JOIN cloud_accounts.memberships m ON m.account_id = a.id AND m.organization_id = i.organization_id
  JOIN cloud_accounts.registry_grants g ON g.organization_id = m.organization_id
    AND g.account_id = a.id AND g.project_id = 'ask-paige'
  JOIN cloud_accounts.registry_targets t ON t.organization_id = g.organization_id
    AND t.project_id = g.project_id AND t.application_id = 'ask-paige' AND t.environment_id = 'production'
  WHERE i.singleton AND i.issuer = verified_issuer AND a.identity_subject = verified_subject
    AND a.id = expected_actor AND m.revoked_at IS NULL
  FOR SHARE OF i, a, m, g, t
$function$;

-- step
REVOKE ALL ON FUNCTION ask_memory_access.lock_registered_customer(text,text,uuid) FROM PUBLIC;

-- step
DO $verify$
DECLARE extra boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM (
      SELECT nspowner AS owner_id, coalesce(nspacl, acldefault('n', nspowner)) AS grants
        FROM pg_namespace WHERE nspname = 'ask_memory_access'
      UNION ALL
      SELECT relowner, coalesce(relacl, acldefault('r', relowner))
        FROM pg_class WHERE oid = 'ask_memory_access.installation'::regclass
      UNION ALL
      SELECT proowner, coalesce(proacl, acldefault('f', proowner))
        FROM pg_proc WHERE oid = 'ask_memory_access.lock_registered_customer(text,text,uuid)'::regprocedure
    ) obj CROSS JOIN LATERAL aclexplode(obj.grants) acl
    WHERE acl.grantee <> obj.owner_id
  ) INTO extra;
  IF extra THEN RAISE EXCEPTION 'Unexpected access on Memory installation'; END IF;
END
$verify$;
