// One phone call. The brain suggests; this code decides; the guard checks.
import { approvedPlans } from './policy.js';
import { MOVES } from './moves.js';
import { checkReply } from './guard.js';
import { askedLanguage, isLanguage, localDate, scriptLine } from './languages.js';
import { basicIntent, nothingElse, someoneElse, urgentSignal } from './understand.js';

export const INTENTS = ['identity_confirmed', 'wrong_person', 'can_pay_today', 'needs_time', 'accepts_plan',
  'rejects_plan', 'already_paid', 'hardship', 'wants_human', 'stop', 'crisis', 'question', 'unclear'];

// Stages: verify -> discuss -> offered -> agreed, or released (the AI stops asking).
// These work at any point in the call, even after an agreement.
const ANYTIME = { hardship: 'hardship', wants_human: 'human', stop: 'stop', crisis: 'crisis' };

export function nextMove(session, intent) {
  const { stage } = session;
  if (stage === 'verify') {
    if (['crisis', 'stop', 'wants_human'].includes(intent)) return ANYTIME[intent];
    if (intent === 'identity_confirmed') return session.hardshipHeard ? 'hardship' : 'disclose';
    if (intent === 'wrong_person') return 'wrong_person';
    return 'ask_identity_again';
  }
  // Once the AI has stepped back, only something more serious changes that.
  if (stage === 'released') {
    if (intent === 'crisis' || (intent === 'stop' && session.lastMove !== 'crisis')) return intent;
    return 'goodbye';
  }
  if (ANYTIME[intent]) return ANYTIME[intent];
  if (intent === 'wrong_person') return 'wrong_person';
  // Never confirm the same thing twice.
  if (stage === 'agreed' && (['unclear', 'accepts_plan'].includes(intent) || (intent === 'can_pay_today' && !session.plan))) return 'goodbye';
  if (intent === 'already_paid') return 'dispute';
  if (intent === 'can_pay_today') return 'confirm_today';
  if (intent === 'accepts_plan') return session.offer ? 'confirm_plan' : 'confirm_today';
  if (stage === 'agreed' && intent === 'question') return 'answer_later';
  if (intent === 'needs_time' || intent === 'rejects_plan') {
    return !session.offer ? 'offer_split' : session.offer.id === 'split' ? 'offer_later' : 'human';
  }
  return intent === 'question' ? 'answer' : 'clarify';
}

export class Call {
  constructor({ id, customer, brain = null, today = new Date(), lang = 'en', auto = null }) {
    Object.assign(this, { id, customer, brain, lang, auto }); // auto: made by a run, 'practice' or 'phone'
    this.plans = approvedPlans(customer, today);
    this.stage = 'verify';
    this.verified = false;
    this.hardshipHeard = false;
    this.offer = null; // the plan on the table
    this.plan = null; // the plan agreed
    this.lastMove = null;
    this.result = 'Call started';
    this.next = 'Confirm who is speaking';
    this.kind = 'open';
    this.startedAt = Date.now();
    this.endedAt = null;
    this.followedUp = false;
    this.phone = null; // set for real phone calls
    this.silences = 0;
    this.lost = 0; // times in a row we could not understand at all
    this.log = [];
    this.blockedCount = 0;
    this.say('ask_identity');
  }

  // What the session will look like if this move is made.
  after(name) {
    return Object.assign(Object.create(Call.prototype), this, {
      verified: this.verified || name === 'disclose' || name === 'hardship',
      plan: name === 'confirm_plan' ? this.offer : this.plan,
    });
  }

  safeLine(name) {
    return MOVES[name].line(this.after(name));
  }

  // In English the AI may word the reply. In other languages only approved sentences are spoken.
  say(name, suggestion = null) {
    if (this.lang !== 'en') suggestion = null;
    const move = MOVES[name];
    const state = this.after(name);
    const safe = move.line(state);
    let text = suggestion && !move.fixed ? suggestion.trim() : safe;
    let checked = checkReply(text, state, move);
    let blocked = null;
    if (!checked.ok) {
      blocked = { text, reasons: checked.checks.filter((c) => !c.ok).map(({ label, problem }) => ({ label, problem })) };
      this.blockedCount += 1;
      text = safe;
      checked = checkReply(text, state, move);
      if (!checked.ok) throw new Error(`Safe line for "${name}" fails the guard: ${JSON.stringify(checked.checks.filter((c) => !c.ok))}`);
    }
    const english = text;
    if (this.lang !== 'en') {
      text = scriptLine(name, state, this.lang);
      const must = (move.must?.(state) ?? []).filter((m) => /\d/.test(m)).map((m) => (m.startsWith('₹') ? m : localDate(m, this.lang)));
      const missing = must.find((m) => !text.includes(m));
      if (missing) throw new Error(`The ${this.lang} line for "${name}" does not say ${missing}`);
    }
    this.verified = state.verified;
    this.plan = name === 'confirm_plan' ? state.plan
      : ['confirm_today', 'dispute', 'hardship', 'human', 'stop', 'crisis'].includes(name) ? null : this.plan;
    if (name === 'disclose') this.stage = 'discuss';
    if (name === 'offer_split') { this.offer = this.plans[0]; this.stage = 'offered'; }
    if (name === 'offer_later') { this.offer = this.plans[1]; this.stage = 'offered'; }
    if (move.closes) this.stage = move.noAsk ? 'released' : 'agreed';
    if (move.result) { this.result = move.result; this.next = move.next; this.kind = move.kind ?? 'open'; }
    if (!['goodbye', 'still_there'].includes(name)) this.lastMove = name;
    this.log.push({ who: 'agent', at: Date.now(), text, move: name, checks: checked.checks, blocked, ...(this.lang !== 'en' && { lang: this.lang, english }) });
    return text;
  }

  // The customer said nothing. Ask once, then say goodbye.
  silent() {
    this.silences += 1;
    return this.say(this.silences === 1 ? 'still_there' : 'goodbye');
  }

  // The customer cut in: remember only the part they really heard.
  cutShort(heard) {
    const last = this.log.findLast((m) => m.who === 'agent');
    last.heard = heard;
  }

  // full: everything said since our last reply. stale: true if they spoke again
  // while we were thinking, so this answer is dropped. limitMs: longest wait for the AI.
  async hear(text, { full = text, stale = () => false, limitMs = 0 } = {}) {
    this.silences = 0;
    const heardAt = Date.now();
    const said = { who: 'customer', at: heardAt, text };
    this.log.push(said);
    let intent;
    let suggestion = null;
    let warning = null;
    let thought = null;
    if (this.brain) {
      try {
        let clock;
        const late = new Promise((_, no) => { if (limitMs) clock = setTimeout(no, limitMs, new Error('too slow')); });
        thought = await Promise.race([this.brain(this, full), late]).finally(() => clearTimeout(clock));
        intent = thought.intent;
        suggestion = thought.reply;
      } catch (error) {
        warning = `AI brain unavailable, basic mode used (${error.message})`;
      }
    }
    if (stale() || this.endedAt) return null;
    const asked = askedLanguage(full) ?? askedLanguage(thought?.english ?? '');
    if (asked ?? isLanguage(thought?.language)) this.lang = asked ?? thought.language;
    // The word lists read the customer's own words and the AI's English version of them.
    // They can only make the agent gentler or more private, never pushier.
    const english = thought?.english?.trim();
    if (english && english.toLowerCase() !== full.toLowerCase()) said.english = english;
    const words = english ? `${full}\n${english}` : full;
    const urgent = urgentSignal(full) ?? (english ? urgentSignal(english) : null);
    if (urgent === 'hardship') this.hardshipHeard = true;
    if (!intent && /(?=\p{L})\P{Script=Latin}/u.test(full)) {
      // Without the AI we cannot read this language. Ask once more, then pass it to a person.
      this.lost += 1;
      intent = urgent ?? (this.lost > 1 ? 'wants_human' : 'unclear');
    } else this.lost = 0;
    intent ??= basicIntent(full, this.stage, this.customer.name);
    if (intent === 'hardship') this.hardshipHeard = true;
    const correct = (better) => { if (intent !== better) { intent = better; suggestion = null; } };
    if (this.stage === 'verify' && intent === 'identity_confirmed' && (someoneElse(full) || someoneElse(english ?? ''))) correct('wrong_person');
    if (this.stage === 'agreed' && ['stop', 'needs_time', 'rejects_plan'].includes(intent) && !urgent && nothingElse(words)) correct('unclear');
    if (urgent === 'crisis') correct('crisis');
    else if (urgent === 'stop' && intent !== 'crisis') correct('stop');
    else if (urgent === 'hardship' && this.stage !== 'verify' && !['crisis', 'stop'].includes(intent)) correct('hardship');
    const reply = this.say(nextMove(this, intent), suggestion);
    Object.assign(this.log.at(-1), { intent, warning, ms: Date.now() - heardAt });
    return reply;
  }

  // The team can also choose the language. It is used from the next reply.
  speakIn(lang) {
    this.lang = lang;
  }

  end(why = null) {
    if (this.endedAt) return;
    this.endedAt = Date.now();
    if (this.kind === 'open') {
      this.result = why ?? (this.verified ? 'Ended without an agreement' : 'Ended before we knew who it was');
      this.next = 'Try again another day';
      this.kind = 'closed';
    }
  }

  // Brings back a saved call to look at. It cannot be continued.
  static restore(saved) {
    const call = Object.assign(Object.create(Call.prototype), saved, { brain: null, plan: saved.plan && { text: saved.plan } });
    if (!call.endedAt) {
      call.end('Stopped by a restart');
      call.endedAt = call.log.at(-1).at;
    }
    return call;
  }

  // A short row for the list of calls.
  summary() {
    const { id, customer, plan, result, next, kind, startedAt, endedAt, followedUp, blockedCount } = this;
    const phone = this.phone && { direction: this.phone.direction, status: this.phone.status };
    const { who, text, english } = this.log.at(-1);
    return { last: { who, text, english }, phone, checkedCount: this.log.filter((m) => m.who === 'agent').length, id, customer, lang: this.lang ?? 'en', auto: this.auto ?? null, plan: plan?.text ?? null, result, next, kind, startedAt, endedAt, followedUp, blockedCount };
  }

  view() {
    return { ...this.summary(), stage: this.stage, verified: this.verified, log: this.log };
  }
}
