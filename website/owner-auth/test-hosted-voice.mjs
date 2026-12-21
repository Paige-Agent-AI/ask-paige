import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { configureHostedVoice, hostedVoice } from './voice/hosted.mjs';
import { APPROVED_PAIGE_VOICE_ID, createElevenLabsTts } from './voice/elevenlabs.mjs';
import { workspaceReturn } from './workspace-return.mjs';

const origin = 'https://ask.example.test';
const actor = { subject: 'person-a' };
const intent = '11111111-1111-4111-8111-111111111111';
const otherIntent = '22222222-2222-4222-8222-222222222222';
const enabled = {
  ASK_VOICE_KEY_PARAMETER: '/fixture/credential',
  ASK_VOICE_SUBJECT: actor.subject,
  ASK_VOICE_BUDGET_APPROVED: 'true',
  ASK_VOICE_CAPPED_KEY_VERIFIED: 'true',
  ASK_VOICE_TEXT_POLICY: 'standard',
  ASK_VOICE_ALLOWANCE_ID: '33333333-3333-4333-8333-333333333333',
};
const request = (input, source = origin) => {
  const body = JSON.stringify({ requestId: intent, ...input });
  return { body, headers: { origin: source, 'content-type': 'application/json',
    'x-ask-voice-payload-sha256': createHash('sha256').update(body).digest('hex') } };
};
const mouth = (body, props) => hostedVoice(request(body), { origin, session: () => actor, ...props });
const accepted = () => `accepted:${Date.now() + 60_000}`;

test('the inactive route authenticates and makes no voice credential or provider request', async () => {
  let reads = 0;
  const configure = (env) => configureHostedVoice({ env, reserve: accepted, readKey: () => { reads++; } });
  assert.equal(configureHostedVoice({ env: enabled, readKey: () => { reads++; } }), undefined);
  for (const flag of ['ASK_VOICE_KEY_PARAMETER', 'ASK_VOICE_SUBJECT', 'ASK_VOICE_BUDGET_APPROVED',
    'ASK_VOICE_CAPPED_KEY_VERIFIED', 'ASK_VOICE_TEXT_POLICY', 'ASK_VOICE_ALLOWANCE_ID']) {
    const voice = configure({ ...enabled, [flag]: '' });
    assert.equal(voice, undefined);
    assert.equal((await mouth({ kind: 'preview' }, { voice })).statusCode, 503);
  }
  const unsigned = request({ kind: 'preview' });
  delete unsigned.headers['x-ask-voice-payload-sha256'];
  assert.equal((await hostedVoice(unsigned, { origin, session: () => actor })).statusCode, 400);
  assert.equal((await mouth({ kind: 'preview' }, { session: () => null })).statusCode, 401);
  assert.equal(reads, 0);
});

test('the configured seat produces MP3 for the pinned voice and a fixed preview with private response headers', async () => {
  let calls = 0;
  const voice = configureHostedVoice({
    env: enabled,
    reserve({ subject, allowance, requestId, characters, digest }) {
      assert.equal(subject, actor.subject);
      assert.equal(allowance, enabled.ASK_VOICE_ALLOWANCE_ID);
      assert.equal(requestId, intent);
      assert.ok(characters > 0);
      assert.match(digest, /^[a-f0-9]{64}$/);
      return accepted();
    },
    readKey(name) { assert.equal(name, enabled.ASK_VOICE_KEY_PARAMETER); return 'fixture-key'; },
    fetchImpl(url, init) {
      if (new URL(url).pathname === '/v1/user/subscription') {
        assert.equal(init.cache, 'no-store');
        return Response.json({ character_limit: 64_488, character_count: 5_266, status: 'active' });
      }
      calls++;
      assert.equal(new URL(url).pathname, '/v1/text-to-speech/' + APPROVED_PAIGE_VOICE_ID + '/stream');
      assert.equal(new URL(url).searchParams.get('enable_logging'), 'true');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers['xi-api-key'], 'fixture-key');
      assert.equal(JSON.parse(init.body).model_id, 'eleven_v3');
      assert.equal(JSON.parse(init.body).text, 'Hello, I’m PAIGE. This is how I’ll sound when we talk.');
      return new Response(Uint8Array.of(1, 2, 3), { headers: { 'Content-Type': 'audio/mpeg' } });
    },
  });
  const result = await mouth({ kind: 'preview', text: 'arbitrary fixture' }, { voice });
  assert.equal(result.statusCode, 200);
  assert.equal(result.isBase64Encoded, true);
  assert.equal(result.headers['Content-Type'], 'audio/mpeg');
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.equal(result.body, 'AQID');
  assert.equal(calls, 1);
});

class DialogueSocket extends EventTarget {
  readyState = 0;
  sent = [];

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  send(data) { this.sent.push(JSON.parse(data)); }

  receive(data) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) })); }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

test('v4 Turbo uses the same voice, reservation, balance and retention before one dialogue generation', async () => {
  const recorded = [];
  const socket = new DialogueSocket();
  const voice = configureHostedVoice({
    env: { ...enabled, ELEVENLABS_MODEL: 'eleven_v4_turbo' },
    reserve() { recorded.push('reserve'); return accepted(); },
    readKey() { return 'fixture-key'; },
    fetchImpl(url) {
      assert.equal(new URL(url).pathname, '/v1/user/subscription');
      recorded.push('balance');
      return Response.json({ character_limit: 64_488, character_count: 5_266, status: 'active' });
    },
    connect(url) {
      recorded.push('connect');
      assert.equal(new URL(url).origin, 'wss://api.elevenlabs.io');
      assert.equal(new URL(url).pathname, '/v1/text-to-dialogue/stream-input');
      assert.deepEqual(Object.fromEntries(new URL(url).searchParams), {
        model_id: 'eleven_v4_turbo', output_format: 'mp3_44100_128', enable_logging: 'true',
      });
      queueMicrotask(() => {
        socket.open();
        socket.receive({ audio: 'AQI=' });
        socket.receive({ is_final_audio_for_turn: true });
        socket.receive({ audio: 'Aw==' });
        socket.receive({ is_final: true });
      });
      return socket;
    },
  });
  const result = await mouth({ kind: 'message', text: 'Short line.' }, { voice });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body, 'AQID');
  assert.deepEqual(recorded, ['reserve', 'balance', 'connect']);
  assert.deepEqual(socket.sent, [
    { voices: [APPROVED_PAIGE_VOICE_ID], xi_api_key: 'fixture-key' },
    { inputs: [{ text: 'Short line.', voice_id: APPROVED_PAIGE_VOICE_ID }] },
    { close_socket: true },
  ]);
  assert.equal(socket.readyState, 3);
});

test('v4 Turbo abandons an expired handshake and rejects partial audio after an uncertain provider result', async (t) => {
  const open = (socket) => createElevenLabsTts({
    env: { ELEVENLABS_API_KEY: 'fixture-key', ELEVENLABS_MODEL: 'eleven_v4_turbo' },
    connect: () => socket,
  });
  const expired = new DialogueSocket();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const expiredAudio = await open(expired)({ text: 'Test.', notAfter: now + 1 });
  now += 2;
  expired.open();
  await assert.rejects(expiredAudio.arrayBuffer(), { name: 'AbortError' });
  assert.deepEqual(expired.sent, []);
  assert.equal(expired.readyState, 3);

  const partial = new DialogueSocket();
  const audio = await open(partial)({ text: 'Test.' });
  partial.open();
  partial.receive({ audio: 'AQI=' });
  partial.close();
  await assert.rejects(audio.arrayBuffer(), /ElevenLabs/);
  assert.equal(partial.sent.filter(frame => frame.inputs).length, 1);
});

test('standard Eleven v4 uses the existing speech stream without changing the approved voice', async () => {
  const speak = createElevenLabsTts({
    env: { ELEVENLABS_API_KEY: 'fixture-key', ELEVENLABS_MODEL: 'eleven_v4' },
    fetchImpl(url, init) {
      assert.equal(new URL(url).pathname, '/v1/text-to-speech/' + APPROVED_PAIGE_VOICE_ID + '/stream');
      assert.equal(JSON.parse(init.body).model_id, 'eleven_v4');
      return new Response('fixture audio', { headers: { 'Content-Type': 'audio/mpeg' } });
    },
  });
  assert.equal(await (await speak({ text: 'Test.' })).text(), 'fixture audio');
});

test('other origins or signed-in seats and oversize text cannot use the configured voice', async () => {
  let calls = 0;
  const voice = { subject: actor.subject, reserve: accepted, synthesize: () => { calls++; } };
  assert.equal((await hostedVoice(request({ kind: 'preview' }, 'https://unrelated.example.test'),
    { origin, voice, session: () => actor })).statusCode, 403);
  assert.equal((await mouth({ kind: 'preview' }, { voice, session: () => ({ subject: 'person-b' }) })).statusCode, 403);
  assert.equal((await mouth({ kind: 'message', text: 'a'.repeat(2001) }, { voice })).statusCode, 400);
  const changed = request({ kind: 'preview' });
  changed.body += ' ';
  assert.equal((await hostedVoice(changed, { origin, voice, session: () => actor })).statusCode, 400);
  assert.equal(calls, 0);
});

test('limits and an empty response are surfaced without retries', async () => {
  let calls = 0;
  const voice = { subject: actor.subject, reserve: accepted, synthesize: () => {
    calls++;
    throw Object.assign(new Error('fixture usage limit'), { status: 429 });
  } };
  assert.equal((await mouth({ kind: 'message', text: 'Ready to read.' }, { voice })).statusCode, 429);
  assert.equal(calls, 1);
  voice.synthesize = () => new Response(new Uint8Array());
  assert.equal((await mouth({ kind: 'message', text: 'Ready to read.' }, { voice })).statusCode, 502);
});

test('an unknown provider result burns one reservation and the same intent cannot synthesize again', async () => {
  const reservations = new Set();
  let calls = 0;
  const voice = {
    subject: actor.subject,
    reserve({ requestId }) {
      if (reservations.has(requestId)) return 'duplicate';
      reservations.add(requestId);
      return accepted();
    },
    synthesize() {
      calls++;
      throw new Error('fixture lost provider acknowledgement');
    },
  };
  const body = { kind: 'message', text: 'Same final reply.' };
  assert.equal((await mouth(body, { voice })).statusCode, 503);
  assert.equal((await mouth(body, { voice })).statusCode, 409);
  assert.equal((await mouth({ ...body, requestId: otherIntent }, { voice })).statusCode, 503);
  assert.equal(calls, 2);
  assert.equal((await mouth(body, { voice: { ...voice, reserve: () => 'limit' } })).statusCode, 429);
  assert.equal((await mouth(body, { voice: { ...voice, reserve: () => 'denied' } })).statusCode, 403);
  assert.equal(calls, 2);
});

test('an exhausted runtime deadline prevents a provider call even after reservation', async () => {
  let remaining = 4500;
  let reserves = 0;
  let calls = 0;
  const voice = { subject: actor.subject, reserve() { reserves++; remaining = 1500; return accepted(); }, synthesize() { calls++; } };
  assert.equal((await mouth({ kind: 'preview' }, { voice, remainingTime: () => remaining })).statusCode, 503);
  assert.equal((await mouth({ kind: 'preview' }, { voice, remainingTime: () => remaining })).statusCode, 503);
  assert.equal(reserves, 1);
  assert.equal(calls, 0);
});

test('a finished allowance or low included balance keeps the voice provider idle', async () => {
  let balanceReads = 0;
  let speechCalls = 0;
  const config = {
    env: enabled,
    readKey: () => 'fixture-key',
    fetchImpl(url) {
      if (new URL(url).pathname === '/v1/user/subscription') {
        balanceReads++;
        return Response.json({ character_limit: 64_488, character_count: 60_000, status: 'active', max_character_limit: 100_000 });
      }
      speechCalls++;
      return new Response();
    },
  };
  const elapsed = configureHostedVoice({ ...config, reserve: () => `accepted:${Date.now() - 1}` });
  const lowBalance = configureHostedVoice({ ...config, reserve: accepted });
  assert.equal((await mouth({ kind: 'preview' }, { voice: elapsed })).statusCode, 503);
  assert.equal((await mouth({ kind: 'preview' }, { voice: lowBalance })).statusCode, 429);
  assert.equal(balanceReads, 1);
  assert.equal(speechCalls, 0);
});

test('canonical return carries genuine app selectors only', () => {
  const work = '11111111-1111-4111-8111-111111111111';
  const path = '/app/apabcdef0123456789/';
  assert.equal(workspaceReturn('apabcdef0123456789', 'entry=website&work=' + work + '&return=https://example.test'),
    path + '?entry=website&work=' + work);
  assert.equal(workspaceReturn('apabcdef0123456789', 'entry=website&entry=other&work=foreign'), path);
});
