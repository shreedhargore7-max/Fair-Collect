import test from 'node:test';
import assert from 'node:assert/strict';
import { checkFacts, digits, hidePrivate, readFacts } from '../src/facts.js';
import { addMonths, dayKey, DEFAULT_LIMITS, fromKey, makePlan, planFor, readLimits } from '../src/plans.js';

const now = new Date(2027, 0, 20); // 20 January 2027, a Wednesday
const facts = (text, pending, due = 7200) => { const f = readFacts(text, { today: now, due, pending }); return [f.today, f.next?.slice(5) ?? null, f.then]; };

test("Maya's plan from the design: 1,500 now and the rest after salary day", () => {
  const plan = makePlan({ owed: 7200, now, today: 1500, next: fromKey('2027-02-06') });
  assert.equal(plan.text, '₹1,500 today, ₹2,850 on 6 February and ₹2,850 on 6 March');
});

test('nothing today is allowed, unless the lender says no', () => {
  const ask = { owed: 7200, now, today: 0, next: fromKey('2027-02-06') };
  assert.equal(makePlan(ask).text, '₹3,600 on 6 February and ₹3,600 on 6 March');
  assert.equal(makePlan(ask, { ...DEFAULT_LIMITS, startLater: false }), null);
  assert.equal(makePlan({ ...ask, today: 200 }).text, '₹3,600 on 6 February and ₹3,600 on 6 March'); // too small to count
  assert.equal(makePlan({ ...ask, then: 7200 }).text, 'the full ₹7,200 on 6 February');
});

test('a plan that cannot fit goes to a person', () => {
  assert.equal(makePlan({ owed: 7200, now, today: 1500, next: fromKey('2027-04-20') }), null);
  assert.equal(makePlan({ owed: 7200, now, today: 0, next: fromKey('2027-02-06'), then: 100 }), null);
  assert.equal(makePlan({ owed: 7200, now, today: 0, next: fromKey('2027-03-01'), then: 3000 }), null);
});

test('thousands of plans: always inside the limits, always adding up, never more than they said', () => {
  let made = 0;
  for (let i = 0; i < 20_000; i += 1) {
    const pick = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
    const limits = { maxPayments: pick(1, 4), maxDays: pick(7, 90), minFirst: pick(1, 2000), startLater: pick(0, 1) === 1 };
    const start = new Date(2027, pick(0, 11), pick(1, 31));
    const w = { owed: pick(10, 60_000), now: start, today: pick(0, 3) ? pick(0, 9000) : 0, next: new Date(2027, start.getMonth(), start.getDate() + pick(1, 70)), then: pick(0, 1) ? pick(100, 9000) : null };
    const plan = makePlan(w, limits);
    if (!plan) continue;
    made += 1;
    const why = JSON.stringify([w, limits, plan]);
    const { payments } = plan;
    assert.equal(payments.reduce((n, p) => n + p.amount, 0), w.owed, why);
    assert.ok(payments.length <= limits.maxPayments && payments.every((p) => Number.isInteger(p.amount) && p.amount > 0), why);
    assert.ok(fromKey(payments.at(-1).date) <= new Date(start.getFullYear(), start.getMonth(), start.getDate() + limits.maxDays), why);
    assert.ok(payments[0].amount >= Math.min(limits.minFirst, w.owed), why);
    const now1 = payments.find((p) => p.date === dayKey(start));
    assert.ok(!now1 || now1.amount <= w.today, why);
    const next1 = payments.find((p) => p.date === dayKey(w.next));
    if (w.then !== null && next1) assert.ok(next1.amount <= w.then, why);
    if (!now1) assert.ok(limits.startLater, why);
    assert.equal(new Set(payments.map((p) => p.date)).size, payments.length, why);
  }
  assert.ok(made > 5000);
});

test('the second plan is different and never asks for more today', () => {
  const s = { customer: { amount: 7200 }, today: now, canPay: { today: 1500, next: '2027-02-06', then: null }, plans: [], limits: DEFAULT_LIMITS };
  const first = planFor(s);
  const second = planFor({ ...s, plans: [first] });
  assert.equal(second.text, '₹3,600 on 6 February and ₹3,600 on 6 March');
  const third = planFor({ ...s, canPay: { today: 1000, next: '2027-02-06', then: null }, plans: [first] });
  assert.equal(third.text, '₹1,000 today, ₹3,100 on 6 February and ₹3,100 on 6 March');
});

test('month ends are handled', () => assert.equal(dayKey(addMonths(new Date(2027, 0, 31), 1)), '2027-02-28'));

test('lender limits must make sense', () => {
  assert.deepEqual(readLimits({ ...DEFAULT_LIMITS, extra: 1 }), DEFAULT_LIMITS);
  for (const wrong of [{ maxPayments: 0 }, { maxPayments: 12 }, { maxDays: 1000 }, { minFirst: -5 }, { minFirst: '500' }]) assert.throws(() => readLimits({ ...DEFAULT_LIMITS, ...wrong }), /whole number/);
});

const said = [
  ['My salary comes on the 5th. I can pay 1,500 now.', null, [1500, '02-06', null]],
  ['I can pay 1500 today and the rest after the 5th', null, [1500, '02-06', 7200]],
  ['I can pay nothing today', null, [0, null, null]],
  ["I can't pay anything right now", null, [0, null, null]],
  ['two thousand five hundred', 'amount', [2500, null, null]],
  ['fifteen hundred rupees', 'amount', [1500, null, null]],
  ['maybe ₹1,000', 'amount', [1000, null, null]],
  ['nothing', 'amount', [0, null, null]],
  ['No', 'amount', [0, null, null]],
  ['I can do 2k today', null, [2000, null, null]],
  ['half now and half on 10 February', null, [3600, '02-10', 3600]],
  ["I'll pay on Friday", null, [0, '01-22', 7200]],
  ['I can pay 2000 on the 5th', null, [0, '02-05', 2000]],
  ['on the fifth', 'when', [null, '02-05', null]],
  ['5', 'when', [null, '02-05', null]],
  ['after the twenty-fifth', 'when', [null, '01-26', null]],
  ['in 10 days', 'when', [null, '01-30', null]],
  ['next week', 'when', [null, '01-27', null]],
  ['March 3rd', 'when', [null, '03-03', null]],
  ['end of the month', 'when', [null, '01-31', null]],
  ['next month', 'when', [null, '02-05', null]],
  ['I can pay today', null, [null, null, null]],
  ["I don't know", 'amount', [null, null, null]],
  ['I already paid 1500 on Friday', null, [null, null, null]],
  ['Why is it 20 days late?', null, [null, null, null]],
  ['I need more time', null, [null, null, null]],
];
for (const [text, pending, want] of said) test(`understands: ${text}`, () => assert.deepEqual(facts(text, pending), want));

test('number words', () => {
  for (const [words, n] of [['one thousand two hundred and fifty', '1250'], ['a thousand', '1000'], ['twenty five hundred', '2500'], ['5 thousand', '5000']]) assert.equal(digits(words), n);
});

test('impossible facts from the AI are dropped', () => {
  assert.deepEqual(checkFacts({ pay_today: 1500, next_date: '2027-02-06', pay_next: 2000 }, now), { today: 1500, next: '2027-02-06', then: 2000 });
  assert.deepEqual(checkFacts({ pay_today: -1, next_date: '2027-02-31', pay_next: 2000 }, now), { today: null, next: null, then: null });
  assert.deepEqual(checkFacts({ pay_today: 1.5, next_date: '2020-01-01', pay_next: -1 }, now), { today: null, next: null, then: null });
  assert.deepEqual(checkFacts({}, now), { today: null, next: null, then: null });
});

test('private numbers are hidden, ordinary ones are not', () => {
  assert.equal(hidePrivate('my aadhaar is 1234 5678 9012'), 'my aadhaar is [number hidden]');
  assert.equal(hidePrivate('card 4111-1111-1111-1111 ok'), 'card [number hidden] ok');
  assert.equal(hidePrivate('PAN ABCDE1234F, OTP is 123456'), 'PAN [number hidden], OTP is [number hidden]');
  assert.equal(hidePrivate('I can pay 1500 on 5 February'), 'I can pay 1500 on 5 February');
});
