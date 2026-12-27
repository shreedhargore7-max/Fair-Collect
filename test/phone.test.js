// These tests pretend to be Twilio, so they are free and ring nobody.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import twilio from 'twilio';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { spoken } from '../src/languages.js';
import { phoneConfig } from '../src/phone.js';
import { callingHoursOpen } from '../src/policy.js';
import { createPhone } from '../src/phone.js';
import { Call } from '../src/call.js';
import { CUSTOMERS } from '../src/policy.js';

const TOKEN = 'secret-token';
const env = { TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, TWILIO_AUTH_TOKEN: TOKEN, TWILIO_NUMBER: '+1 415 555 0123', PUBLIC_URL: 'https://demo.example/', TEST_PHONE: '+919800000000' };
const NOON = new Date('2027-01-10T06:30:00Z'); // 12:00 in India

async function setup(t, { extra = {}, brain = null, now = () => NOON, ...options } = {}) {
  const config = phoneConfig({ ...env, ...extra });
  assert.deepEqual(config.problems, []);
  const calls = new Map();
  const made = [];
  const hungUp = [];
  const client = { calls: Object.assign((sid) => ({ update: async (d) => hungUp.push([sid, d]) }), { create: async (d) => { made.push(d); return { sid: 'CA1' }; } }) };
  const startCall = (customer = CUSTOMERS[0]) => { const c = new Call({ id: `call-${calls.size}`, customer, brain, source: 'line' }); calls.set(c.id, c); return c; };
  const phone = createPhone({ config, calls, startCall, client, now, ...options });
  phone.server.listen(0, '127.0.0.1');
  await once(phone.server, 'listening');
  t.after(() => { phone.server.close(); phone.server.closeAllConnections(); });
  const port = phone.server.address().port;
  const post = async (path, params = {}, signature = twilio.getExpectedTwilioSignature(TOKEN, `https://demo.example${path}`, params)) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', body: new URLSearchParams(params), headers: { 'x-twilio-signature': signature } });
    return { status: r.status, text: await r.text() };
  };
  const connect = async (call, signedUrl = 'wss://demo.example/twilio/relay') => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/twilio/relay`, { headers: { 'x-twilio-signature': twilio.getExpectedTwilioSignature(TOKEN, signedUrl, {}) } });
    const got = [];
    ws.on('message', (d) => got.push(JSON.parse(d)));
    await once(ws, 'open');
    const send = (m) => ws.send(JSON.stringify(m));
    send({ type: 'setup', callSid: 'CA1', customParameters: { callId: call.id } });
    const until = async (n) => { for (let i = 0; i < 200 && got.length < n; i += 1) await sleep(10); return got; };
    return { ws, send, got, until, says: (voicePrompt) => send({ type: 'prompt', voicePrompt, lang: 'en-IN', last: true }) };
  };
  return { phone, calls, startCall, made, hungUp, post, connect };
}

test('settings that are missing or wrong are named', () => {
  assert.deepEqual(phoneConfig({}).problems, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_NUMBER', 'PUBLIC_URL']);
  assert.deepEqual(phoneConfig({ ...env, PUBLIC_URL: 'http://demo.example', PHONE_MODE: 'magic' }).problems, ['PUBLIC_URL', 'PHONE_MODE']);
});

test('calling hours are 8 am to 7 pm in India', () => {
  const at = (utc) => callingHoursOpen(new Date(`2027-01-10T${utc}Z`), 'Asia/Kolkata');
  assert.deepEqual([at('02:29:00'), at('02:30:00'), at('13:29:00'), at('13:30:00'), at('19:00:00')], [false, true, true, false, false]);
});

test('amounts are spoken as rupees', () => assert.equal(spoken('Pay ₹2,250 today and ₹2,250 on 5 January.'), 'Pay 2,250 rupees today and 2,250 rupees on 5 January.'));

test('the phone line changes voice and hearing when the customer changes language', async (t) => {
  const { connect, startCall } = await setup(t);
  const call = startCall();
  call.phone = { direction: 'out', status: 'in-progress' };
  const languages = ['ta', 'ta', 'hi'];
  call.brain = async () => ({ english: '', language: languages.shift(), intent: 'identity_confirmed', reply: '' });
  call.stage = 'verify';
  const line = await connect(call);
  line.says('one'); await line.until(2);
  call.stage = 'verify'; line.says('two'); await line.until(3);
  call.stage = 'verify'; line.says('three'); await line.until(5);
  assert.deepEqual(line.got.map((m) => m.type), ['language', 'text', 'text', 'language', 'text']);
  assert.deepEqual(line.got[0], { type: 'language', transcriptionLanguage: 'ta-IN', transcriptionProvider: 'Google', speechModel: 'long', ttsLanguage: 'ta-IN', ttsProvider: 'ElevenLabs', voice: 'ZhJ5LanYnCmLKQUXvsV7' });
  assert.match(line.got[1].token, /4,500 ரூபாய்/);
  assert.equal(line.got[3].transcriptionLanguage, 'multi');
  assert.match(line.got[4].token, /4,500 रुपये/);
  line.ws.close();
});

test('strangers cannot use the phone line', async (t) => {
  const { post, connect, startCall, calls } = await setup(t);
  assert.equal((await post('/twilio/voice', { CallSid: 'CA9' }, 'fake')).status, 403);
  assert.equal((await post('/api/calls')).status, 404);
  await assert.rejects(connect(startCall(), 'wss://evil.example/twilio/relay'), /403/);
  assert.equal(calls.size, 1);
});

test('someone phones in and gets a live conversation', async (t) => {
  const { post, connect, calls } = await setup(t);
  const { status, text } = await post('/twilio/voice', { CallSid: 'CA1' });
  assert.equal(status, 200);
  assert.match(text, /<ConversationRelay url="wss:\/\/demo\.example\/twilio\/relay" welcomeGreeting="Welcome to the Fair Collect practice line/);
  const [call] = calls.values();
  assert.match(call.code, /^\d{6}$/);
  assert.ok(text.indexOf([...call.code].join(', ')) < text.indexOf('written record')); // the code comes first
  const line = await connect(call);
  line.says('Yes speaking');
  line.says('I can pay 2000 today and the rest after the 5th');
  await line.until(2);
  assert.match(line.got[0].token, /4,500 rupees/);
  assert.match(line.got[1].token, /2,000 rupees today and 2,500 rupees on/);
  line.send({ type: 'interrupt', utteranceUntilInterrupt: 'I understand. You could', durationUntilInterruptMs: 700 });
  line.says('I lost my job');
  await line.until(3);
  assert.equal(call.result, 'Customer needs help');
  assert.equal(call.log.find((m) => m.move === 'offer_plan').heard, 'I understand. You could');
  line.ws.close();
  await sleep(50);
  assert.ok(call.endedAt);
});

test('if the caller keeps talking while the AI thinks, they get one answer to all of it', async (t) => {
  const asked = [];
  const brain = async (call, text) => { asked.push(text); await sleep(80); return { intent: call.verified ? 'needs_time' : 'identity_confirmed', reply: null ?? '' }; };
  const { startCall, connect } = await setup(t, { brain });
  const call = startCall();
  call.phone = { direction: 'out' };
  const line = await connect(call);
  line.says('Yes');
  await line.until(1);
  line.says('My salary is late.');
  await sleep(20);
  line.says('Can I pay later?');
  await line.until(2);
  await sleep(120);
  assert.equal(line.got.length, 2);
  assert.equal(asked.at(-1), 'My salary is late. Can I pay later?');
  assert.equal(call.lastMove, 'ask_amount');
  line.ws.close();
});

test('silence: ask once, say goodbye, then hang up', async (t) => {
  const { startCall, connect } = await setup(t, { silenceMs: 30, pace: () => 10 });
  const call = startCall();
  call.phone = { direction: 'out' };
  const line = await connect(call);
  await line.until(3);
  assert.deepEqual(line.got.map((m) => m.token ?? m.type), ['Hello, are you still there?', `Thank you for talking with me. Take care. Goodbye.${''}`, 'end']);
  line.ws.close();
});

test('we ring only the owner\'s phone, and only in allowed hours', async (t) => {
  const day = await setup(t);
  const call = day.startCall();
  await day.phone.dial(call);
  assert.equal(day.made[0].to, '+919800000000');
  assert.equal(day.made[0].url, 'https://demo.example/twilio/voice?call=call-0');
  await day.post('/twilio/status?call=call-0', { CallSid: 'CA1', CallStatus: 'no-answer' });
  assert.equal(call.result, 'Did not answer');

  const night = await setup(t, { now: () => new Date('2027-01-10T17:00:00Z') });
  await assert.rejects(night.phone.dial(night.startCall()), /8 am to 7 pm/);
  assert.equal(night.made.length, 0);
  const allowed = await setup(t, { extra: { ALLOW_ANY_HOUR: 'yes' }, now: () => new Date('2027-01-10T17:00:00Z') });
  await allowed.phone.dial(allowed.startCall());
  assert.equal(allowed.made.length, 1);
});

test('the simple mode speaks, listens and hangs up', async (t) => {
  const { post, calls } = await setup(t, { extra: { PHONE_MODE: 'gather' } });
  const first = await post('/twilio/voice', { CallSid: 'CA1' });
  assert.match(first.text, /<Gather input="speech"[^>]*><Say/);
  assert.doesNotMatch(first.text, /ConversationRelay/);
  const say = async (SpeechResult) => (await post('/twilio/listen?call=call-0', { CallSid: 'CA1', SpeechResult })).text;
  assert.match(await say('Yes'), /4,500 rupees/);
  assert.match(await say(''), /still there/);
  assert.match(await say('Stop calling me'), /<Say[^>]*>I understand.*<\/Say><Hangup\/>/);
  assert.equal(calls.get('call-0').result, 'Asked us to stop');
});

test('in simple mode a slow AI is skipped so the line never goes quiet', async (t) => {
  const brain = () => sleep(9000, { intent: 'question', reply: 'late' }, { ref: false });
  const { startCall } = await setup(t, { brain });
  const call = startCall();
  await call.hear('Yes', { limitMs: 50 });
  assert.equal(call.lastMove, 'disclose');
  assert.match(call.log.at(-1).warning, /too slow/);
});

test('a slow AI on a live call gets a simple reply after about three seconds', async (t) => {
  const { startCall, connect } = await setup(t, { brain: () => sleep(20_000, null, { ref: false }) });
  const call = startCall();
  call.phone = { direction: 'out' };
  const line = await connect(call);
  const from = Date.now();
  line.says('Yes');
  while (!line.got.length) await sleep(20);
  assert.ok(Date.now() - from < 3600, `${Date.now() - from} ms`);
  assert.match(line.got[0].token, /4,500 rupees/);
  line.ws.close();
});

test('the practice line shares its minutes fairly', async (t) => {
  const { post, calls } = await setup(t, { now: () => new Date() });
  const ring = async (From) => (await post('/twilio/voice', { CallSid: `CA${calls.size}`, From })).text;
  assert.match(await ring('+919811111111'), /ConversationRelay/);
  const [first] = calls.values();
  first.endedAt = first.startedAt + 11 * 60_000;
  assert.match(await ring('+919811111111'), /used its minutes/);
  assert.match(await ring('+919822222222'), /ConversationRelay/);
  [...calls.values()][1].endedAt = first.startedAt + 25 * 60_000;
  assert.match(await ring('+919833333333'), /used its minutes/);
  assert.doesNotMatch(JSON.stringify([...calls.values()].map((c) => c.view())), /9811111111/); // the number itself is never saved
});

test('no more than five phone calls at once', async (t) => {
  const { post, calls } = await setup(t);
  for (let i = 0; i < 6; i += 1) await post('/twilio/voice', { CallSid: `CA${i}`, From: `+9198000000${i}0` });
  assert.equal(calls.size, 5);
});

test('Hindi script is understood by the safety net', async () => {
  const call = new Call({ id: 't', customer: CUSTOMERS[0] });
  await call.hear('Yes');
  await call.hear('मेरी नौकरी चली गई');
  assert.equal(call.result, 'Customer needs help');
});

test('without Twilio settings the screen still works and says so', async (t) => {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(`${base}/api/setup`)).json()).phone, false);
  const r = await fetch(`${base}/api/calls`, { method: 'POST', body: JSON.stringify({ customerId: 'ravi', byPhone: true }) });
  assert.match((await r.json()).error, /not connected yet/);
});
