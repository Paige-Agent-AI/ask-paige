import { createHmac } from 'node:crypto';
import {
  CognitoIdentityProviderClient, GetUserCommand, InitiateAuthCommand, RespondToAuthChallengeCommand,
  RevokeTokenCommand, SignUpCommand, ConfirmSignUpCommand, ResendConfirmationCodeCommand,
  ForgotPasswordCommand, ConfirmForgotPasswordCommand, DeleteUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { RDSDataClient, ExecuteStatementCommand } from '@aws-sdk/client-rds-data';
import { createCommercialAuth } from './commercial.mjs';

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

const provider = {
  signIn: (name, password) => send(new InitiateAuthCommand({ ClientId: client, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: name, PASSWORD: password, SECRET_HASH: hashSync(name) } })),
  verify: (name, mode, code, upstream) => send(new RespondToAuthChallengeCommand({ ClientId: client, ChallengeName: mode, Session: upstream, ChallengeResponses: { USERNAME: name, SECRET_HASH: hashSync(name), [mode === 'EMAIL_OTP' ? 'EMAIL_OTP_CODE' : `${mode}_CODE`]: code } })),
  async user(token) { const u = await send(new GetUserCommand({ AccessToken: token })); return Object.fromEntries(u.UserAttributes.map(({ Name, Value }) => [Name, Value])); },
  revoke: (token) => send(new RevokeTokenCommand({ Token: token, ClientId: client, ClientSecret: readSecretSync() })),
  signUp: async (name, password) => send(new SignUpCommand({ ClientId: client, SecretHash: await hash(name), Username: name, Password: password, UserAttributes: [{ Name: 'email', Value: name }] })),
  confirm: async (name, code) => send(new ConfirmSignUpCommand({ ClientId: client, SecretHash: await hash(name), Username: name, ConfirmationCode: code })),
  resend: async (name) => send(new ResendConfirmationCodeCommand({ ClientId: client, SecretHash: await hash(name), Username: name })),
  forgot: async (name) => send(new ForgotPasswordCommand({ ClientId: client, SecretHash: await hash(name), Username: name })),
  reset: async (name, code, password) => send(new ConfirmForgotPasswordCommand({ ClientId: client, SecretHash: await hash(name), Username: name, ConfirmationCode: code, Password: password })),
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

// Keep voice optional so a disabled provider never blocks account operations.
async function synthesize(input) {
  const { createElevenLabsTts } = await import('./voice/elevenlabs.mjs');
  const { Parameter } = await parameters.send(new GetParameterCommand({
    Name: process.env.ASK_VOICE_KEY_PARAMETER, WithDecryption: true,
  }), { abortSignal: input.signal });
  if (Parameter?.Type !== 'SecureString' || !Parameter.Value) throw new Error('Voice unavailable');
  return createElevenLabsTts({ env: { ELEVENLABS_API_KEY: Parameter.Value, ELEVENLABS_MODEL: process.env.ELEVENLABS_MODEL } })(input);
}

export const handler = createCommercialAuth({ client, issuer, provider, provision, deprovision,
  synthesize: process.env.ASK_VOICE_BUDGET_APPROVED === 'true' &&
    process.env.ASK_VOICE_CAPPED_KEY_VERIFIED === 'true' && process.env.ASK_VOICE_KEY_PARAMETER
    ? synthesize : undefined,
});