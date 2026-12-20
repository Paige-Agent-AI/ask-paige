-- Read-only metadata. Run only on a verified, already active database under
-- the actual runtime role. Do not connect merely to wake a paused database.
-- The result discloses capabilities only. A true result is not a customer grant.
WITH required(signature) AS (VALUES
 ('auth.uid()'), ('auth.role()'),
 ('cloud_accounts.find_verified_identity(text,text)'),
 ('cloud_accounts.registry_list_applications(uuid,uuid,text)'),
 ('public.read_tenant_knowledge(uuid,uuid,integer,integer)'),
 ('public.record_paige_memory(text,text,uuid,jsonb,boolean,text,uuid,uuid,jsonb)'),
 ('public.get_paige_memory(text[],integer,uuid,uuid,jsonb)'),
 ('public.forget_paige_memory(uuid,uuid,uuid,jsonb)')
), inspected AS (
 SELECT signature, to_regprocedure(signature) AS routine FROM required
)
SELECT signature, routine IS NOT NULL AS installed,
       coalesce(has_function_privilege(current_user, routine, 'EXECUTE'), false) AS executable
FROM inspected ORDER BY signature;
