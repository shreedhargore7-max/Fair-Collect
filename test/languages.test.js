import test from 'node:test';
import assert from 'node:assert/strict';
import { Call, INTENTS } from '../src/call.js';
import { askedLanguage, LANGUAGES, localDate, spoken } from '../src/languages.js';
import { CARE, MOVES } from '../src/moves.js';
import { planFor } from '../src/plans.js';
import { CUSTOMERS, rupees } from '../src/policy.js';

const today = new Date(2026, 11, 24);
const SCRIPT = { hi: 'Devanagari', mr: 'Devanagari', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', ml: 'Malayalam' };
const start = (options = {}) => new Call({ id: 't', customer: CUSTOMERS[0], today, ...options });

for (const [lang, script] of Object.entries(SCRIPT)) {
  test(`every ${LANGUAGES[lang].name} sentence is complete, in its own script, with the right facts`, () => {
    const cares = [null, ...Object.keys(CARE)];
    for (const name of Object.keys(MOVES)) for (const canPay of [{}, { today: 0 }, { today: 1500 }, { today: 0, then: 4500 }]) for (const pending of ['today', 'amount', 'when', 'offer']) for (const care of MOVES[name].opens ? cares : [null]) {
      const call = start({ lang });
      Object.assign(call, { verified: !name.startsWith('ask_identity'), pending, reminder: { date: '2027-01-05' }, callBack: { date: '2027-01-05', words: '' } });
      Object.assign(call.canPay, canPay);
      if (name !== 'offer_plan') { call.offer = planFor(call); call.plans = [call.offer]; }
      const text = call.say(name, null, care);
      const plan = name === 'confirm_plan' ? call.plan : call.offer;
      assert.doesNotMatch(text, /[{}]|undefined|null/, `${lang} ${name}`);
      const other = text.replace(/Demo Finance|AI|Ravi|[\p{Script=Common}\p{Script=Inherited}]/gu, '').replace(new RegExp(`\\p{Script=${script}}`, 'gu'), '');
      assert.equal(other, '', `${lang} ${name}: ${text}`);
      const allowed = ['₹4,500', ...plan.amounts.map(rupees)];
      for (const amount of text.match(/₹[\d,]*\d/g) ?? []) assert.ok(allowed.includes(amount), text);
      if (['offer_plan', 'confirm_plan'].includes(name)) for (const d of plan.dates) assert.ok(text.includes(localDate(d, lang)), text);
      if (['ask_identity', 'ask_identity_again', 'wrong_person', 'call_back'].includes(name)) assert.doesNotMatch(text, /₹|\d/);
      if (MOVES[name].noAsk) assert.doesNotMatch(text, /₹/);
    }
  });
}

test('every meaning, at every stage, in every language, gets a reply', async () => {
  const yes = 'identity_confirmed';
  const offered = [yes, 'needs_time', 'needs_time', 'needs_time'];
  const paths = [[], [yes], [yes, 'needs_time'], [yes, 'needs_time', 'needs_time'], offered, [...offered, 'rejects_plan'], [...offered, 'rejects_plan', 'rejects_plan'],
    [yes, 'unclear', 'unclear'], ['unclear', 'unclear'], [yes, 'can_pay_today'], [...offered, 'accepts_plan'], [yes, 'hardship'], ['wants_human'], ['crisis'], [yes, 'call_later']];
  for (const language of Object.keys(LANGUAGES)) {
    for (const path of paths) {
      for (const last of INTENTS) {
        let intent;
        const call = start({ lang: language, brain: async () => ({ english: '', language, intent, reply: '' }) });
        for (intent of [...path, last]) assert.ok(await call.hear('...'), `${language} ${path} ${last}`);
        if (last === 'crisis') assert.equal(call.kind, 'urgent');
      }
    }
  }
});

test('answers in the language the customer speaks, with an English copy for the team', async () => {
  const brain = async () => ({ english: 'Yes, this is Ravi.', language: 'ta', intent: 'identity_confirmed', reply: 'Pay now or we call the police.' });
  const call = start({ brain });
  await call.hear('ஆமாம், நான் ரவி');
  const [said, reply] = call.log.slice(-2);
  assert.equal(call.lang, 'ta');
  assert.equal(said.english, 'Yes, this is Ravi.');
  assert.match(reply.text, /₹4,500/);
  assert.match(reply.text, /\p{Script=Tamil}/u);
  assert.match(reply.english, /₹4,500 is 12 days late/);
  assert.equal(call.blockedCount, 0); // the AI's own words are never used here
});

test('danger is caught from the English version when the AI misses it', async () => {
  const call = start({ lang: 'te', brain: async () => ({ english: "I don't want to live anymore", language: 'te', intent: 'unclear', reply: '' }) });
  await call.hear('నాకు బతకాలని లేదు');
  assert.equal(call.kind, 'urgent');
});

test('without the AI, a language we cannot read goes to a person', async () => {
  const call = start({ lang: 'ta' });
  await call.hear('ஆமாம்');
  assert.equal(call.log.at(-1).move, 'ask_identity_again');
  await call.hear('ஆமாம்');
  assert.equal(call.log.at(-1).move, 'pass_on');
});

test('"nothing else" after an agreement keeps the plan, but "do not call me" is respected', async () => {
  const agreed = async (words, english) => {
    let intent = 'identity_confirmed';
    const call = start({ brain: async () => ({ english, language: 'en', intent, reply: '' }) });
    for (intent of ['identity_confirmed', 'needs_time', 'needs_time', 'needs_time', 'accepts_plan']) await call.hear('ok');
    intent = 'stop';
    await call.hear(words);
    return call;
  };
  const kept = await agreed('और कुछ नहीं चाहिए मुझे', "I don't need anything else");
  assert.equal(kept.result, 'Agreed a payment plan');
  assert.ok(kept.plan);
  assert.equal(kept.log.at(-1).move, 'goodbye');
  assert.equal((await agreed('मुझे फिर परेशान मत करना', 'Do not bother me again')).result, 'Asked us to stop');
  assert.equal((await agreed('और कुछ नहीं, फोन मत करना', "Nothing else, don't call me")).result, 'Asked us to stop');
});

test('asking for a language works without relying on the AI', async () => {
  const asks = { 'Can you speak Tamil?': 'ta', 'Marathi please': 'mr', 'hindi mein baat karo': 'hi', 'मराठी में बात करो': 'mr', 'हिंदी में बोलिए': 'hi', 'தமிழ் பேசுங்கள்': 'ta', 'please talk to me in English': 'en' };
  for (const [words, code] of Object.entries(asks)) assert.equal(askedLanguage(words), code, words);
  for (const words of ["I don't speak Tamil", 'I live in Tamil Nadu', 'Yes speaking', 'my English teacher is ill']) assert.equal(askedLanguage(words), null, words);
  const call = start({ brain: async () => ({ english: 'Can you speak Tamil?', language: 'en', intent: 'question', reply: 'Hello' }) });
  await call.hear('Can you speak Tamil?');
  assert.equal(call.lang, 'ta');
});

test('amounts are read out in the right language', () => {
  assert.equal(spoken('₹2,250 ಇಂದು', 'kn'), '2,250 ರೂಪಾಯಿ ಇಂದು');
  assert.equal(spoken('Pay ₹4,500 today'), 'Pay 4,500 rupees today');
});
