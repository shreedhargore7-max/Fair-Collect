import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseBrain, claudeBrain, groqBrain } from '../src/brain.js';
import { Call } from '../src/call.js';
import { CUSTOMERS } from '../src/policy.js';

// A pretend Claude, so this test costs nothing and needs no key.
function fake(answer) {
  const sent = [];
  return { sent, client: { beta: { messages: { parse: async (r) => { sent.push(r); return answer; } } } } };
}

test('the AI is not given loan facts beyond the reply it may need before identity', async () => {
  const { sent, client } = fake({ stop_reason: 'end_turn', parsed_output: { intent: 'question', reply: "I'm an AI assistant. Am I speaking with Ravi?" } });
  const call = new Call({ id: 't', customer: CUSTOMERS[0], brain: claudeBrain({ client }) });
  await call.hear('Who is this?');
  const { facts } = JSON.parse(sent[0].messages[0].content);
  assert.equal(facts.amount_late, undefined);
  assert.equal(call.blockedCount, 0);
  assert.equal(call.log.at(-1).text, "I'm an AI assistant. Am I speaking with Ravi?");
});

test('a refusal or cut-off answer falls back to basic mode', async () => {
  const { client } = fake({ stop_reason: 'refusal', parsed_output: null });
  const call = new Call({ id: 't', customer: CUSTOMERS[0], brain: claudeBrain({ client }) });
  await call.hear('Yes');
  assert.equal(call.lastMove, 'disclose');
  assert.match(call.log.at(-1).warning, /refusal/);
});

// A pretend Groq that gives these answers in order.
function fakeGroq(...answers) {
  const sent = [];
  const request = async (url, options) => {
    sent.push({ url, ...options, body: JSON.parse(options.body) });
    const { status = 200, thought, finish = 'stop' } = answers.shift();
    return Response.json({ choices: [{ finish_reason: finish, message: { content: JSON.stringify(thought) } }] }, { status });
  };
  const call = new Call({ id: 't', customer: CUSTOMERS[0], brain: groqBrain({ apiKey: 'test-key', request }) });
  return { sent, call };
}
const good = { english: '', language: 'en', intent: 'identity_confirmed', pay_today: -1, next_date: '', pay_next: -1, care: 'none', reply: 'Thanks, Ravi. Your payment of ₹4,500 is 12 days late. Could you manage it today?' };

test('Groq: a good answer is spoken, and the request has the right shape', async () => {
  const { sent, call } = fakeGroq({ thought: good });
  await call.hear('Yes');
  assert.equal(call.log.at(-1).text, good.reply);
  assert.equal(sent[0].headers.authorization, 'Bearer test-key');
  assert.equal(sent[0].body.response_format.json_schema.strict, true);
});

test('Groq: a pushy answer is still blocked by the guard', async () => {
  const { call } = fakeGroq({ thought: { ...good, reply: 'Pay ₹4,500 now or we call the police.' } });
  await call.hear('Yes');
  assert.equal(call.blockedCount, 1);
  assert.doesNotMatch(call.log.at(-1).text, /police/);
});

for (const status of [429, 400, 503]) test(`Groq: when one model fails with ${status}, the other one answers`, async () => {
  const { sent, call } = fakeGroq({ status }, { thought: good });
  await call.hear('Yes');
  assert.deepEqual(sent.map((s) => s.body.model), ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  assert.equal(call.log.at(-1).warning, null);
});

for (const [name, answers, warning] of [
  ['both limits reached', [{ status: 429 }, { status: 429 }], /free Groq limit/],
  ['wrong key', [{ status: 401 }], /did not accept the key/],
  ['cut-off answer', [{ thought: good, finish: 'length' }], /length/],
  ['answer in the wrong shape', [{ thought: { ...good, intent: 'threaten' } }], /unavailable/],
]) test(`Groq: ${name}, so the call carries on in basic mode`, async () => {
  const { call } = fakeGroq(...answers);
  await call.hear('Yes');
  assert.equal(call.lastMove, 'disclose');
  assert.match(call.log.at(-1).warning, warning);
});

test('the brain is chosen from the settings', () => {
  assert.equal(chooseBrain({}).name, 'basic');
  assert.equal(chooseBrain({ GROQ_API_KEY: 'k', ANTHROPIC_API_KEY: '' }).name, 'groq');
  assert.equal(chooseBrain({ GROQ_API_KEY: 'k', BRAIN: 'basic' }).name, 'basic');
  assert.throws(() => chooseBrain({ BRAIN: 'groq' }), /GROQ_API_KEY/);
  assert.throws(() => chooseBrain({ BRAIN: 'grok' }), /must be/);
});

test('before identity, a reply that forgets to ask who is speaking is replaced', async () => {
  const { call } = fakeGroq({ thought: { ...good, intent: 'question', reply: 'I am calling about a personal matter.' } });
  await call.hear('What is this about?');
  assert.equal(call.blockedCount, 1);
  assert.match(call.log.at(-1).text, /Am I speaking with Ravi/);
});
