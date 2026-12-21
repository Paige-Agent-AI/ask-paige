-- Account deletion: revoke the customer's Ask membership and project grants.
BEGIN;
CREATE OR REPLACE FUNCTION cloud_accounts.revoke_ask_customer(actor uuid, org uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  UPDATE cloud_accounts.memberships SET revoked_at = now()
  WHERE organization_id = org AND account_id = actor AND revoked_at IS NULL;
  DELETE FROM cloud_accounts.registry_grants WHERE organization_id = org AND account_id = actor;
END;
$$;
REVOKE EXECUTE ON FUNCTION cloud_accounts.revoke_ask_customer(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cloud_accounts.revoke_ask_customer(uuid, uuid) TO paige_cloud_account_runtime;
COMMIT;