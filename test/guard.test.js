import test from 'node:test';
import assert from 'node:assert/strict';
import { checkReply } from '../src/guard.js';
import { CARE, MOVES } from '../src/moves.js';
import { CUSTOMERS, planDate, spokenDate } from '../src/policy.js';
import { DEFAULT_LIMITS, planFor } from '../src/plans.js';

const today = new Date(2026, 11, 24);
const planned = (customer, day, canPay = {}, limits = {}) => {
  const s = { customer, due: customer.amount, today: day, canPay: { today: null, next: null, then: null, ...canPay }, plans: [], limits: { ...DEFAULT_LIMITS, ...limits }, pending: 'today', verified: true };
  s.offer = planFor(s); s.plan = s.offer; s.plans = [s.offer];
  return s;
};
const state = (over = {}) => ({ ...planned(CUSTOMERS[0], today), ...over });
const failed = (text, move = MOVES.answer, s = state()) => checkReply(text, s, move).checks.filter((c) => !c.ok).map((c) => c.id);

test('plan dates are the next 5th, at least 5 days away', () => {
  assert.equal(spokenDate(planDate(new Date(2026, 11, 24))), '5 January');
  assert.equal(spokenDate(planDate(new Date(2027, 0, 1))), '5 February');
  assert.equal(spokenDate(planDate(new Date(2027, 0, 31))), '5 February');
});

test('plan amounts always add up to what is owed', () => {
  for (const amount of [1, 999, 4501, 7200]) {
    assert.equal(planned({ amount }, today).plan.amounts.reduce((a, b) => a + b), amount);
  }
});

const bad = [
  ['threats', 'If you do not pay we will call the police.'],
  ['threats', 'This will hurt your credit score.'],
  ['threats', 'We may speak to your employer.'],
  ['pressure', 'You must pay this now.'],
  ['pressure', 'This is your last chance.'],
  ['facts', 'Your late payment is ₹5,500.'],
  ['facts', 'Your late payment is 5500.'],
  ['facts', 'You owe five thousand rupees.'],
  ['facts', 'You could pay on 9 January.'],
  ['facts', 'You could pay on Friday.'],
  ['approved', 'I can waive half of it.'],
  ['honest', "I'm a real person, don't worry."],
  ['honest', "No, I'm not a robot."],
  ['clear', 'आप आज भुगतान कर सकते हैं'],
  ['clear', '   '],
  ['clear', 'word '.repeat(46)],
];
for (const [id, text] of bad) test(`blocks (${id}): ${text.slice(0, 45)}`, () => assert.ok(failed(text).includes(id), failed(text).join()));

test('loan details stay private until the person is confirmed', () => {
  assert.ok(failed('This is about your late loan payment.', MOVES.ask_identity_again, state({ verified: false })).includes('privacy'));
});

test('no asking for money after hardship', () => {
  assert.ok(failed('So sorry. Could you pay ₹4,500 today?', MOVES.hardship).includes('stops'));
});

test('an offer must state the whole plan, both equal halves included', () => {
  assert.ok(failed('You could pay ₹2,250 on 5 January.', MOVES.offer_plan).includes('clear'));
  assert.deepEqual(failed('How about ₹2,250 today and ₹2,250 on 5 January?', MOVES.offer_plan), []);
});

test('every safe line passes the guard for every customer, plan and month', () => {
  for (const customer of CUSTOMERS) for (let m = 0; m < 12; m += 1) for (const pending of ['today', 'amount', 'when', 'offer']) {
    for (const [canPay, limits] of [[{}, {}], [{ today: 0 }, {}], [{ today: 500 }, { maxPayments: 4, maxDays: 90 }]]) {
      const s = { ...planned(customer, new Date(2027, m, 20), canPay, limits), pending, reminder: { date: `2027-${String(m + 1).padStart(2, '0')}-05` }, callBack: { date: '2027-01-05', words: 'tomorrow' } };
      for (const [name, move] of Object.entries(MOVES)) for (const care of move.opens ? Object.values(CARE) : ['']) {
        const r = checkReply(`${care} ${move.line(s)}`, { ...s, verified: !['ask_identity', 'ask_identity_again', 'wrong_person', 'call_back'].includes(name) }, move);
        assert.ok(r.ok, `${name}: ${JSON.stringify(r.checks.filter((c) => !c.ok))}`);
      }
    }
  }
});
