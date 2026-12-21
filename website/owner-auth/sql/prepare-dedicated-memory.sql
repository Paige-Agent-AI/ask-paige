-- Initial transaction on the dedicated database. Runtime activation is separate.
-- A prior installation must be inspected before running this migration again.
DO $guard$
BEGIN
  IF current_database() <> 'paige_enterprise_memory'
     OR NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = current_database()
                    AND datdba = current_user::regrole)
     OR EXISTS (SELECT 1 FROM pg_database d
                CROSS JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) p
                WHERE d.datname = current_database() AND p.grantee <> d.datdba)
     OR to_regnamespace('auth') IS NOT NULL OR to_regnamespace('extensions') IS NOT NULL
     OR to_regrole('paige_memory_runtime') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected dedicated Memory installation state';
  END IF;
END
$guard$;

-- step
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- step
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- step
CREATE ROLE paige_memory_runtime NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS NOSUPERUSER NOREPLICATION;

-- step
CREATE SCHEMA extensions;

-- step
CREATE EXTENSION vector WITH SCHEMA extensions;

-- step
DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'paige_memory_runtime'
                 AND NOT (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR rolinherit))
     OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member = 'paige_memory_runtime'::regrole)
     OR has_database_privilege('paige_memory_runtime', current_database(), 'CONNECT')
     OR has_schema_privilege('paige_memory_runtime', 'public', 'USAGE')
     OR has_schema_privilege('paige_memory_runtime', 'extensions', 'USAGE')
     OR NOT EXISTS (SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
                    WHERE e.extname='vector' AND n.nspname='extensions') THEN
    RAISE EXCEPTION 'Memory bootstrap isolation check failed';
  END IF;
END
$verify$;
