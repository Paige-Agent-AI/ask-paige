-- Run with psql in a new, disposable local database named ask_voice_fixture.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'ask_voice_fixture' OR inet_server_addr() IS DISTINCT FROM inet '127.0.0.1' THEN
    RAISE EXCEPTION 'A disposable loopback voice fixture is required';
  END IF;
END $$;

CREATE ROLE paige_cloud_account_runtime NOLOGIN;
CREATE ROLE voice_fixture_guest NOLOGIN;
CREATE SCHEMA cloud_accounts;
GRANT USAGE ON SCHEMA cloud_accounts TO paige_cloud_account_runtime, voice_fixture_guest;
CREATE TABLE cloud_accounts.memberships (organization_id uuid, account_id uuid, revoked_at timestamptz);
CREATE TABLE cloud_accounts.registry_grants (organization_id uuid, project_id text, account_id uuid);
CREATE TABLE cloud_accounts.registry_targets (organization_id uuid, project_id text, application_id text, environment_id text);
CREATE FUNCTION cloud_accounts.find_verified_identity(issuer text, subject text) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN issuer = 'fixture-issuer' AND subject = 'fixture-owner' THEN 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid END;
$$;
\ir sql/019-ask-voice-allowance.sql

INSERT INTO cloud_accounts.memberships VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO cloud_accounts.registry_grants VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ask-paige', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
INSERT INTO cloud_accounts.registry_targets VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ask-paige', 'ask-paige', 'production');
INSERT INTO cloud_accounts.ask_voice_allowances (id, organization_id, account_id, character_limit, expires_at)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10, now() + interval '1 hour'),
       ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10, now() - interval '1 hour');

SET ROLE paige_cloud_account_runtime;
DO $$
DECLARE
  org uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  allowance uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  first_request uuid := '11111111-1111-4111-8111-111111111111';
  next_request uuid := '22222222-2222-4222-8222-222222222222';
BEGIN
  IF has_table_privilege('cloud_accounts.ask_voice_allowances', 'UPDATE') OR
     has_table_privilege('cloud_accounts.ask_voice_claims', 'SELECT') OR
     has_function_privilege('voice_fixture_guest', 'cloud_accounts.reserve_ask_voice(uuid,text,text,uuid,uuid,integer,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Voice custody grants exceeded';
  END IF;
  IF cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'foreign-owner', org, first_request, 7, repeat('a', 64)) <> 'denied' OR
     cloud_accounts.reserve_ask_voice('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'fixture-issuer', 'fixture-owner', org, first_request, 7, repeat('a', 64)) <> 'denied' OR
     cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'fixture-owner', org, first_request, 7, 'no-digest') <> 'denied' OR
     cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'fixture-owner', org, first_request, 7, repeat('a', 64)) NOT LIKE 'accepted:%' OR
     cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'fixture-owner', org, first_request, 7, repeat('a', 64)) <> 'duplicate' OR
     cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'fixture-owner', org, first_request, 2, repeat('b', 64)) <> 'duplicate' OR
     cloud_accounts.reserve_ask_voice(allowance, 'fixture-issuer', 'fixture-owner', org, next_request, 4, repeat('b', 64)) <> 'limit' THEN
    RAISE EXCEPTION 'Voice allowance contract failed';
  END IF;
END $$;
RESET ROLE;

UPDATE cloud_accounts.memberships SET revoked_at = now();
SET ROLE paige_cloud_account_runtime;
DO $$ BEGIN
  IF cloud_accounts.reserve_ask_voice('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'fixture-issuer', 'fixture-owner',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '22222222-2222-4222-8222-222222222222', 3, repeat('b', 64)) <> 'denied' THEN
    RAISE EXCEPTION 'Revoked membership still has access';
  END IF;
END $$;
RESET ROLE;

DO $$ BEGIN
  IF (SELECT sum(reserved_characters) FROM cloud_accounts.ask_voice_allowances) <> 7 OR
     (SELECT count(*) FROM cloud_accounts.ask_voice_claims) <> 1 THEN
    RAISE EXCEPTION 'Unexpected voice debits';
  END IF;
END $$;
