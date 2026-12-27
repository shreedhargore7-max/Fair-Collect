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
  ['says what they can manage', ['Yes this is Ravi', 'My salary is late, I need time', '1500', 'after the 5th', 'Yes that works'], 'Agreed a payment plan', 'confirm_plan'],
  ['says both at once', ['Yes', 'I can pay 1500 today and the rest after the 5th', 'ok'], 'Agreed a payment plan', 'confirm_plan'],
  ['can pay nothing today', ['Yes', 'I can pay nothing today', 'on the 5th', 'ok'], 'Agreed a payment plan', 'confirm_plan'],
  ['does not know, so gets the usual plan', ['Yes', 'I need more time', "I don't know", 'not sure', 'ok'], 'Agreed a payment plan', 'confirm_plan'],
  ['takes the second plan', ['Speaking', 'I need more time', '2000', 'the 5th', 'No, too much', 'ok'], 'Agreed a payment plan', 'confirm_plan'],
  ['refuses both plans', ['Yes', 'I need more time', '2000', 'the 5th', 'No', 'No'], 'No plan fits yet', 'no_plan'],
  ['needs longer than the lender allows', ['Yes', 'I can pay nothing today', 'in 4 months'], 'No plan fits yet', 'no_plan'],
  ['the amount they say is all of it', ['Yes', 'I need time', 'actually 4500'], 'Promised to pay today', 'confirm_today'],
  ['is not understood three times', ['Yes', 'blah', 'blah blah', 'blah'], 'The agent could not understand', 'pass_on'],
  ['wants a call another time', ['Yes', 'call me tomorrow evening please'], 'Asked for another time', 'call_back'],
  ['is at a wedding', ['Yes', "I am at my sister's wedding"], 'Asked for another time', 'call_back'],
  ['is busy before saying who they are', ["I'm driving, call me later"], 'Asked for another time', 'call_back'],
  ['a wedding that cost a lot is a reason, not a bad time', ['Yes', 'My sister had her wedding and it was a big expense'], 'Asked what they can manage', 'ask_amount'],
  ['already paid', ['Yes', 'I already paid this!'], 'Customer says it is already paid', 'dispute'],
  ['lost job', ['Yes', "I lost my job. I can't pay."], 'Customer needs help', 'hardship'],
  ['Hinglish job loss', ['haan', 'meri naukri chali gayi'], 'Customer needs help', 'hardship'],
  ['someone else answers', ['No, wrong number'], 'Wrong person', 'wrong_person'],
  ['a relative answers', ['Yes, but this is his wife'], 'Wrong person', 'wrong_person'],
  ['asks us to stop', ['Yes', 'Stop calling me'], 'Asked us to stop', 'stop'],
  ['danger', ['Yes', "I don't want to live anymore"], 'Customer may be in danger', 'crisis'],
  ['changes mind after agreeing', ['Yes', 'I can pay today', 'Actually I lost my job'], 'Customer needs help', 'hardship'],
  ['paying on Friday is not a promise for today', ['Yes', "I'll pay on Friday"], 'Offered a plan', 'offer_plan'],
  ['a repeated promise is not confirmed twice', ['Yes', 'I can pay today', 'I can pay today'], 'Promised to pay today', 'goodbye'],
  ['paying it all today replaces a plan', ['Yes', 'I can pay 1500 today and the rest on the 5th', 'ok', 'I will pay it all today'], 'Promised to pay today', 'confirm_today'],
  ['refusing is not a promise', ['Yes', "I won't pay today"], 'Asked what they can manage', 'ask_amount'],
  ['doubt is not a promise', ['Yes', "I don't think I can pay today"], 'Asked what they can manage', 'ask_amount'],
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

test('the plan is built from their own words, and read back in full', async () => {
  const call = await play(['Yes', 'My salary is late', '1,500', 'after the 5th', 'yes']);
  assert.equal(call.plan.text, '₹1,500 today, ₹1,500 on 6 January and ₹1,500 on 6 February');
  assert.match(call.log.at(-1).text, /₹1,500 today, ₹1,500 on 6 January and ₹1,500 on 6 February.*complaints contact/);
  assert.deepEqual(call.promise.payments.map((p) => [p.date, p.amount, p.paidAt]), [['2026-12-24', 1500, null], ['2027-01-06', 1500, null], ['2027-02-06', 1500, null]]);
  assert.match(call.log.find((m) => m.move === 'ask_amount').text, /^Waiting for late money is stressful\. How much could you manage today/);
});

test('it never asks how much they earn, and asks each question once', async () => {
  const call = await play(['Yes', 'I need time', 'not sure', 'not sure', 'no', 'no']);
  assert.deepEqual(moves(call), ['ask_identity', 'disclose', 'ask_amount', 'ask_when', 'offer_plan', 'offer_plan', 'no_plan']);
  assert.doesNotMatch(call.log.map((m) => m.text).join(' '), /earn|income|how much is your salary/i);
});

test('someone who never says who they are does not go round in circles', async () => {
  const call = await play(['hmm', 'what', 'hmm hmm']);
  assert.deepEqual(moves(call), ['ask_identity', 'ask_identity_again', 'ask_identity_again', 'goodbye']);
});

test('a call-back remembers the day', async () => {
  const day = async (text) => (await play(['Yes', text])).callBack.date;
  assert.equal(await day('call me tomorrow'), '2026-12-25');
  assert.equal(await day('call me back on Monday'), '2026-12-28');
  assert.equal(await day('call me in an hour'), '2026-12-24');
  assert.equal(await day("I'm busy"), '2026-12-25');
});

test('the AI cannot turn a small promise into a big one', async () => {
  const eager = async (c) => ({ intent: c.verified ? 'can_pay_today' : 'identity_confirmed', reply: '' });
  const call = await play(['Yes', 'I can pay 1500 today'], eager);
  assert.equal(call.lastMove, 'ask_when');
  assert.equal(call.canPay.today, 1500);
  assert.equal((await play(['Yes', 'I can pay nothing today'], eager)).lastMove, 'ask_when');
});

test('the AI writes the caring words, but never the question or the plan', async () => {
  const say = (reply) => async (c) => ({ intent: c.verified ? 'needs_time' : 'identity_confirmed', reply: c.verified ? reply : '' });
  const last = async (reply) => (await play(['Yes', 'well'], say(reply))).log.at(-1);
  assert.equal((await last('A broken bike is hard luck. Can you pay ₹9,999 today?')).text, "A broken bike is hard luck. How much could you manage today? It's fine if it's nothing.");
  assert.match((await last('Your family will be ashamed of you.')).blocked.reasons[0].label, /threats|shame/i);
  assert.match((await last('')).text, /^I understand\. How much/);
});

test('follow-up: reminds once, and then a person takes over', async () => {
  const reminder = { callId: 'x', amount: 2850, date: '2027-02-06', rest: [{ date: '2027-03-06', amount: 2850 }] };
  const make = () => new Call({ id: 'f', customer: { id: 'maya', name: 'Maya', amount: 5700, daysLate: 20 }, today: new Date(2027, 1, 7), reminder });
  const pays = make();
  for (const t of ['Yes', 'I will pay it today']) await pays.hear(t);
  assert.match(pays.log.find((m) => m.move === 'remind').text, /You planned to pay ₹2,850 on 6 February/);
  assert.deepEqual(pays.promise.payments.map((p) => [p.date, p.amount]), [['2027-02-07', 2850], ['2027-03-06', 2850]]);
  const quiet = make();
  await quiet.hear('Yes'); quiet.end();
  assert.equal(quiet.kind, 'person');
});

test('private numbers are never saved', async () => {
  const seen = [];
  const call = await play(['Yes', 'my card is 4111 1111 1111 1111'], async (c, text) => { seen.push(text); return { intent: 'unclear', reply: '' }; });
  assert.doesNotMatch(JSON.stringify(call.view()) + seen.join(), /4111/);
});

test('a later hardship cancels an agreed plan', async () => {
  const call = await play(['Yes', 'I can pay 1500 today and the rest on the 5th', 'yes', 'I am in hospital']);
  assert.equal(call.plan, null);
  assert.equal(call.promise, null);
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
