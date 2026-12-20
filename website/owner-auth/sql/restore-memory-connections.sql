-- Recovery immediately after a failed connection check. First disable the
-- dedicated login. Keep the protected preimage for subsequent inspection.
DO $restore$
DECLARE dest record; candidate record;
BEGIN
  IF current_database()<>'paige_enterprise_memory'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='paige_memory_runtime' AND NOT rolcanlogin)
    OR EXISTS (SELECT FROM memory_installation.connect_before b
        LEFT JOIN pg_roles r ON r.oid=b.actor LEFT JOIN pg_database d ON d.oid=b.db
        WHERE b.rolname IS DISTINCT FROM r.rolname OR b.datname IS DISTINCT FROM d.datname)
    THEN RAISE EXCEPTION 'Recovery preimage changed'; END IF;
  FOR dest IN SELECT DISTINCT db,datname FROM memory_installation.connect_before LOOP
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO PUBLIC',dest.datname);
    FOR candidate IN SELECT rolname FROM memory_installation.connect_before
        WHERE db=dest.db AND rolname<>'paige_memory_runtime' AND connected AND NOT explicitly_connected LOOP
      EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM %I',dest.datname,candidate.rolname);
    END LOOP;
  END LOOP;
  IF EXISTS (SELECT FROM memory_installation.connect_before b WHERE
      has_database_privilege(actor,db,'CONNECT') IS DISTINCT FROM connected
      OR has_database_privilege(actor,db,'TEMP') IS DISTINCT FROM temporary
      OR has_database_privilege(actor,db,'CREATE') IS DISTINCT FROM can_create) THEN
    RAISE EXCEPTION 'Connection recovery verification failed';
  END IF;
END
$restore$;
