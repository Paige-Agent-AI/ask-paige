import {
  DynamoDBClient, GetItemCommand, TransactWriteItemsCommand, UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { makeSignupDelivery, makeSignupHandler } from './service.mjs';

const table = process.env.WAITLIST_TABLE;
const limit = Number(process.env.WAITLIST_SIGNUP_LIMIT);
const ipLimit = Number(process.env.WAITLIST_HOURLY_LIMIT);
if (!table || !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(ipLimit) || ipLimit < 1) {
  throw new Error('Waitlist storage and admission limits are required.');
}

const db = new DynamoDBClient({});
const maxAttempts = 1;
const mail = new SESv2Client({ maxAttempts });
const S = (value) => ({ S: value });
const N = (value) => ({ N: String(value) });
const idKey = (id) => ({ id: S(id) });

async function get(id) {
  return (await db.send(new GetItemCommand({ TableName: table, Key: idKey(id), ConsistentRead: true }))).Item;
}

function reserve(id, limit, expires) {
  const names = { '#count': 'count' };
  const values = { ':one': N(1), ':limit': N(limit) };
  let update = 'ADD #count :one';
  if (expires) {
    names['#expires'] = 'expires';
    values[':expires'] = N(expires);
    update = 'SET #expires = if_not_exists(#expires, :expires) ' + update;
  }
  return { Update: {
    TableName: table,
    Key: idKey(id),
    UpdateExpression: update,
    ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
  } };
}

async function register(entry, rate) {
  const total = 'quota#beta-signups';
  try {
    await db.send(new TransactWriteItemsCommand({ TransactItems: [
      { Put: {
        TableName: table,
        Item: Object.fromEntries(Object.entries({ ...entry, type: 'signup', welcome: 'pending', team: 'pending' })
          .filter(([, value]) => value !== '').map(([key, value]) => [key, S(value)])),
        ConditionExpression: 'attribute_not_exists(id)',
      } },
      reserve(total, limit),
      reserve(rate.id, ipLimit, rate.expires),
    ] }));
    return 'stored';
  } catch (error) {
    if (error.name !== 'TransactionCanceledException') throw error;
    if (await get(entry.id)) return 'existing';
    const [totalRow, rateRow] = await Promise.all([get(total), get(rate.id)]);
    if (Number(totalRow?.count?.N) >= limit || Number(rateRow?.count?.N) >= ipLimit) return 'limited';
    throw error;
  }
}

async function claim(id, kind) {
  try {
    const item = (await db.send(new UpdateItemCommand({
      TableName: table, Key: idKey(id), ReturnValues: 'ALL_NEW',
      UpdateExpression: 'SET #delivery = :sending',
      ConditionExpression: '#delivery = :pending',
      ExpressionAttributeNames: { '#delivery': kind },
      ExpressionAttributeValues: { ':pending': S('pending'), ':sending': S('sending') },
    }))).Attributes;
    return { email: item.email.S, name: item.name?.S, company: item.company?.S };
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return null;
    throw error;
  }
}

async function settle(id, kind, state, messageId) {
  const attributes = { '#delivery': kind };
  const values = { ':sending': S('sending'), ':state': S(state) };
  let update = 'SET #delivery = :state';
  if (messageId) {
    attributes['#receipt'] = `${kind}Receipt`;
    values[':receipt'] = S(messageId);
    update += ', #receipt = :receipt';
  }
  await db.send(new UpdateItemCommand({
    TableName: table, Key: idKey(id), UpdateExpression: update,
    ConditionExpression: '#delivery = :sending',
    ExpressionAttributeNames: attributes, ExpressionAttributeValues: values,
  }));
}

async function send({ from, to, subject, text }) {
  const output = await mail.send(new SendEmailCommand({
    FromEmailAddress: from,
    ReplyToAddresses: [process.env.WAITLIST_TEAM_INBOX],
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } },
    EmailTags: [{ Name: 'campaign', Value: 'ask_paige_beta' }],
  }));
  return output.MessageId;
}

export const signup = makeSignupHandler({ register, enabled: process.env.WAITLIST_OPEN === 'true' });

export async function notify(event) {
  const deliver = makeSignupDelivery({
    claim, settle, send,
    from: process.env.WAITLIST_FROM,
    team: process.env.WAITLIST_TEAM_INBOX,
  });
  const failures = [];
  for (const record of event.Records) {
    const id = record.dynamodb?.Keys?.id?.S;
    const sequence = record.dynamodb?.SequenceNumber;
    if (record.eventName !== 'INSERT' || !id?.startsWith('signup#') || !sequence) continue;
    try {
      if (await deliver(id)) continue;
    } catch {
      // The stream is retried from the original row and each email is claimed separately.
    }
    failures.push({ itemIdentifier: sequence });
  }
  return { batchItemFailures: failures };
}
