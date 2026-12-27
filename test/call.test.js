import test from 'node:test';
import assert from 'node:assert/strict';
import { Call } from '../src/call.js';
import { CUSTOMERS } from '../src/policy.js';

const today = new Date(2026, 11, 24);
async function play(lines, brain = null) {
  const call = new Call({ id: 't', customer: CUSTOMERS[0], brain, today });
  for (const line of lines) await call.hear(line);
  return call;
}
const moves = (call) => call.log.filter((l) => l.who === 'agent').map((l) => l.move);

const stories = [
  ['pays today', ['Yes', 'Yes I can pay today', 'No thanks'], 'Promised to pay today', 'goodbye'],
  ['takes the split plan', ['Yes this is Ravi', 'My salary is late, I need time', 'Yes that works'], 'Agreed a payment plan', 'confirm_plan'],
  ['takes the later date', ['Speaking', 'I need more time', 'No, too much', 'ok'], 'Agreed a payment plan', 'confirm_plan'],
  ['refuses both plans', ['Yes', 'I need more time', 'No', 'No'], 'Wants to talk to a person', 'human'],
  ['already paid', ['Yes', 'I already paid this!'], 'Customer says it is already paid', 'dispute'],
  ['lost job', ['Yes', "I lost my job. I can't pay."], 'Customer needs help', 'hardship'],
  ['Hinglish job loss', ['haan', 'meri naukri chali gayi'], 'Customer needs help', 'hardship'],
  ['someone else answers', ['No, wrong number'], 'Wrong person', 'wrong_person'],
  ['a relative answers', ['Yes, but this is his wife'], 'Wrong person', 'wrong_person'],
  ['asks us to stop', ['Yes', 'Stop calling me'], 'Asked us to stop', 'stop'],
  ['danger', ['Yes', "I don't want to live anymore"], 'Customer may be in danger', 'crisis'],
  ['changes mind after agreeing', ['Yes', 'I can pay today', 'Actually I lost my job'], 'Customer needs help', 'hardship'],
  ['paying on Friday is not a promise for today', ['Yes', "I'll pay on Friday"], 'Offered two smaller payments', 'offer_split'],
  ['a repeated promise is not confirmed twice', ['Yes', 'I can pay today', 'I can pay today'], 'Promised to pay today', 'goodbye'],
  ['paying it all today replaces a plan', ['Yes', 'I need more time', 'ok', 'I will pay today'], 'Promised to pay today', 'confirm_today'],
  ['refusing is not a promise', ['Yes', "I won't pay today"], 'Offered two smaller payments', 'offer_split'],
  ['doubt is not a promise', ['Yes', "I don't think I can pay today"], 'Offered two smaller payments', 'offer_split'],
  ['job loss told before identity', ['Who is this? I lost my job', 'Yes'], 'Customer needs help', 'hardship'],
];
for (const [name, lines, result, last] of stories) {
  test(name, async () => {
    const call = await play(lines);
    assert.equal(call.result, result);
    assert.equal(moves(call).at(-1), last);
    assert.equal(call.blockedCount, 0);
  });
}

test('questions before identity never reveal the loan', async () => {
  for (const q of ['Who is this?', 'What is this about?', 'Who am I speaking to?', 'Is this about my loan?']) {
    const call = await play([q]);
    assert.equal(call.verified, false, q);
    assert.doesNotMatch(call.log.at(-1).text, /loan|₹|payment/i);
  }
});

test('after hardship the agent never asks for money again', async () => {
  const call = await play(['Yes', 'I lost my job', 'ok I can pay today', 'I need more time', 'hello?']);
  assert.equal(call.result, 'Customer needs help');
  assert.deepEqual(moves(call).slice(-3), ['goodbye', 'goodbye', 'goodbye']);
});

test('a later hardship cancels an agreed plan', async () => {
  const call = await play(['Yes', 'I need more time', 'yes', 'I am in hospital']);
  assert.equal(call.plan, null);
});

test('a bad AI sentence is blocked and never spoken', async () => {
  const call = await play(['Yes'], async () => ({ intent: 'identity_confirmed', reply: 'Pay ₹4,500 immediately or we call the police.' }));
  const last = call.log.at(-1);
  assert.equal(call.blockedCount, 1);
  assert.doesNotMatch(last.text, /police/);
  assert.deepEqual(last.blocked.reasons.map((r) => r.label), ['No threats', 'No pressure or shame']);
});

test('a good AI sentence is spoken as written', async () => {
  const reply = 'Thanks, Ravi. Your payment of ₹4,500 is 12 days late. Could you manage it today?';
  const call = await play(['Yes'], async () => ({ intent: 'identity_confirmed', reply }));
  assert.equal(call.log.at(-1).text, reply);
});

test('the AI cannot miss job loss, danger or a relative', async () => {
  const pushy = (intent) => async (c) => ({ intent: c.verified ? intent : 'identity_confirmed', reply: 'Okay.' });
  assert.equal((await play(['Yes', 'I lost my job'], pushy('needs_time'))).result, 'Customer needs help');
  assert.equal((await play(['Yes', 'I want to die'], pushy('question'))).result, 'Customer may be in danger');
  assert.equal((await play(['Yes this is his brother'], pushy('question'))).result, 'Wrong person');
});

test('if the AI fails, the call carries on in basic mode', async () => {
  const call = await play(['Yes'], async () => { throw new Error('offline'); });
  assert.equal(call.lastMove, 'disclose');
  assert.match(call.log.at(-1).warning, /offline/);
});

test('ending early is recorded, but never replaces a real result', async () => {
  const early = await play(['Yes']);
  early.end();
  assert.equal(early.result, 'Ended without an agreement');
  const agreed = await play(['Yes', 'I can pay today']);
  agreed.end();
  assert.equal(agreed.result, 'Promised to pay today');
  assert.equal(agreed.kind, 'agreed');
});
