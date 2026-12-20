-- Additive private production pilot control. No allowance or role is created by this migration.
BEGIN;

CREATE TABLE IF NOT EXISTS cloud_accounts.ask_voice_allowances (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  account_id uuid NOT NULL,
  character_limit integer NOT NULL CHECK (character_limit > 0),
  reserved_characters integer NOT NULL DEFAULT 0 CHECK (reserved_characters BETWEEN 0 AND character_limit),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS cloud_accounts.ask_voice_claims (
  allowance_id uuid NOT NULL REFERENCES cloud_accounts.ask_voice_allowances (id),
  request_id uuid NOT NULL,
  character_count integer NOT NULL CHECK (character_count BETWEEN 1 AND 2000),
  text_sha256 text NOT NULL CHECK (text_sha256 ~ '^[a-f0-9]{64}$'),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (allowance_id, request_id)
);

REVOKE ALL ON cloud_accounts.ask_voice_allowances, cloud_accounts.ask_voice_claims FROM PUBLIC, paige_cloud_account_runtime;

CREATE OR REPLACE FUNCTION cloud_accounts.reserve_ask_voice(
  allowance uuid, issuer text, subject text, org uuid, request_id uuid, characters integer, digest text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor uuid;
  seat cloud_accounts.ask_voice_allowances%ROWTYPE;
BEGIN
  IF allowance IS NULL OR request_id IS NULL OR characters IS NULL OR characters NOT BETWEEN 1 AND 2000
    OR org IS NULL OR digest IS NULL OR digest !~ '^[a-f0-9]{64}$' THEN
    RETURN 'denied';
  END IF;
  actor := cloud_accounts.find_verified_identity(issuer, subject);
  IF actor IS NULL THEN RETURN 'denied'; END IF;

  SELECT a.* INTO seat FROM cloud_accounts.ask_voice_allowances AS a
  WHERE a.id = allowance AND a.organization_id = org AND a.account_id = actor
  FOR UPDATE;
  IF NOT FOUND OR seat.revoked_at IS NOT NULL OR seat.expires_at <= clock_timestamp() THEN RETURN 'denied'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM cloud_accounts.memberships AS m
    JOIN cloud_accounts.registry_grants AS g ON g.organization_id = m.organization_id AND g.account_id = m.account_id
    JOIN cloud_accounts.registry_targets AS t ON t.organization_id = g.organization_id AND t.project_id = g.project_id
    WHERE m.organization_id = org AND m.account_id = actor AND m.revoked_at IS NULL
      AND t.project_id = 'ask-paige' AND t.application_id = 'ask-paige' AND t.environment_id = 'production'
  ) THEN RETURN 'denied'; END IF;

  IF EXISTS (
    SELECT 1 FROM cloud_accounts.ask_voice_claims AS c
    WHERE c.allowance_id = seat.id AND c.request_id = reserve_ask_voice.request_id
  ) THEN RETURN 'duplicate'; END IF;
  IF characters > seat.character_limit - seat.reserved_characters THEN RETURN 'limit'; END IF;

  INSERT INTO cloud_accounts.ask_voice_claims (allowance_id, request_id, character_count, text_sha256)
  VALUES (seat.id, request_id, characters, digest);
  UPDATE cloud_accounts.ask_voice_allowances AS a SET reserved_characters = a.reserved_characters + characters
  WHERE a.id = seat.id;
  RETURN 'accepted:' || floor(extract(epoch FROM seat.expires_at) * 1000)::bigint::text;
END;
$$;

REVOKE EXECUTE ON FUNCTION cloud_accounts.reserve_ask_voice(uuid, text, text, uuid, uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cloud_accounts.reserve_ask_voice(uuid, text, text, uuid, uuid, integer, text) TO paige_cloud_account_runtime;

COMMIT;
