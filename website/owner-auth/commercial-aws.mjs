import { createHmac } from 'node:crypto';
import {
  CognitoIdentityProviderClient, GetUserCommand, InitiateAuthCommand, RespondToAuthChallengeCommand,
  RevokeTokenCommand, SignUpCommand, ConfirmSignUpCommand, ResendConfirmationCodeCommand,
  ForgotPasswordCommand, ConfirmForgotPasswordCommand, DeleteUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { RDSDataClient, ExecuteStatementCommand } from '@aws-sdk/client-rds-data';
import { createCommercialAuth } from './commercial.mjs';
import { configureHostedVoice } from './voice/hosted.mjs';

const { COGNITO_CLIENT_ID: client, COGNITO_SECRET_PARAMETER: parameter, COGNITO_USER_POOL: pool, AWS_REGION: region,
  ASK_SCOPE_ORG: org, CLOUD_DB_CLUSTER_ARN: cluster, CLOUD_DB_RUNTIME_SECRET_ARN: dbSecret, CLOUD_DB_NAME: dbName } = process.env;
const project = process.env.ASK_SCOPE_PROJECT || 'ask-paige';
const app = process.env.ASK_SCOPE_APPLICATION || 'ask-paige';
const env = process.env.ASK_SCOPE_ENVIRONMENT || 'production';
const sdk = new CognitoIdentityProviderClient({ maxAttempts: 1 });
const parameters = new SSMClient({ maxAttempts: 1 });
const rds = new RDSDataClient({ maxAttempts: 1 });
const issuer = `https://cognito-idp.${region}.amazonaws.com/${pool}`;
if (!parameter || !pool || !region || !org || !cluster || !dbSecret) throw new Error('Commercial auth configuration is incomplete.');

let secret;
async function readSecret() {
  if (secret) return secret;
  const r = await parameters.send(new GetParameterCommand({ Name: parameter, WithDecryption: true }), { abortSignal: AbortSignal.timeout(4500) });
  if (r.Parameter?.Type !== 'SecureString' || !r.Parameter?.Value) throw new Error('The sign-in credential is unavailable.');
  secret = r.Parameter.Value; return secret;
}
const hash = async (name) => createHmac('sha256', await readSecret()).update(name + client).digest('base64');
const send = (c) => sdk.send(c, { abortSignal: AbortSignal.timeout(5000) });

const noSecret = process.env.ASK_CLIENT_NO_SECRET === 'true';
const sh = (name) => noSecret ? {} : { SECRET_HASH: hashSync(name) };
const shA = async (name) => noSecret ? {} : { SecretHash: await hash(name) };
const provider = {
  signIn: (name, password) => send(new InitiateAuthCommand({ ClientId: client, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: name, PASSWORD: password, ...sh(name) } })),
  verify: (name, mode, code, upstream) => send(new RespondToAuthChallengeCommand({ ClientId: client, ChallengeName: mode, Session: upstream, ChallengeResponses: { USERNAME: name, ...sh(name), [mode === 'EMAIL_OTP' ? 'EMAIL_OTP_CODE' : `${mode}_CODE`]: code } })),
  async user(token) { const u = await send(new GetUserCommand({ AccessToken: token })); return Object.fromEntries(u.UserAttributes.map(({ Name, Value }) => [Name, Value])); },
  revoke: (token) => send(new RevokeTokenCommand({ Token: token, ClientId: client, ...(noSecret ? {} : { ClientSecret: readSecretSync() }) })),
  signUp: async (name, password) => send(new SignUpCommand({ ClientId: client, ...(await shA(name)), Username: name, Password: password, UserAttributes: [{ Name: 'email', Value: name }] })),
  confirm: async (name, code) => send(new ConfirmSignUpCommand({ ClientId: client, ...(await shA(name)), Username: name, ConfirmationCode: code })),
  resend: async (name) => send(new ResendConfirmationCodeCommand({ ClientId: client, ...(await shA(name)), Username: name })),
  forgot: async (name) => send(new ForgotPasswordCommand({ ClientId: client, ...(await shA(name)), Username: name })),
  reset: async (name, code, password) => send(new ConfirmForgotPasswordCommand({ ClientId: client, ...(await shA(name)), Username: name, ConfirmationCode: code, Password: password })),
  deleteUser: (token) => send(new DeleteUserCommand({ AccessToken: token })),
};
// SECRET_HASH needs the secret synchronously inside command construction; cache it.
let cachedSecret;
function hashSync(name) { if (!cachedSecret) throw new Error('secret not loaded'); return createHmac('sha256', cachedSecret).update(name + client).digest('base64'); }
function readSecretSync() { if (!cachedSecret) throw new Error('secret not loaded'); return cachedSecret; }
await (async () => { cachedSecret = await readSecret(); })();

async function sql(statement, params) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rds.send(new ExecuteStatementCommand({ resourceArn: cluster, secretArn: dbSecret, database: dbName || 'paige_cloud', sql: statement, parameters: params }), { abortSignal: AbortSignal.timeout(8000) });
    } catch (e) {
      if (e?.name !== 'DatabaseResumingException' || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, Math.min(2000, 200 * 2 ** attempt)));
    }
  }
}
const provision = ({ issuer: iss, subject, email }) => sql(
  'SELECT cloud_accounts.register_ask_customer(:issuer, :subject, :email, CAST(:org AS uuid), :project, :app, :env)',
  [ { name: 'issuer', value: { stringValue: iss } }, { name: 'subject', value: { stringValue: subject } }, { name: 'email', value: { stringValue: email } },
    { name: 'org', value: { stringValue: org } }, { name: 'project', value: { stringValue: project } }, { name: 'app', value: { stringValue: app } }, { name: 'env', value: { stringValue: env } } ]);
const deprovision = ({ issuer: iss, subject }) => sql('SELECT cloud_accounts.revoke_ask_customer(cloud_accounts.find_verified_identity(:issuer, :subject), CAST(:org AS uuid))',
  [ { name: 'issuer', value: { stringValue: iss } }, { name: 'subject', value: { stringValue: subject } }, { name: 'org', value: { stringValue: org } } ]);

const reserveVoice = async ({ allowance, subject, requestId, characters, digest }) => {
  const result = await sql(
    'SELECT cloud_accounts.reserve_ask_voice(CAST(:allowance AS uuid), :issuer, :subject, CAST(:org AS uuid), CAST(:request AS uuid), CAST(:characters AS integer), :digest)',
    [ { name: 'allowance', value: { stringValue: allowance } }, { name: 'issuer', value: { stringValue: issuer } },
      { name: 'subject', value: { stringValue: subject } }, { name: 'org', value: { stringValue: org } },
      { name: 'request', value: { stringValue: requestId } }, { name: 'characters', value: { longValue: characters } },
      { name: 'digest', value: { stringValue: digest } } ]);
  return result.records?.[0]?.[0]?.stringValue;
};
const voice = configureHostedVoice({ reserve: env === 'production' && project === 'ask-paige' && app === 'ask-paige' ? reserveVoice : undefined,
  readKey: async (Name, abortSignal) => {
    const { Parameter } = await parameters.send(new GetParameterCommand({ Name, WithDecryption: true }), { abortSignal });
    return Parameter?.Type === 'SecureString' ? Parameter.Value : undefined;
  },
});
const memoryEnabled = process.env.ASK_HOSTED_MEMORY_ENABLED === 'true';
const memory = memoryEnabled || process.env.ASK_MEMORY_ACCOUNT_GUARD === 'true'
  ? await (await import('./memory-aws.mjs')).loadHostedMemory() : null;
const cleanupWorker = process.env.ASK_MEMORY_CLEANUP_WORKER;
if (memory && !/^arn:aws:lambda:us-east-2:[0-9]{12}:function:ask-paige-prod-worker(?::[1-9][0-9]*)?$/.test(cleanupWorker ?? '')) {
  throw new Error('Ask Memory requires its existing cleanup worker');
}
const accountWithdrawal = memory && { ...memory.accountWithdrawal, async enqueue(identity) {
  const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda');
  const lambda = new LambdaClient({ maxAttempts: 1 });
  const result = await lambda.send(new InvokeCommand({ FunctionName: cleanupWorker, InvocationType: 'Event',
    Payload: Buffer.from(JSON.stringify({ kind: 'ask-memory-withdrawal', identity })) }),
  { abortSignal: AbortSignal.timeout(3500) });
  if (result.StatusCode !== 202) throw new Error('Ask cleanup dispatch unconfirmed');
} };
export const handler = createCommercialAuth({ client, issuer, provider, provision, deprovision, voice,
  ...(memoryEnabled ? { enterpriseMemory: memory.enterpriseMemory } : {}), accountWithdrawal });
