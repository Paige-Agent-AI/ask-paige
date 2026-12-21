// Only a separately scoped Accounts executor is eligible here. Its authenticated
// caller supplies the identity; an email address or an account number is insufficient.
export function createMemoryConsentStore({ execute, issuer }) {
  if (typeof execute !== 'function' || typeof issuer !== 'string' || issuer.length === 0) throw new Error('Missing consent binding');
  function parameters(identity, workingProject) {
    if (identity?.issuer !== issuer || typeof identity.subject !== 'string' || !identity.subject ||
        identity.subject.length > 512 || (workingProject !== null &&
        (typeof workingProject !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(workingProject)))) {
      throw new Error('Invalid workspace selection');
    }
    return [{name:'issuer',value:{stringValue:issuer}},{name:'subject',value:{stringValue:identity.subject}},
      {name:'project',value:workingProject===null?{isNull:true}:{stringValue:workingProject}}];
  }
  const args=':issuer,:subject,CAST(:project AS text)';
  async function one(sql,params) {
    const rows=(await execute(sql,params))?.records;
    if (rows?.length!==1 || rows[0].length!==1) throw new Error('Consent read unavailable');
    return rows[0][0];
  }
  return {
    async readWorkspace(identity) {
      const params=parameters(identity,null).filter(parameter=>parameter.name!=='project');
      const field=await one('SELECT ask_memory_access.read_workspace(:issuer,:subject)::text',params);
      return field.isNull===true?null:JSON.parse(field.stringValue);
    },
    async readConsent(binding) {
      const field=await one('SELECT ask_memory_access.read_consent('+args+')::text',parameters(binding,binding.workingProject));
      if(field.isNull===true) return null;
      return JSON.parse(field.stringValue);
    },
    async candidates(binding) {
      const result=await execute('SELECT to_jsonb(r)::text FROM ask_memory_access.recall_candidates('+args+') r',parameters(binding,binding.workingProject));
      const rows=result?.records;
      if(!Array.isArray(rows)||rows.length>8||rows.some(row=>row.length!==1||typeof row[0].stringValue!=='string')) throw new Error('Incomplete recall candidates');
      return rows.map(row=>JSON.parse(row[0].stringValue));
    },
    async change(identity,workingProject,{expectedVersion,allowSave,allowReply,selectWorkspace=false}) {
      if(typeof allowSave!=='boolean' || typeof allowReply!=='boolean' || (allowReply && !allowSave) ||
         typeof selectWorkspace!=='boolean' ||
         (expectedVersion!==null && (typeof expectedVersion!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(expectedVersion)))) throw new Error('Invalid consent change');
      const params=parameters(identity,workingProject);
      params.push({name:'expected',value:expectedVersion===null?{isNull:true}:{stringValue:expectedVersion}},
        {name:'save',value:{booleanValue:allowSave}},{name:'reply',value:{booleanValue:allowReply}},
        {name:'selectWorkspace',value:{booleanValue:selectWorkspace}});
      const result=await one('SELECT ask_memory_access.change_consent('+args+',CAST(:expected AS uuid),:save,:reply,:selectWorkspace)::text',params);
      if(typeof result.stringValue!=='string'||!result.stringValue) throw new Error('Consent change unconfirmed');
      return result.stringValue;
    }
  };
}
