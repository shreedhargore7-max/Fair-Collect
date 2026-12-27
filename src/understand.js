// Plain word matching. It runs on EVERY call as a safety net for the most
// serious signals, and it is the whole "brain" in basic mode (no AI key).

import { found } from './facts.js';

const has = (text, ...patterns) => patterns.some((p) => p.test(text));
const clean = (t) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

// Signals the AI is never allowed to overlook.
export function urgentSignal(raw) {
  const t = clean(raw);
  if (has(t, /\bsuicid/, /\bkill(ing)? myself\b/, /\bend (my life|it all)\b/, /\b(don't|do not) want to live\b/,
    /\bwant to die\b/, /\bhurt(ing)? myself\b/, /\bno reason to live\b/, /\bmar jaun?ga\b/, /\bmar jaun?gi\b/, /मर जा|आत्महत्या|जीना नहीं/)) return 'crisis';
  if (has(t, /\bstop (calling|contacting|harassing)\b/, /\b(don't|do not|never) (call|contact) me\b/, /(फोन|कॉल) मत/)) return 'stop';
  if (has(t, /\blost (my|the) job\b/, /\bno job\b/, /\bjobless\b/, /\bunemployed\b/, /\blaid off\b/, /\bgot fired\b/,
    /\bhospital/, /\bsurgery\b/, /\bcancer\b/, /(?<!by )\baccident\b/, /\b(passed away|died|funeral)\b/,
    /\b(very|seriously) (ill|sick)\b/, /\bno (money|income) (for|to buy) (food|rent|medicine)/, /\bcan't (afford|buy) (food|rent|medicine)/,
    /\bnaukri (chali|chhut|choot)/, /\bb(i+|ee)ma+r\b/, /नौकरी (चली|छूट)|बीमार|अस्पताल|हॉस्पिटल/)) return 'hardship';
  return null;
}

// "Nothing else, thanks" after an agreement. It must not be taken for "stop calling me".
export const nothingElse = (raw) => has(clean(raw), /\b(nothing|anything|something) (else|more)\b/, /\b(don't|do not) (need|want) anything\b/, /\bthat('s| is) all\b/,
  /\baur kuch nahi/, /(और कुछ|कुछ और) नहीं/);

// "Not now": they are busy, or at a wedding or another family event. We say goodbye and call another day.
export const notNow = (raw) => has(clean(raw),
  /\b(call|ring|phone) (me |us )?(back|later|again|tomorrow|tonight|after|at \d|in (a|an|the|\d+)|on |this (evening|afternoon)|next|some other|another)\b/,
  /\bi('m| am) (very |really |a bit |quite )?(busy|driving|travell?ing|at work|eating)\b/, /\b(not a good|a bad) time\b/, /\b(can't|cannot) talk\b/,
  /\bi('m| am) (at|in) (a |the |an )?(my )?([\p{L}']+ ){0,2}(wedding|marriage|function|party|puja|pooja|temple|mosque|church|meeting|class)\b/u,
  /\b(wedding|marriage) (is )?(today|going on|now)\b/, /\bbaad me(in)? (call|phone|baat)/, /बाद में (फोन|कॉल|बात)|शादी में (हूँ|हूं)|अभी (बिज़ी|व्यस्त)|नंतर (फोन|कॉल|बोल)|लग्नात (आहे|आहोत)/);

// A short caring sentence that fits what they said. The names are in moves.js (CARE).
export function careFor(raw) {
  const t = clean(raw);
  if (has(t, /\b(salary|wages|pension|client|customer)\b.*\b(late|delay\w*|not (come|paid|arrived)|hasn't|haven't)\b/, /\b(late|delayed) (salary|wages|payment from)\b/, /\bhasn't paid me\b/)) return 'late_money';
  if (has(t, /\b(repair|school fees|fees|bill|bills|rent|expenses?|cost|costs|broke down|unexpected|emergency)\b/)) return 'big_cost';
  if (has(t, /\b(wedding|marriage|family|baby|child|children|kids|daughter|son|parents)\b/)) return 'family';
  if (has(t, /\b(forgot|forget|didn't remember|slipped my mind|missed the date|didn't know)\b/)) return 'forgot';
  return null;
}

// Someone else picked up. Loan details must stay private.
export function someoneElse(raw) {
  const t = clean(raw);
  return has(t, /\bwrong (number|person)\b/, /\bnot (him|her)\b/,
    /\b(his|her) (wife|husband|brother|sister|mother|father|son|daughter|friend|colleague|roommate|phone)\b/,
    /\b(he|she)('s| is) (not|out|away|busy|sleeping|asleep)\b/, /\bi('m| am) not (?!pay|sure|able|going|well|working|happy|in\b|at\b)/);
}

// facts: the amounts and dates found in what they said. pending: the question we just asked.
export function basicIntent(raw, stage, name = '', { facts = null, pending = null, due = 0 } = {}) {
  const t = clean(raw);
  const me = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, '.');
  const urgent = urgentSignal(raw);
  const no = has(t, /^(no|nope|nah|nahi)\b/);
  const yes = has(t, /^(yes|yeah|yep|yup|ok|okay|sure|haan|han|ji|fine|alright)\b/, /\bthat (works|helps|would (work|help))\b/, /\bi (agree|accept)\b/);

  if (urgent && !(stage === 'verify' && urgent === 'hardship')) return urgent;
  if (has(t, /\b(real|actual) (person|human)\b/, /\b(talk|speak) (to|with) (a |an )?(person|human|someone|manager|agent)\b/)) return 'wants_human';
  if (notNow(raw) && stage !== 'agreed') return 'call_later';
  if (stage === 'verify') {
    if (no || someoneElse(raw)) return 'wrong_person';
    if (has(t, /\?$/, /^(who|what|why|how|where)\b/)) return 'question';
    const named = name && has(t, new RegExp(`\\b(i am|i'm|this is|it's) (${me}|${me.split(' ')[0]})\\b`));
    if (yes || named || has(t, /^speaking\b/, /\b(that's|it's|that is) me\b/, new RegExp(`^(${me}|${me.split(' ')[0]}) speaking\\b`))) return 'identity_confirmed';
    return 'question';
  }
  if (has(t, /\balready paid\b/, /\bpaid (it|this|that|already|last|yesterday)\b/, /\bi('ve| have) paid\b/, /\bpaise de diye\b/)) return 'already_paid';
  // After an agreement, "no" or "thanks" means there is nothing else.
  if (stage === 'agreed' && (no || yes || has(t, /\b(thanks|thank you|nothing|bye)\b/)) && !has(t, /\bcan't|cannot\b/)) return 'unclear';
  if (facts && found(facts)) return facts.today !== null && facts.today >= due ? 'can_pay_today' : 'can_pay_part';
  if (has(t, /\?$/, /^(who|what|why|how|when|are you|is this)\b/)
    && !has(t, /\b(more time|pay (it )?later|next month)\b/)) return 'question';
  if (stage === 'offered') {
    if (no || has(t, /\b(can't|cannot|too much|not possible|doesn't work|won't work)\b/)) return 'rejects_plan';
    if (yes) return 'accepts_plan';
  }
  // "Yes" is no answer to "how much?" or "when?".
  if (['amount', 'when'].includes(pending)) return has(t, /\b(don't know|do not know|not sure|no idea|can't say|depends|later|time)\b/) || no ? 'needs_time' : 'unclear';
  if (has(t, /\b(won't|don't|not|never|unable|can't|cannot)\b.*\bpay\b/)) return 'needs_time';
  if (has(t, /\b(tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|in \w+ days|on the \d+)\b/)) return 'needs_time';
  if (has(t, /\b(more time|need time|later|next (week|month)|salary|not today|can't pay|cannot pay|no money|short of money)\b/) || no) return 'needs_time';
  if (has(t, /\b(difficult|difficulty|hard|problem|trouble|late|delay\w*|expenses?|fees|repair|forgot)\b/)) return 'needs_time';
  if (yes || has(t, /\b(i can|i will|i'll|let me) pay\b/, /\bpay (it )?(today|now)\b/)) return 'can_pay_today';
  return 'unclear';
}
