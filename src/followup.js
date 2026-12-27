// What happens after someone agrees: did the money come, and if not, one follow-up call.
import { dayKey, fromKey } from './plans.js';
import { spokenDate } from './policy.js';

const sum = (list) => list.reduce((n, p) => n + p.amount, 0);
export const unpaid = (promise) => promise.payments.filter((p) => !p.paidAt);
export const paidSoFar = (promise) => sum(promise.payments.filter((p) => p.paidAt));

// Where a customer's latest promise stands, from their calls in order, or null if they never promised.
// waiting: not due yet. missed: ring once. person: the one follow-up is used up. paid: all done.
export function promiseState(calls, today) {
  const at = calls.findLastIndex((c) => c.promise);
  if (at < 0) return null;
  const call = calls[at];
  const missed = unpaid(call.promise).filter((p) => p.date < today);
  const later = calls.slice(at + 1);
  const state = !unpaid(call.promise).length ? 'paid' : !missed.length ? 'waiting'
    : call.reminder || later.some((c) => c.reminder?.callId === call.id || ['person', 'urgent'].includes(c.kind) || c.result === 'Asked us to stop') ? 'person' : 'missed';
  return { call, state, missed, next: unpaid(call.promise)[0] ?? null };
}

// What the follow-up call needs to know.
export function reminderFrom({ call, state, missed }) {
  if (state !== 'missed') return null;
  const rest = unpaid(call.promise).filter((p) => !missed.includes(p)).map(({ date, amount }) => ({ date, amount }));
  return { callId: call.id, amount: sum(missed), date: missed[0].date, rest, total: sum(missed) + sum(rest) };
}

// The payment page. It is pretend: it never asks for a card, a UPI ID or any other detail.
export function payView(call, { lender, complaints, today = dayKey(new Date()) }) {
  return {
    lender, complaints, name: call.customer.name,
    payments: call.promise.payments.map((p) => ({ amount: p.amount, on: spokenDate(fromKey(p.date)), today: p.date === today, late: !p.paidAt && p.date < today, paid: Boolean(p.paidAt) })),
  };
}
