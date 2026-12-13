import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productionBuildSubjects } from './production-build-subjects.mjs';

const repository = 'Paige-Agent-AI/ask-paige';
const workflow = '.github/workflows/ask-commercial-ci.yml';
const ref = 'refs/heads/ask-production';
const commit = 'a'.repeat(40);
const env = {
  GITHUB_REPOSITORY: repository,
  GITHUB_REPOSITORY_ID: '1474828190',
  GITHUB_WORKFLOW_REF: `${repository}/${workflow}@${ref}`,
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: ref,
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_SHA: commit,
  GITHUB_WORKFLOW_SHA: commit,
  SOURCE_SHA: commit,
  GITHUB_RUN_ID: '49064648767',
  GITHUB_RUN_ATTEMPT: '2',
  APP_ARTIFACT_ID: '1234',
  APP_ARTIFACT_DIGEST: 'b'.repeat(64),
  SITE_ARTIFACT_ID: '5678',
  SITE_ARTIFACT_DIGEST: 'c'.repeat(64),
};

test('binds the exact production GitHub attempt to the two upload outputs', () => {
  assert.deepEqual(productionBuildSubjects(env), {
    app: { name: `paige-cloud/app/${env.APP_ARTIFACT_ID}`, digest: `sha256:${env.APP_ARTIFACT_DIGEST}` },
    site: { name: `paige-cloud/site/${env.SITE_ARTIFACT_ID}`, digest: `sha256:${env.SITE_ARTIFACT_DIGEST}` },
    runAttempt: env.GITHUB_RUN_ATTEMPT,
  });
  assert.equal(productionBuildSubjects({ ...env, GITHUB_RUN_ATTEMPT: '3' }).runAttempt, '3');
});

test('refuses another repository, event, branch, or workflow and ambiguous revisions', () => {
  for (const override of [
    { GITHUB_REPOSITORY_ID: '1491701857' },
    { GITHUB_REPOSITORY: 'Paige-Agent-AI/other' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/ask-commercial-review' },
    { GITHUB_REF_PROTECTED: 'false' },
    { GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/other.yml@${ref}` },
    { SOURCE_SHA: 'c'.repeat(40) },
    { GITHUB_WORKFLOW_SHA: 'c'.repeat(40) },
    { GITHUB_SHA: '0'.repeat(40), GITHUB_WORKFLOW_SHA: '0'.repeat(40), SOURCE_SHA: '0'.repeat(40) },
    { GITHUB_RUN_ID: '' },
    { GITHUB_RUN_ATTEMPT: '02' },
    { GITHUB_RUN_ATTEMPT: '2\n' },
  ]) assert.throws(() => productionBuildSubjects({ ...env, ...override }));
});

test('refuses missing, malformed, or reused upload results', () => {
  for (const override of [
    { APP_ARTIFACT_ID: undefined },
    { APP_ARTIFACT_ID: '0' },
    { SITE_ARTIFACT_ID: '\n1' },
    { SITE_ARTIFACT_ID: '1\n' },
    { SITE_ARTIFACT_ID: '9007199254740992' },
    { SITE_ARTIFACT_DIGEST: 'abc' },
    { APP_ARTIFACT_DIGEST: env.APP_ARTIFACT_DIGEST + '\n' },
    { APP_ARTIFACT_DIGEST: 'B'.repeat(64) },
    { SITE_ARTIFACT_ID: env.APP_ARTIFACT_ID },
    { SITE_ARTIFACT_DIGEST: env.APP_ARTIFACT_DIGEST },
  ]) assert.throws(() => productionBuildSubjects({ ...env, ...override }));
});
