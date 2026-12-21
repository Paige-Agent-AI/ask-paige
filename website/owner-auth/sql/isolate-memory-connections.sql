-- Run as the current database owner in one transaction. The three incumbent
-- databases belong to that same owner. Capture only privilege metadata.
DO $preflight$
BEGIN
  IF current_database() <> 'paige_enterprise_memory'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='paige_memory_runtime' AND NOT rolcanlogin)
    OR (SELECT count(*) FROM pg_database d WHERE datname IN ('paige_cloud','postgres','template1')
        AND datdba=current_user::regrole AND datallowconn AND EXISTS (
        SELECT FROM aclexplode(coalesce(datacl,acldefault('d',datdba))) a
        WHERE a.grantee=0 AND a.privilege_type='CONNECT' AND NOT a.is_grantable)) <> 3 THEN
    RAISE EXCEPTION 'Connection policy preimage changed';
  END IF;
END
$preflight$;
-- step
CREATE SCHEMA memory_installation;
-- step
REVOKE ALL ON SCHEMA memory_installation FROM PUBLIC;
-- step
CREATE TABLE memory_installation.connect_before AS
SELECT d.oid AS db, d.datname, r.oid AS actor, r.rolname,
  has_database_privilege(r.oid,d.oid,'CONNECT') AS connected,
  has_database_privilege(r.oid,d.oid,'TEMP') AS temporary,
  has_database_privilege(r.oid,d.oid,'CREATE') AS can_create,
  EXISTS (SELECT FROM aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a
          WHERE a.grantee=r.oid AND a.privilege_type='CONNECT') AS explicitly_connected
FROM pg_roles r CROSS JOIN pg_database d
WHERE d.datname IN ('paige_cloud','postgres','template1');
-- step
REVOKE ALL ON TABLE memory_installation.connect_before FROM PUBLIC;
-- step
DO $change$
DECLARE dest record; candidate record;
BEGIN
  FOR dest IN SELECT DISTINCT db,datname FROM memory_installation.connect_before ORDER BY datname LOOP
    FOR candidate IN SELECT rolname FROM memory_installation.connect_before
        WHERE db=dest.db AND rolname<>'paige_memory_runtime' AND connected AND NOT explicitly_connected
        ORDER BY rolname LOOP
      EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',dest.datname,candidate.rolname);
    END LOOP;
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM PUBLIC',dest.datname);
  END LOOP;
  IF EXISTS (SELECT FROM memory_installation.connect_before b
      WHERE has_database_privilege(actor,db,'CONNECT') IS DISTINCT FROM (connected AND rolname<>'paige_memory_runtime')
         OR has_database_privilege(actor,db,'TEMP') IS DISTINCT FROM temporary
         OR has_database_privilege(actor,db,'CREATE') IS DISTINCT FROM can_create)
    OR EXISTS (SELECT FROM pg_roles r WHERE NOT EXISTS (
        SELECT FROM memory_installation.connect_before b WHERE b.actor=r.oid)) THEN
    RAISE EXCEPTION 'An incumbent connection, temp or create privilege changed';
  END IF;
END
$change$;
