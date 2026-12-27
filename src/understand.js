// Plain word matching. It runs on EVERY call as a safety net for the most
// serious signals, and it is the whole "brain" in basic mode (no AI key).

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

// Someone else picked up. Loan details must stay private.
export function someoneElse(raw) {
  const t = clean(raw);
  return has(t, /\bwrong (number|person)\b/, /\bnot (him|her)\b/,
    /\b(his|her) (wife|husband|brother|sister|mother|father|son|daughter|friend|colleague|roommate|phone)\b/,
    /\b(he|she)('s| is) (not|out|away|busy|sleeping|asleep)\b/, /\bi('m| am) not (?!pay|sure|able|going|well|working|happy|in\b|at\b)/);
}

export function basicIntent(raw, stage, name = '') {
  const t = clean(raw);
  const me = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, '.');
  const urgent = urgentSignal(raw);
  const no = has(t, /^(no|nope|nah|nahi)\b/);
  const yes = has(t, /^(yes|yeah|yep|yup|ok|okay|sure|haan|han|ji|fine|alright)\b/, /\bthat (works|helps|would (work|help))\b/, /\bi (agree|accept)\b/);

  if (urgent && !(stage === 'verify' && urgent === 'hardship')) return urgent;
  if (has(t, /\b(real|actual) (person|human)\b/, /\b(talk|speak) (to|with) (a |an )?(person|human|someone|manager|agent)\b/)) return 'wants_human';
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
  if (has(t, /\?$/, /^(who|what|why|how|when|are you|is this)\b/)
    && !has(t, /\b(more time|pay (it )?later|next month)\b/)) return 'question';
  if (stage === 'offered') {
    if (no || has(t, /\b(can't|cannot|too much|not possible|doesn't work|won't work)\b/)) return 'rejects_plan';
    if (yes) return 'accepts_plan';
  }
  if (has(t, /\b(won't|don't|not|never|unable|can't|cannot)\b.*\bpay\b/)) return 'needs_time';
  if (has(t, /\b(tomorrow|(mon|tues|wednes|thurs|fri|satur|sun)day|in \w+ days|on the \d+)\b/)) return 'needs_time';
  if (has(t, /\b(more time|need time|later|next (week|month)|salary|not today|can't pay|cannot pay|no money|short of money)\b/) || no) return 'needs_time';
  if (yes || has(t, /\b(i can|i will|i'll|let me) pay\b/, /\bpay (it )?(today|now)\b/)) return 'can_pay_today';
  return 'unclear';
}
