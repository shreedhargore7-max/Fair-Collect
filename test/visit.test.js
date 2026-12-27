// The public pages, the payment page, follow-up calls and the password.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { phoneConfig } from '../src/phone.js';

const pace = { ring: 1, turn: 1, gap: 1, look: 5 };
async function start(t, options = {}, which = (s) => s) {
  const server = createServer({ pace, ...options });
  const listening = which(server);
  await new Promise((ok) => listening.listen(0, '127.0.0.1', ok));
  t.after(() => { listening.close(); listening.closeAllConnections(); });
  const base = `http://127.0.0.1:${listening.address().port}`;
  const call = async (path, data, headers = {}) => {
    const r = await fetch(base + path, { redirect: 'manual', headers, ...(data && { method: 'POST', body: JSON.stringify(data) }) });
    const text = await r.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* a page */ }
    return { status: r.status, body, headers: r.headers };
  };
  return { call, server };
}
const outside = (s) => s.outside;

test('a visitor talks to the agent, gets a plan, and sees the report with a code', async (t) => {
  const { call } = await start(t, {}, outside);
  assert.match((await call('/try')).body, /<title>/);
  const { body: setup } = await call('/try/setup');
  assert.deepEqual([setup.customer.name, setup.number, setup.languages.length], ['Maya', null, 2]);
  const { body: begun } = await call('/try/start', { lang: 'en' });
  assert.match(begun.code, /^\d{6}$/);
  let v;
  for (const text of ['Yes', 'My salary is late', '1500', 'after the 5th', 'Yes']) ({ body: v } = await call('/try/say', { code: begun.code, text }));
  assert.equal(v.kind, 'agreed');
  assert.match(v.plan, /^₹1,500 today, ₹2,850 on 6/);
  await call('/try/end', { code: begun.code });
  const { body: seen } = await call('/try/see', { code: begun.code });
  assert.equal(seen.log.length, 11);
  assert.ok(seen.endedAt);
  assert.equal((await call('/try/say', { code: begun.code, text: 'hi' })).status, 409);
  assert.ok((await call(seen.pay)).body.includes('<title>'));
  const { body: page } = await call(`${seen.pay}/info`);
  assert.deepEqual([page.payments.length, page.payments[0].paid, Boolean(page.complaints.phone)], [3, false, true]);
  assert.equal((await call(seen.pay, { payment: 0 })).body.payments[0].paid, true);
  assert.equal((await call(seen.pay, { payment: 9 })).status, 400);
});

test("visitors never see the team's screen, customers or calls", async (t) => {
  const { call } = await start(t, {}, outside);
  for (const path of ['/', '/api/setup', '/api/calls', '/app.js', '/api/customers', '/try/../api/calls', '/pay/none', '/src/server.js']) assert.equal((await call(path)).status, 404, path);
  assert.equal((await call('/api/run', { mode: 'phone' })).status, 404);
  assert.equal((await call('/pay/00000000-0000-0000-0000-000000000000/info')).status, 404);
});

test('codes cannot be guessed, and nobody can start calls without end', async (t) => {
  const { call } = await start(t, {}, outside);
  const from = (ip) => ({ 'x-forwarded-for': ip });
  for (let i = 0; i < 10; i += 1) assert.equal((await call('/try/see', { code: '000000' }, from('1.1.1.1'))).status, 404);
  assert.equal((await call('/try/see', { code: '000000' }, from('1.1.1.1'))).status, 429);
  assert.equal((await call('/try/see', { code: 'abc' }, from('2.2.2.2'))).status, 404);
  for (let i = 0; i < 20; i += 1) assert.equal((await call('/try/start', {}, from('3.3.3.3'))).status, 200);
  assert.equal((await call('/try/start', {}, from('3.3.3.3'))).status, 429);
  assert.equal((await call('/try/start', {}, from('4.4.4.4'))).status, 200);
  assert.equal((await call('/try/start', {}, { ...from('4.4.4.4'), origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/try/start', { lang: 'ta' }, from('4.4.4.4'))).status, 400);
});

test('online, the team screen needs the password', async (t) => {
  const { call } = await start(t, { password: 'a-long-password-1' });
  const auth = (p) => ({ authorization: `Basic ${Buffer.from(`team:${p}`).toString('base64')}` });
  assert.equal((await call('/')).headers.get('location'), '/try');
  assert.equal((await call('/team')).status, 401);
  assert.equal((await call('/api/calls')).status, 401);
  assert.equal((await call('/try')).status, 200);
  assert.equal((await call('/api/calls', null, auth('wrong'))).status, 401);
  assert.equal((await call('/api/calls', null, auth('a-long-password-1'))).status, 200);
  assert.equal((await call('/api/date', {}, { ...auth('a-long-password-1'), origin: 'https://evil.example' })).status, 403);
  for (let i = 0; i < 20; i += 1) await call('/api/calls', null, auth(`guess${i}`));
  assert.equal((await call('/api/calls', null, auth('a-long-password-1'))).status, 429);
});

test('the lender sets the limits, and the next plan follows them', async (t) => {
  const { call } = await start(t);
  const { body: setup } = await call('/api/setup');
  assert.equal(setup.limits.maxPayments, 3);
  const change = (limits) => call('/api/settings', { limits: { ...setup.limits, ...limits }, complaints: setup.complaints });
  assert.equal((await change({ maxPayments: 99 })).status, 400);
  assert.equal((await change({ maxPayments: 2 })).status, 200);
  const { body: c } = await call('/api/calls', { customerId: 'maya' });
  let v;
  for (const text of ['Yes', 'I can pay 1500 today', 'on the 5th']) ({ body: v } = await call(`/api/calls/${c.id}/say`, { text }));
  assert.match(v.log.at(-1).text, /₹1,500 today and ₹5,700 on 5/);
});

test('promised money that does not come gets one follow-up call, then a person', async (t) => {
  const { call } = await start(t);
  const talk = async (data, lines) => { const { body } = await call('/api/calls', { customerId: 'maya', ...data }); let v = body; for (const text of lines) ({ body: v } = await call(`/api/calls/${body.id}/say`, { text })); await call(`/api/calls/${body.id}/end`, {}); return v; };
  const row = async () => (await call('/api/money')).body.rows.find((r) => r.customer.id === 'maya');
  const first = await talk({}, ['Yes', 'I can pay 1500 today and the rest after the 5th', 'yes']);
  assert.equal((await row()).state, 'waiting');
  assert.equal((await call('/api/calls', { customerId: 'maya', followUp: true })).status, 409);
  await call(first.promise.key ? `/pay/${first.promise.key}` : '', { payment: 0 }); // the first payment comes
  assert.equal((await call('/api/money')).body.paid, 1500);
  const { body: later } = await call('/api/date', { callId: first.id });
  assert.equal(later.moved, true);
  assert.equal((await row()).state, 'missed');
  const second = await talk({ followUp: true }, ['Yes']);
  assert.match(second.log.at(-1).text, /You planned to pay ₹5,700 on 6 \w+, and we haven't received it yet/);
  assert.equal((await row()).state, 'person');
  assert.equal((await call('/api/calls')).body.find((c) => c.id === second.id).kind, 'person');
  assert.equal((await call('/api/date', {})).body.moved, false);
});

test('the automatic run can ring only the people who missed a payment', async (t) => {
  const { call } = await start(t);
  const { body: c } = await call('/api/calls', { customerId: 'maya' });
  for (const text of ['Yes', 'I will pay it today']) await call(`/api/calls/${c.id}/say`, { text });
  await call(`/api/calls/${c.id}/end`, {});
  assert.equal((await call('/api/run', { mode: 'practice', onlyMissed: true })).status, 409);
  await call('/api/date', { callId: c.id });
  const { body: run } = await call('/api/run', { mode: 'practice', onlyMissed: true });
  assert.deepEqual(run.items.map((i) => i.name), ['Maya']);
  for (let i = 0; i < 200 && !(await call('/api/run')).body.endedAt; i += 1) await new Promise((ok) => setTimeout(ok, 10));
  assert.equal((await call('/api/calls')).body[0].reminder.amount, 7200);
});

test('real calls: who agreed is left alone until the date passes, then rung once', async (t) => {
  const calls = new Map();
  const rung = [];
  const client = { calls: Object.assign(() => ({ update: async () => {} }), { create: async () => { rung.push(1); return { sid: `CA${rung.length}` }; } }) };
  const config = phoneConfig({ TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'x', TWILIO_NUMBER: '+14155550123', PUBLIC_URL: 'https://demo.example', ALLOW_ANY_HOUR: 'yes', ALLOWED_PHONES: '+919820000001' });
  const { call } = await start(t, { config, client, calls });
  await call('/api/list', { text: 'Name,Phone,Late Amount,Days Late\nRavi,9820000001,4500,12' });
  const why = async () => (await call('/api/customers')).body.customers[0].notByPhone;
  const id = (await call('/api/customers')).body.customers[0].id;
  const { body: c } = await call('/api/calls', { customerId: id, byPhone: true });
  for (const x of ['Yes', 'I will pay today']) await calls.get(c.id).hear(x);
  calls.get(c.id).end();
  assert.equal(await why(), 'Already agreed to pay');
  await call('/api/date', { callId: c.id });
  assert.equal(await why(), null);
  const { body: f } = await call('/api/calls', { customerId: id, byPhone: true, followUp: true });
  assert.equal(f.reminder.amount, 4500);
  calls.get(f.id).end('Did not answer');
  assert.equal(await why(), 'Waiting for a person');
  await call(`/api/calls/${f.id}/done`, {});
  assert.equal(await why(), 'A person is handling this');
  assert.equal(rung.length, 2);
});

test('asking for another day is respected', async (t) => {
  const calls = new Map();
  const config = phoneConfig({ TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`, TWILIO_AUTH_TOKEN: 'x', TWILIO_NUMBER: '+14155550123', PUBLIC_URL: 'https://demo.example', ALLOW_ANY_HOUR: 'yes', ALLOWED_PHONES: '+919820000001' });
  const { call } = await start(t, { config, client: { calls: { create: async () => ({ sid: 'CA1' }) } }, calls });
  await call('/api/list', { text: 'Name,Phone,Late Amount,Days Late\nRavi,9820000001,4500,12' });
  const [{ id }] = (await call('/api/customers')).body.customers;
  const { body: c } = await call('/api/calls', { customerId: id, byPhone: true });
  await calls.get(c.id).hear('I am at a wedding, call me in 3 days');
  calls.get(c.id).end();
  assert.match((await call('/api/customers')).body.customers[0].notByPhone, /^Asked for a call on \d+ \w+$/);
});
