// Finds the two facts a plan needs in what the customer said: how much they can pay
// today, and when they can pay next. Used in basic mode, and to double-check the AI.
import { planDate } from './policy.js';
import { addDays, dayKey, fromKey } from './plans.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const ORDINALS = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ');
const small = (w) => (ONES.includes(w) ? ONES.indexOf(w) : TENS.includes(w) ? (TENS.indexOf(w) + 2) * 10 : null);

// "two thousand five hundred" becomes "2500", "2k" becomes "2000", "fifth" becomes "5th".
export function digits(text) {
  const out = [];
  let total = 0;
  let part = null;
  const flush = () => { if (part !== null || total) out.push(String(total + (part ?? 0))); total = 0; part = null; };
  const words = text.toLowerCase().replace(/[’‘]/g, "'").replace(/(\d),(?=\d)/g, '$1').replace(/\b(\d+(?:\.\d+)?) ?k\b/g, (_, n) => String(Math.round(n * 1000)))
    .replace(/\b(twenty|thirty)[- ](first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/g, (_, t, o) => `${small(t) + ORDINALS.indexOf(o) + 1}th`)
    .replace(new RegExp(`\\b(${ORDINALS.join('|')})\\b`, 'g'), (w) => `${ORDINALS.indexOf(w) + 1}th`)
    .replace(/([a-z])-(?=[a-z])/g, '$1 ').split(/(?<=[\s,.;!?])|(?=[\s,.;!?])/).filter((w) => w.trim());
  words.forEach((w, i) => {
    const next = words[i + 1];
    const n = small(w) ?? (w === 'a' && ['hundred', 'thousand'].includes(next) ? 1 : /^\d+$/.test(w) && ['hundred', 'thousand'].includes(next) ? Number(w) : null);
    if (n !== null) { if (part !== null && !(part % 100 === 0 || (part % 10 === 0 && n < 10))) flush(); part = (part ?? 0) + n; } else if (w === 'hundred' && part !== null) part *= 100;
    else if (w === 'thousand' && part !== null) { total += part * 1000; part = null; } else if (w === 'and' && (part !== null || total) && small(next ?? '') !== null && (total || part >= 100)) { /* "one hundred and fifty" */ } else { flush(); out.push(w); }
  });
  flush();
  return out.join(' ').replace(/ ([,.;!?])/g, '$1');
}

// The next time this day of the month comes round, after today.
function nextDay(day, now, month = null, plus = 0) {
  if (day < 1 || day > 31) return null;
  for (let i = 0; i < 13; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, day);
    if (d.getDate() === day && (month === null || d.getMonth() === month) && d > now) return addDays(d, plus);
  }
  return null;
}

// A day the customer named, as a Date, or null.
export function readDay(text, now) {
  const t = text;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // "After the 5th", or "my salary comes on the 5th", means the money is there on the 6th.
  const plus = /\b(after|salary|wages|paid|payday|pay day)\b/.test(t) && !/\bpay (?!day)/.test(t.replace(/.*\b(after|salary|wages)\b/, '')) ? 1 : 0;
  let m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`)) ?? null;
  if (m) return nextDay(Number(m[1]), today, MONTHS.indexOf(m[2].slice(0, 3)), plus);
  m = t.match(new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b`));
  if (m) return nextDay(Number(m[2]), today, MONTHS.indexOf(m[1].slice(0, 3)), plus);
  m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/) ?? t.match(/\b(?:on|by|after|before) (?:the )?(\d{1,2})\b(?! ?(?:days?|weeks?|months?|rupees|\d))/);
  if (m) {
    if (/\bnext month\b/.test(t)) return addDays(new Date(today.getFullYear(), today.getMonth() + 1, Number(m[1])), plus);
    return nextDay(Number(m[1]), today, null, plus);
  }
  m = t.match(/\b(?:in|after|within) (?:about )?(\d{1,2}|a|one|a couple of|a few) (day|week|month)s?\b/) ?? t.match(/\b(\d{1,2}|a|one) (day|week|month)s?(?: later| time| from now)?\b(?! late)/);
  if (m) {
    const n = /^\d/.test(m[1]) ? Number(m[1]) : /couple/.test(m[1]) ? 2 : /few/.test(m[1]) ? 3 : 1;
    return m[2] === 'month' ? new Date(today.getFullYear(), today.getMonth() + n, today.getDate()) : addDays(today, m[2] === 'week' ? n * 7 : n);
  }
  if (/\bday after tomorrow\b/.test(t)) return addDays(today, 2);
  if (/\btomorrow\b/.test(t)) return addDays(today, 1);
  const day = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (day >= 0) return addDays(today, ((day - today.getDay() + 6) % 7) + 1);
  if (/\b(end of (the |this )?month|month end)\b/.test(t)) { const e = new Date(today.getFullYear(), today.getMonth() + 1, 0); return e > today ? e : new Date(today.getFullYear(), today.getMonth() + 2, 0); }
  if (/\bnext week\b/.test(t)) return addDays(today, 7);
  if (/\b(next month|month's salary)\b/.test(t)) return planDate(new Date(today.getFullYear(), today.getMonth() + 1, 1 - 5));
  return null;
}

const NOW = /\b(today|now|right away|straight away|at the moment|immediately)\b/;
const REST = /\b(the rest|rest of it|remaining|the balance|the other half|everything|all of it|full amount|the full)\b/;
const nothing = { today: null, next: null, then: null };

// pending: the question we just asked, so "1500" or "the 5th" alone makes sense.
export function readFacts(raw, { today: now, due, pending = null }) {
  const t = digits(raw);
  if (pending === 'amount' && /^(no|nope|nothing|none|zero|0|nah)\b[^\d]*$/.test(t)) return { ...nothing, today: 0 };
  const talk = /\b(pay|manage|give|afford|arrange|send|do|half|only|salary|wages|money|can|could)\b/.test(t) || ['amount', 'when'].includes(pending);
  if (!talk || /\b(paid|sent) (you |it |this |that |already|\d)|\balready\b/.test(t)) return nothing;
  const facts = { ...nothing };
  if (/\b(nothing|zero|not anything)\b.*\b(today|now)\b|\b(today|now)\b.*\b(nothing|zero)\b|\b(can't|cannot|can not|won't|not able to|unable to) (pay|manage|give|afford|do) (anything|any money|any|even)\b|\bno money (today|now|at all|left)\b|\bdon't have (any |anything|money)/.test(t)) facts.today = 0;
  for (const clause of t.split(/(?<!\d)[,.;](?!\d)|[,.;](?=\s)|\band\b|\bthen\b|\bbut\b|\bwith\b/)) {
    const when = readDay(clause, now);
    const later = when && !NOW.test(clause);
    let amount = null;
    const plain = clause.replace(new RegExp(`\\b${MONTH} \\d{1,2}\\b|\\b\\d{1,2}(st|nd|rd|th)?( of)? ${MONTH}\\b`, 'g'), ' ');
    for (const m of plain.matchAll(/(₹|\brs\.?|\binr)? ?\b(\d{1,8})\b(?!(st|nd|rd|th)| ?(days?|weeks?|months?|am|pm|o'clock|percent|%))/g)) {
      const n = Number(m[2]);
      const isDay = n <= 31 && !m[1] && /\b(on|by|after|before|the)( the)? $/.test(plain.slice(0, m.index) + (m[0].startsWith(' ') ? ' ' : ''));
      if (!isDay && (n >= 10 || m[1]) && !(pending === 'when' && n <= 31 && !m[1])) amount = n;
    }
    if (amount === null && /\bhalf\b/.test(clause)) amount = Math.ceil(due / 2);
    if (amount === null && REST.test(clause) && (when || facts.today !== null)) amount = due;
    if (later) { facts.next = dayKey(when); if (amount !== null) facts.then = amount; }
    else if (amount !== null) { if (pending === 'when' && !NOW.test(clause)) facts.then = amount; else if (REST.test(clause) && facts.today !== null) facts.then = amount; else facts.today = amount; }
    // "I'll pay on Friday" means all of it on Friday, and nothing today.
    else if (when === null && pending === 'when' && /^\D*\d{1,2}\D*$/.test(clause)) { const d = nextDay(Number(clause.match(/\d+/)[0]), now); if (d) facts.next = dayKey(d); }
    if (later && amount === null && /\b(i'll|i will|i can|let me|will|can) (pay|clear|send|do)\b/.test(clause) && !/\b(some|part|little|something)\b/.test(clause)) facts.then = due;
  }
  if (facts.next && facts.then !== null && facts.today === null && pending !== 'when') facts.today = 0;
  return facts;
}

// The AI's version of the same facts. Anything impossible is dropped.
export function checkFacts({ pay_today: pay, next_date: next, pay_next: then }, now) {
  const amount = (n) => (Number.isInteger(n) && n >= 0 && n <= 10_000_000 ? n : null);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(next ?? '') ? fromKey(next) : null;
  const good = day && dayKey(day) === next && next > dayKey(now) && day < addDays(now, 400);
  return { today: amount(pay), next: good ? next : null, then: good ? amount(then) || null : null };
}
export const found = (f) => f.today !== null || f.next !== null || f.then !== null;

// Private numbers are hidden before anything is saved or sent to the AI.
export const hidePrivate = (text) => text
  .replace(/(?<!\d)(?:\d[ -]?){11,18}\d(?!\d)/g, '[number hidden]') // Aadhaar and card numbers
  .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[number hidden]') // PAN
  .replace(/\b(otp|pin|cvv|password)\b(\D{0,12})\d{3,8}\b/gi, '$1$2[number hidden]');
