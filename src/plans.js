// The plan maker. The customer says what they can manage; this code turns it into
// a payment plan inside the lender's limits. The AI never makes up a plan.
import { planDate, rupees, spokenDate } from './policy.js';

// maxPayments: most payments in one plan. maxDays: the last payment is within this many days.
// minFirst: smallest first payment. startLater: the first payment may wait for, say, salary day.
export const DEFAULT_LIMITS = { maxPayments: 3, maxDays: 45, minFirst: 500, startLater: true };
const RANGE = { maxPayments: [1, 4, 'Payments in one plan'], maxDays: [7, 90, 'Days to finish paying'], minFirst: [1, 100_000, 'Smallest first payment'] };

export function readLimits(raw = {}) {
  const limits = { startLater: raw.startLater === true };
  for (const [key, [low, high, label]] of Object.entries(RANGE)) {
    if (!Number.isInteger(raw[key]) || raw[key] < low || raw[key] > high) throw Object.assign(new Error(`${label} must be a whole number from ${low} to ${high}`), { status: 400 });
    limits[key] = raw[key];
  }
  return limits;
}

export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// 31 January plus one month is the last day of February.
export function addMonths(d, n) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}
export const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromKey = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };

// Splits money into k payments. Round tens where possible; the last one takes what is left.
function share(total, k, lowest) {
  const even = Math.floor(total / k);
  const each = Math.floor(even / 10) * 10 >= lowest ? Math.floor(even / 10) * 10 : even;
  return [...Array(k - 1).fill(each), total - each * (k - 1)];
}

const and = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

function finish(payments, now) {
  const today = dayKey(now);
  const list = payments.map(({ date, amount }) => ({ date: dayKey(date), amount }));
  const words = list.map((p) => (p.date === today ? null : spokenDate(fromKey(p.date))));
  const later = list.length === 1 && words[0];
  return {
    payments: list, spoken: words, amounts: list.map((p) => p.amount), dates: words.filter(Boolean),
    text: later ? `the full ${rupees(list[0].amount)} on ${words[0]}` : and(list.map((p, i) => `${rupees(p.amount)} ${words[i] ? `on ${words[i]}` : 'today'}`)),
  };
}

// today: what they can pay now. next: when they can pay again. then: how much on that day, if they said.
// Returns null when no plan fits, so a person takes over instead of the agent pushing.
export function makePlan({ owed, now, today, next, then = null }, limits = DEFAULT_LIMITS) {
  const lowest = Math.min(limits.minFirst, owed);
  let first = Math.min(today, owed);
  if (first < lowest) first = 0; // too small to count as a first payment, so start later
  if (first === owed) return finish([{ date: now, amount: owed }], now);
  if (!first && !limits.startLater) return null;
  const end = addDays(now, limits.maxDays);
  const slots = limits.maxPayments - (first ? 1 : 0);
  const days = Array.from({ length: slots }, (_, i) => addMonths(next, i)).filter((d) => d <= end);
  if (!days.length) return null;
  const rest = owed - first;
  let amounts;
  if (then !== null && then >= rest) amounts = [rest];
  else if (then !== null) {
    // Never ask for more on a day than they said they can pay on it.
    if (then < lowest || days.length < 2) return null;
    const left = rest - then;
    amounts = [then, ...share(left, Math.min(days.length - 1, Math.ceil(left / then)), 1)];
  } else {
    // As many payments as needed to keep each one about the size they can manage.
    const k = Math.min(days.length, Math.ceil(rest / (first || lowest)), Math.max(1, Math.floor(rest / lowest)));
    amounts = share(rest, k, lowest);
  }
  return finish([...(first ? [{ date: now, amount: first }] : []), ...amounts.map((amount, i) => ({ date: days[i], amount }))], now);
}

// The next plan to offer in this call, or null. At most two are ever offered.
export function planFor({ customer, today: now, canPay, plans, limits }) {
  const owed = customer.amount;
  const lowest = Math.min(limits.minFirst, owed);
  const end = addDays(now, limits.maxDays);
  const usual = planDate(now);
  const next = canPay.next ? fromKey(canPay.next) : usual > end ? end : usual;
  const wanted = { owed, now, next, today: canPay.today ?? Math.max(lowest, Math.ceil(owed / 2)), then: canPay.then };
  const best = makePlan(wanted, limits);
  if (!best) return null;
  // The second plan is gentler: it never asks for more today than the first one did.
  const others = plans.length ? [{ ...wanted, today: 0 }, ...(canPay.then === null ? [{ ...wanted, today: 0, then: owed }] : [])].map((w) => makePlan(w, limits)) : [];
  return [best, ...others].find((p) => p && !plans.some((old) => old.text === p.text)) ?? null;
}
