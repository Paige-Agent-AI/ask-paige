-- Additive, idempotent self-service Ask PAIGE customer registration.
-- Every verified customer is auto-provisioned a private workspace (member role,
-- never owner). No manual grants, no email allowlists. SECURITY DEFINER so the
-- registration service can provision without holding owner privileges.
BEGIN;

CREATE OR REPLACE FUNCTION cloud_accounts.register_ask_customer(
  issuer text, subject text, verified_email text,
  org uuid, project text, app text, env text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE actor uuid;
BEGIN
  IF length(coalesce(issuer,'')) = 0 OR length(coalesce(subject,'')) = 0 OR length(coalesce(verified_email,'')) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'verified identity required';
  END IF;
  actor := cloud_accounts.record_verified_identity(issuer, subject, verified_email);

  -- Membership in the Ask organization as a member (preserve any existing owner role).
  INSERT INTO cloud_accounts.memberships (organization_id, account_id, role)
  VALUES (org, actor, 'member')
  ON CONFLICT (organization_id, account_id) DO NOTHING;

  -- Ensure the Ask project/application/environment/target exist (idempotent).
  INSERT INTO cloud_accounts.registry_projects (organization_id, id, name)
  VALUES (org, project, 'Ask PAIGE') ON CONFLICT (organization_id, id) DO NOTHING;
  INSERT INTO cloud_accounts.registry_grants (organization_id, project_id, account_id, role)
  VALUES (org, project, actor, 'member') ON CONFLICT DO NOTHING;
  INSERT INTO cloud_accounts.registry_applications (organization_id, project_id, id, name, kind)
  VALUES (org, project, app, 'Ask PAIGE', 'application') ON CONFLICT DO NOTHING;
  INSERT INTO cloud_accounts.registry_environments (organization_id, project_id, id)
  VALUES (org, project, env) ON CONFLICT DO NOTHING;
  INSERT INTO cloud_accounts.registry_targets (organization_id, project_id, application_id, environment_id)
  VALUES (org, project, app, env) ON CONFLICT DO NOTHING;

  RETURN actor;
END;
$$;

REVOKE EXECUTE ON FUNCTION cloud_accounts.register_ask_customer(text, text, text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cloud_accounts.register_ask_customer(text, text, text, uuid, text, text, text) TO paige_cloud_account_runtime;

COMMIT;