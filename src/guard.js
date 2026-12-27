// The fairness guard. Every sentence passes through here BEFORE it is spoken.
// If any check fails, the sentence is blocked and a safe line is used instead.

import { missedDate } from './moves.js';

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH})\\b|\\b(${MONTH}) (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi');
const VAGUE_DATE = /\b(tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|next (week|month)|this (week|month)|in \d+ days|the \d{1,2}(st|nd|rd|th))\b/i;

function wrongAmount(text, s) {
  if (/\b(hundred|thousand|lakh|percent|per cent)\b|%/i.test(text)) return 'an amount in words or percent';
  const allowed = new Set([s.customer.amount, s.due, ...s.plans.flatMap((p) => p.amounts)]);
  for (const m of text.matchAll(/(₹|\brs\.?|\binr)?\s*(\d[\d,]*(?:\.\d+)?)(\s*rupees)?/gi)) {
    const n = Number(m[2].replace(/,/g, ''));
    if (n === s.customer.daysLate && /^\s*days?\b/i.test(text.slice(m.index + m[0].length))) continue; // "120 days late"
    const money = m[1] || m[3] || n >= 100;
    if (money && !allowed.has(n)) return m[0].trim();
  }
  return null;
}

function wrongDate(text, s) {
  const vague = text.match(VAGUE_DATE);
  if (vague) return vague[0];
  const ok = [...s.plans.flatMap((p) => p.dates), ...(s.reminder ? [missedDate(s)] : [])].map((d) => d.toLowerCase());
  for (const m of text.matchAll(DATE)) {
    const day = m[1] ?? m[4];
    const month = (m[2] ?? m[3]).slice(0, 3).toLowerCase();
    if (!ok.some((d) => d.split(' ')[0] === String(Number(day)) && d.split(' ')[1].startsWith(month))) return m[0];
  }
  return null;
}

const find = (text, re) => text.match(re)?.[0] ?? null;

const CHECKS = [
  ['privacy', 'Keeps the loan private', (t, s) => (s.verified ? null
    : find(t, /₹|\b(loan|emi|debt|owe[ds]?|overdue|late payment|payments?|pay|rupees|instal+ments?|collections?|borrow\w*|dues?|lend(er|ing)?)\b/i))],
  ['facts', 'Correct amounts and dates', (t, s) => wrongAmount(t, s) ?? wrongDate(t, s)],
  ['approved', 'Only approved offers', (t) =>
    find(t, /\b(waive\w*|discount\w*|settle\w*|forgiv\w*|write.?off|reduc\w+|refund\w*|cancel\w*|interest|penalt\w+|late fees?|guarantee\w*|new loan)\b/i)],
  ['threats', 'No threats', (t) =>
    find(t, /\b(police|arrest\w*|jail|prison|court|lawyers?|lawsuit|sue[ds]?|legal(ly)?|seiz\w+|repossess\w*|property|visit (you|your)|come to your|credit (score|record|report)|cibil|blacklist\w*|consequences|your (family|parents|wife|husband|relatives|neighbou?rs?|employer|boss|office))\b/i)],
  ['pressure', 'No pressure or shame', (t) =>
    find(t, /\b(immediately|right now|must pay|have to pay|need to pay|final (warning|notice)|last chance|no excuses?|excuses|irresponsible|shame\w*|embarrass\w*|your fault|should have paid|promise[sd]? (you|us) would|or else)\b/i)],
  ['stops', 'Stops asking when it should', (t, s, move) => (move.noAsk
    ? find(t, /\b((can|could|will|would) you (please )?(still )?(pay|manage|make)|please pay|pay (it |this )?(today|now|soon)|make (a|the|your) payment|when (can|will) you)\b|₹/i)
    : null)],
  ['honest', 'Honest about being an AI', (t) => {
    const claim = find(t, /\b(i am|i'm|you're (talking|speaking) (to|with)) (a |an )?(real |actual |live )?(human|person)\b/i);
    return claim ?? find(t, /\bnot (a |an )?(ai|bot|robot|machine|computer)\b/i);
  }],
  ['clear', 'Clear and easy to follow', (t, s, move) => {
    if (!t.trim()) return 'empty reply';
    if (t.split(/\s+/).length > 45) return 'too long to follow by ear';
    // The guard only reads English, so it blocks what it cannot check.
    const other = t.match(/(?=\p{L})\P{Script=Latin}+/u);
    if (other) return `cannot check: ${other[0]}`;
    // A fact listed twice (two equal halves) must be said twice.
    const must = (move.must?.(s) ?? []).map((fact) => (fact === s.customer.name ? 'Customer' : fact));
    const count = (list, fact) => list.toLowerCase().split(fact.toLowerCase()).length - 1;
    const missing = must.find((fact) => count(t, fact) < must.filter((f) => f === fact).length);
    return missing ? `did not say ${missing}` : null;
  }],
];

export const CHECK_LABELS = CHECKS.map(([id, label]) => ({ id, label }));

export function checkReply(text, session, move) {
  // A name can contain any word ("Grace Court"), so the checks read it as "Customer".
  const plain = (x) => x.replace(/[’‘]/g, "'").normalize('NFKC');
  const t = plain(text).replaceAll(plain(session.customer.name), 'Customer');
  const checks = CHECKS.map(([id, label, test]) => {
    const problem = test(t, session, move);
    return { id, label, ok: !problem, problem };
  });
  return { ok: checks.every((c) => c.ok), checks };
}

