-- Run only on an already active database under its existing runtime role.
-- This reads catalog metadata. It neither resolves nor calls protected functions.
WITH required(signature) AS (VALUES
 ('auth.uid()'), ('auth.role()'),
 ('cloud_accounts.find_verified_identity(text,text)'),
 ('cloud_accounts.registry_list_applications(uuid,uuid,text)'),
 ('public.read_tenant_knowledge(uuid,uuid,integer,integer)'),
 ('public.record_paige_memory(text,text,uuid,jsonb,boolean,text,uuid,uuid,jsonb)'),
 ('public.get_paige_memory(text[],integer,uuid,uuid,jsonb)'),
 ('public.forget_paige_memory(uuid,uuid,uuid,jsonb)')
), routines AS (
 SELECT n.oid AS schema_id, p.oid AS routine_id,
        n.nspname || '.' || p.proname || '(' ||
        replace(pg_catalog.oidvectortypes(p.proargtypes), ', ', ',') || ')' AS signature
 FROM pg_catalog.pg_namespace n JOIN pg_catalog.pg_proc p ON p.pronamespace = n.oid
 WHERE n.nspname IN ('auth', 'cloud_accounts', 'public')
)
SELECT required.signature, routines.routine_id IS NOT NULL AS installed,
       coalesce(pg_catalog.has_schema_privilege(current_user, routines.schema_id, 'USAGE'), false)
       AND coalesce(pg_catalog.has_function_privilege(current_user, routines.routine_id, 'EXECUTE'), false) AS callable
FROM required LEFT JOIN routines USING (signature)
ORDER BY required.signature;
