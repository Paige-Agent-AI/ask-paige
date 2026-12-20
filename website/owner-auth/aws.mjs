import { createHmac } from 'node:crypto';
import { CognitoIdentityProviderClient, GetUserCommand, InitiateAuthCommand, RespondToAuthChallengeCommand, RevokeTokenCommand } from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { createOwnerAuth } from './service.mjs';
import { configureHostedVoice } from './voice/hosted.mjs';

const { ASK_OWNER_EMAIL: owner, ASK_OWNER_SUB: subject, COGNITO_CLIENT_ID: client,
  COGNITO_SECRET_PARAMETER: parameter, COGNITO_USER_POOL: pool, AWS_REGION: region,
  ASK_OWNER_ADDITIONAL_OWNERS: additionalJson } = process.env;
let additionalOwners = [];
if (additionalJson) {
  try { additionalOwners = JSON.parse(additionalJson); } catch { additionalOwners = []; }
  if (!Array.isArray(additionalOwners)) additionalOwners = [];
}
const sdk = new CognitoIdentityProviderClient({ maxAttempts: 1 });
const parameters = new SSMClient({ maxAttempts: 1 });
const issuer = `https://cognito-idp.${region}.amazonaws.com/${pool}`;
if (!parameter || !pool || !region) throw new Error('The private Cognito app client configuration is incomplete.');

let secret;
async function readSecret() {
  if (secret) return secret;
  const result = await parameters.send(new GetParameterCommand({ Name: parameter, WithDecryption: true }),
    { abortSignal: AbortSignal.timeout(4500) });
  if (result.Parameter?.Type !== 'SecureString' || !result.Parameter.Value) throw new Error('The sign-in credential is unavailable.');
  secret = result.Parameter.Value;
  return secret;
}

const hash = async (name) => createHmac('sha256', await readSecret()).update(name + client).digest('base64');
const send = (command) => sdk.send(command, { abortSignal: AbortSignal.timeout(5000) });

const provider = {
  signIn: async (name, password) => send(new InitiateAuthCommand({ ClientId: client, AuthFlow: 'USER_PASSWORD_AUTH',
    AuthParameters: { USERNAME: name, PASSWORD: password, SECRET_HASH: await hash(name) } })),
  verify: async (name, mode, code, upstream) => send(new RespondToAuthChallengeCommand({ ClientId: client, ChallengeName: mode, Session: upstream,
    ChallengeResponses: { USERNAME: name, SECRET_HASH: await hash(name), [mode === 'EMAIL_OTP' ? 'EMAIL_OTP_CODE' : `${mode}_CODE`]: code } })),
  async user(token) {
    const user = await send(new GetUserCommand({ AccessToken: token }));
    return Object.fromEntries(user.UserAttributes.map(({ Name, Value }) => [Name, Value]));
  },
  revoke: async (token) => send(new RevokeTokenCommand({ Token: token, ClientId: client, ClientSecret: await readSecret() })),
};

const voice = configureHostedVoice({ readKey: async (Name, abortSignal) => {
  const { Parameter } = await parameters.send(new GetParameterCommand({ Name, WithDecryption: true }), { abortSignal });
  return Parameter?.Type === 'SecureString' ? Parameter.Value : undefined;
} });
export const handler = createOwnerAuth({ owner, subject, client, issuer, provider, additionalOwners, voice });
