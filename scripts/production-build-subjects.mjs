import { appendFileSync } from 'node:fs';

const repositoryId = '1474828190';
const repository = 'paige-agent-ai/ask-paige';
const workflowPath = '.github/workflows/ask-commercial-ci.yml';
const productionRef = 'refs/heads/ask-production';

function isPositiveSafeDecimal(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 && String(number) === value;
}

function artifact(label, id, digest) {
  if (!isPositiveSafeDecimal(id) || digest?.length !== 64 || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error(`The ${label} artifact upload did not return a valid ID and SHA-256.`);
  }
  return { name: `paige-cloud/${label}/${id}`, digest: `sha256:${digest}` };
}

export function productionBuildSubjects(env) {
  if (env.GITHUB_REPOSITORY_ID !== repositoryId || env.GITHUB_REPOSITORY?.toLowerCase() !== repository
      || env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REF !== productionRef
      || env.GITHUB_REF_PROTECTED !== 'true'
      || env.GITHUB_WORKFLOW_REF !== `${env.GITHUB_REPOSITORY}/${workflowPath}@${productionRef}`) {
    throw new Error('Build attestations require the protected Ask PAIGE production push workflow.');
  }

  const commit = env.GITHUB_SHA;
  const runId = env.GITHUB_RUN_ID;
  const runAttempt = env.GITHUB_RUN_ATTEMPT;
  if (commit?.length !== 40 || !/^(?!0{40}$)[0-9a-f]{40}$/.test(commit)
      || env.SOURCE_SHA !== commit || env.GITHUB_WORKFLOW_SHA !== commit
      || !isPositiveSafeDecimal(runId) || !isPositiveSafeDecimal(runAttempt)) {
    throw new Error('The production commit or workflow attempt could not be verified.');
  }

  const app = artifact('app', env.APP_ARTIFACT_ID, env.APP_ARTIFACT_DIGEST);
  const site = artifact('site', env.SITE_ARTIFACT_ID, env.SITE_ARTIFACT_DIGEST);
  if (env.APP_ARTIFACT_ID === env.SITE_ARTIFACT_ID || app.digest === site.digest) {
    throw new Error('The production app and website must be separate uploaded artifacts.');
  }

  return { app, site, runAttempt };
}

if (import.meta.main) {
  const { app, site, runAttempt } = productionBuildSubjects(process.env);
  const outputs = [
    `app_subject_name=${app.name}`,
    `app_subject_digest=${app.digest}`,
    `site_subject_name=${site.name}`,
    `site_subject_digest=${site.digest}`,
    `build_attempt=${runAttempt}`,
  ];
  appendFileSync(process.env.GITHUB_OUTPUT, outputs.join('\n') + '\n');
}
