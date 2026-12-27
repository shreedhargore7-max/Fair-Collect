import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { phoneConfig } from '../src/phone.js';

const pace = { ring: 1, turn: 1, gap: 1, look: 5 };
const LIST = `Name,Phone,Late Amount,Days Late,Language,Status
Ravi,9820000001,4500,12,English,
Sunita,9820000002,7200,20,Marathi,
Karthik,9820000003,2800,6,Tamil,
Meena,9820000004,2800,6,Hindi,Paid`;
const twilio = { TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'x', TWILIO_NUMBER: '+14155550123', PUBLIC_URL: 'https://demo.example', ALLOW_ANY_HOUR: 'yes' };

async function start(t, options = {}) {
  const server = createServer({ pace, ...options });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => (await fetch(base + path)).json();
  const post = async (path, data = {}, headers = {}) => { const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(data), headers }); return { status: r.status, body: await r.json() }; };
  const finish = async (ok = (r) => r.endedAt) => { for (let i = 0; i < 400; i += 1) { const r = await get('/api/run'); if (ok(r)) return r; await new Promise((n) => setTimeout(n, 10)); } throw new Error('run did not finish'); };
  return { get, post, finish };
}

test('give it a list and it calls everyone by itself, in their language', async (t) => {
  const { get, post, finish } = await start(t);
  assert.equal((await post('/api/list/check', { text: LIST })).body.customers.length, 4);
  assert.equal((await get('/api/customers')).ownList, false); // checking changes nothing
  const { body: people } = await post('/api/list', { text: LIST });
  assert.deepEqual([people.customers.length, people.skipped[0].skip], [3, 'Already paid']);
  assert.equal((await post('/api/run', { mode: 'practice', atOnce: 3 })).status, 200);
  assert.equal((await post('/api/run', { mode: 'practice', atOnce: 3 })).status, 409);
  assert.equal((await post('/api/list', { text: LIST })).status, 409);
  const run = await finish();
  assert.deepEqual(run.items.map((i) => [i.name, i.state]), [['Sunita', 'done'], ['Ravi', 'done'], ['Karthik', 'done']]); // longest late first
  const calls = await get('/api/calls');
  const of = (name) => calls.find((c) => c.customer.name === name);
  assert.deepEqual([of('Sunita').result, of('Sunita').lang], ['Agreed a payment plan', 'mr']);
  assert.equal(of('Ravi').result, 'Promised to pay today');
  assert.deepEqual([of('Karthik').result, of('Karthik').lang], ['Customer needs help', 'ta']);
  assert.ok(calls.every((c) => c.endedAt && c.auto === 'practice'));
  assert.equal((await post(`/api/calls/${calls[0].id}/say`, { text: 'hi' })).status, 409);
});

test('every kind of pretend customer finishes, in every language', async (t) => {
  const { get, post, finish } = await start(t);
  const languages = ['English', 'Hindi', 'Marathi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam'];
  const text = `Name,Late Amount,Days Late,Language\n${Array.from({ length: 56 }, (_, i) => `Person ${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abc'[Math.floor(i / 26)]},${500 + i},${100 - i},${languages[i % 7]}`).join('\n')}`;
  await post('/api/list', { text });
  await post('/api/run', { mode: 'practice', atOnce: 5 });
  assert.ok((await finish()).items.every((i) => i.state === 'done'));
  const results = new Set((await get('/api/calls')).map((c) => c.result));
  assert.deepEqual([...results].sort(), ['Agreed a payment plan', 'Asked for another time', 'Customer needs help', 'Customer says it is already paid',
    'Did not answer', 'No plan fits yet', 'Promised to pay today', 'Wants to talk to a person', 'Wrong person']);
});

test('pause, continue and stop', async (t) => {
  const { post, finish } = await start(t, { pace: { ring: 20, turn: 20 } });
  await post('/api/list', { text: LIST });
  await post('/api/run', { mode: 'practice', atOnce: 1 });
  await post('/api/run/pause');
  const held = await finish((r) => r.status === 'paused' && !r.live);
  assert.equal(held.items.filter((i) => i.state === 'waiting').length, 2);
  await post('/api/run/resume');
  await post('/api/run/stop');
  const run = await finish();
  assert.equal(run.status, 'stopped');
  assert.ok(run.items.some((i) => i.state === 'waiting'));
});

test('real phones: only allowed numbers, one after another, and "stop" is remembered', async (t) => {
  const rung = [];
  let line = 0;
  let most = 0;
  const calls = new Map();
  const client = { calls: Object.assign(() => ({ update: async () => {} }), { create: async ({ to }) => {
    rung.push(to); line += 1; most = Math.max(most, line);
    setTimeout(async () => {
      const call = [...calls.values()].findLast((c) => c.customer.phone === to);
      await call.hear(to.endsWith('1') ? 'stop calling me' : 'yes'); line -= 1; call.end();
    }, 30);
    return { sid: `CA${rung.length}` };
  } }) };
  const config = phoneConfig({ ...twilio, TEST_PHONE: '+919820000001', ALLOWED_PHONES: '+91 98200 00002' });
  const { get, post, finish } = await start(t, { config, client, calls });
  assert.equal((await post('/api/list', { text: LIST })).body.customers.find((c) => c.name === 'Karthik').notByPhone, 'Not in ALLOWED_PHONES in .env');
  await post('/api/run', { mode: 'phone', atOnce: 1 });
  await finish();
  assert.deepEqual(rung, ['+919820000002', '+919820000001']);
  assert.equal(most, 1);
  await post('/api/list', { text: LIST.replace('Ravi', 'Ravi K') });
  const { customers } = await get('/api/customers');
  assert.equal(customers.find((c) => c.name === 'Ravi K').notByPhone, 'Asked us to stop, or wrong number');
  assert.equal(customers.find((c) => c.name === 'Sunita').notByPhone, 'Already called today');
  assert.equal((await post('/api/run', { mode: 'phone', atOnce: 1 })).status, 409);
});

test('if the phone line is broken it pauses instead of burning through the list', async (t) => {
  t.mock.method(console, 'error', () => {});
  const client = { calls: Object.assign(() => ({}), { create: async () => { throw new Error('no money left'); } }) };
  const config = phoneConfig({ ...twilio, ALLOWED_PHONES: '+919820000001,+919820000002,+919820000003' });
  const { post, finish } = await start(t, { config, client });
  await post('/api/list', { text: LIST });
  await post('/api/run', { mode: 'phone', atOnce: 1 });
  const run = await finish((r) => r.status === 'paused');
  assert.match(run.reason, /no money left/);
  assert.equal(run.items.filter((i) => i.state === 'waiting').length, 1);
});

test('another website cannot start calls', async (t) => {
  const { post } = await start(t);
  assert.equal((await post('/api/run', { mode: 'practice' }, { origin: 'https://evil.example' })).status, 403);
});
