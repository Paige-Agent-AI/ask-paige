import { randomUUID } from 'node:crypto';
import {
  DynamoDBClient, GetItemCommand, TransactWriteItemsCommand, UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { makeDeliveryBatch, makeDeliveryReceipt, makeSignupDelivery, makeSignupHandler } from './service.mjs';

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
const deliveryEnabled = process.env.WAITLIST_DELIVERY_ENABLED === 'true';
const configuration = process.env.WAITLIST_CONFIGURATION;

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
        Item: Object.fromEntries(Object.entries({ ...entry, type: 'signup' })
          .filter(([, value]) => value !== '').map(([key, value]) => [key, S(value)])),
        ConditionExpression: 'attribute_not_exists(id)',
      } },
      ...['welcome', 'team'].map((kind) => ({ Put: {
        TableName: table,
        Item: { id: S(`mail#${randomUUID()}`), type: S('mail'), kind: S(kind), signupId: S(entry.id), phase: S('pending') },
        ConditionExpression: 'attribute_not_exists(id)',
      } })),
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

async function update(id, query) {
  try {
    await db.send(new UpdateItemCommand({ TableName: table, Key: idKey(id), ...query }));
    return true;
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

async function read(id) {
  const row = await get(id);
  return row && Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value.S ?? Number(value.N)]));
}

function claim(id, attempt, now, leaseUntil) {
  return update(id, {
    UpdateExpression: 'SET #phase = :claimed, attempt = :attempt, leaseUntil = :until',
    ConditionExpression: '#phase = :pending OR (#phase = :claimed AND leaseUntil <= :now)',
    ExpressionAttributeNames: { '#phase': 'phase' },
    ExpressionAttributeValues: { ':pending': S('pending'), ':claimed': S('claimed'), ':attempt': S(attempt), ':until': N(leaseUntil), ':now': N(now) },
  });
}

function begin(id, attempt, now, leaseUntil) {
  return update(id, {
    UpdateExpression: 'SET #phase = :dispatching, leaseUntil = :until',
    ConditionExpression: '#phase = :claimed AND attempt = :attempt AND leaseUntil > :now',
    ExpressionAttributeNames: { '#phase': 'phase' },
    ExpressionAttributeValues: { ':dispatching': S('dispatching'), ':claimed': S('claimed'), ':attempt': S(attempt), ':until': N(leaseUntil), ':now': N(now) },
  });
}

const sourcePhases = {
  pending: ['dispatching'],
  needs_reconciliation: ['dispatching', 'needs_reconciliation'],
  submitted: ['dispatching', 'needs_reconciliation', 'submitted'],
  delivered: ['dispatching', 'needs_reconciliation', 'submitted', 'delivered'],
  undeliverable: ['dispatching', 'needs_reconciliation', 'submitted', 'undeliverable'],
  cancelled: ['claimed'],
};

function record(id, attempt, state, messageId) {
  const values = { ':attempt': S(attempt), ':state': S(state) };
  const phases = sourcePhases[state].map((allowed, index) => {
    const value = `:from${index}`;
    values[value] = S(allowed);
    return value;
  });
  let set = 'SET #phase = :state';
  let condition = `attempt = :attempt AND #phase IN (${phases.join(', ')})`;
  if (messageId) {
    values[':message'] = S(messageId);
    set += ', messageId = :message';
    condition += ' AND (attribute_not_exists(messageId) OR messageId = :message)';
  }
  return update(id, { UpdateExpression: set, ConditionExpression: condition,
    ExpressionAttributeNames: { '#phase': 'phase' }, ExpressionAttributeValues: values });
}

async function send({ id, attempt, from, to, subject, text }) {
  const output = await mail.send(new SendEmailCommand({
    FromEmailAddress: from,
    ReplyToAddresses: [process.env.WAITLIST_TEAM_INBOX],
    Destination: { ToAddresses: [to] },
    Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } },
    ConfigurationSetName: configuration,
    EmailTags: [{ Name: 'waitlist_mail', Value: id.slice('mail#'.length) }, { Name: 'waitlist_attempt', Value: attempt }],
  }));
  return output.MessageId;
}

export const signup = makeSignupHandler({ register,
  enabled: deliveryEnabled && process.env.WAITLIST_OPEN === 'true',
  qualificationId: deliveryEnabled ? process.env.WAITLIST_QUALIFICATION_ID : '',
});

const deliver = deliveryEnabled && process.env.WAITLIST_FROM && process.env.WAITLIST_TEAM_INBOX && configuration
  ? makeSignupDelivery({
    store: { read, claim, begin, record }, send,
    from: process.env.WAITLIST_FROM,
    team: process.env.WAITLIST_TEAM_INBOX,
  }) : null;
export const notify = makeDeliveryBatch({ enabled: Boolean(deliver), deliver });
export const receipt = makeDeliveryReceipt({
  account: process.env.WAITLIST_ACCOUNT, region: process.env.AWS_REGION, configuration, record,
});
