// One phone call. The brain suggests; this code decides; the guard checks.
import { randomInt, randomUUID } from 'node:crypto';
import { CARE, MOVES } from './moves.js';
import { checkReply } from './guard.js';
import { checkFacts, found, hidePrivate, readFacts } from './facts.js';
import { askedLanguage, isLanguage, localDate, scriptLine } from './languages.js';
import { addDays, dayKey, DEFAULT_LIMITS, planFor } from './plans.js';
import { basicIntent, careFor, nothingElse, notNow, someoneElse, urgentSignal } from './understand.js';

export const INTENTS = ['identity_confirmed', 'wrong_person', 'can_pay_today', 'can_pay_part', 'needs_time', 'accepts_plan',
  'rejects_plan', 'already_paid', 'hardship', 'wants_human', 'call_later', 'stop', 'crisis', 'question', 'unclear'];
// These lead to a plan. The AI writes only a caring sentence for them; code adds the question or the plan.
export const PLAN_TALK = ['can_pay_part', 'needs_time', 'rejects_plan'];
// The longest wait for the AI while someone is listening. After that, a simple approved reply is used.
export const LIVE_WAIT_MS = 3000;
const MOST_OFFERS = 2;
const MOST_UNCLEAR = 2;

// Stages: verify -> discuss -> offered -> agreed, or released (the AI stops asking).
// These work at any point in the call, even after an agreement.
const ANYTIME = { hardship: 'hardship', wants_human: 'human', stop: 'stop', crisis: 'crisis', not_understood: 'pass_on' };

function planMove(s) {
  const { today, next } = s.canPay;
  if (today !== null && today >= s.due) return 'confirm_today';
  if (!s.plans.length) {
    if (today === null && !s.asked.includes('amount')) return 'ask_amount';
    if (next === null && !s.asked.includes('when')) return 'ask_when';
  }
  return s.plans.length < MOST_OFFERS && planFor(s) ? 'offer_plan' : 'no_plan';
}

export function nextMove(session, intent) {
  const { stage } = session;
  const confused = session.unclear >= MOST_UNCLEAR;
  if (stage === 'verify') {
    if (['crisis', 'stop', 'wants_human', 'not_understood'].includes(intent)) return ANYTIME[intent];
    if (intent === 'call_later') return 'call_back';
    if (intent === 'identity_confirmed') return session.hardshipHeard ? 'hardship' : session.reminder ? 'remind' : 'disclose';
    if (intent === 'wrong_person') return 'wrong_person';
    return confused ? 'goodbye' : 'ask_identity_again';
  }
  // Once the AI has stepped back, only something more serious changes that.
  if (stage === 'released') {
    if (intent === 'crisis' || (intent === 'stop' && session.lastMove !== 'crisis')) return intent;
    return 'goodbye';
  }
  if (ANYTIME[intent]) return ANYTIME[intent];
  if (intent === 'wrong_person') return 'wrong_person';
  // Never confirm the same thing twice.
  if (stage === 'agreed' && (['unclear', 'accepts_plan', 'call_later'].includes(intent) || (intent === 'can_pay_today' && !session.plan))) return 'goodbye';
  if (intent === 'call_later') return 'call_back';
  if (intent === 'already_paid') return 'dispute';
  if (intent === 'can_pay_today') return 'confirm_today';
  if (intent === 'accepts_plan' && session.offer) return 'confirm_plan';
  if (intent === 'accepts_plan' && session.pending === 'today') return 'confirm_today';
  if (stage === 'agreed' && intent === 'question') return 'answer_later';
  if (PLAN_TALK.includes(intent)) return planMove(session);
  if (intent === 'question') return 'answer';
  return confused ? 'pass_on' : 'clarify';
}

// Keeps only short caring sentences from the AI: no questions, no numbers. The rest is code's job.
function caringPart(text) {
  const good = (text.match(/[^.!?]+[.!?]+/g) ?? []).map((s) => s.trim()).filter((s) => !/[?₹\d]/.test(s)).slice(0, 2).join(' ');
  return good.split(/\s+/).length <= 16 ? good : '';
}

export class Call {
  // auto: made by a run, 'practice' or 'phone'. source: 'team', or 'line' and 'web' for visitors trying the agent.
  // reminder: this is the follow-up call for a missed payment, { callId, amount, date, rest }.
  constructor({ id, customer, brain = null, today = new Date(), lang = 'en', auto = null, limits = DEFAULT_LIMITS, reminder = null, source = 'team' }) {
    Object.assign(this, { id, customer, brain, lang, auto, today, limits, reminder, source });
    this.day = dayKey(today);
    this.due = reminder?.amount ?? customer.amount; // what "pay today" means in this call
    this.code = source === 'team' ? null : String(randomInt(100_000, 1_000_000)); // lets a visitor see their own report
    this.canPay = { today: null, next: null, then: null }; // what they said they can manage
    this.plans = []; // the plans offered so far
    this.asked = [];
    this.pending = 'today';
    this.promise = null; // what they agreed to pay, and when
    this.callBack = null;
    this.cared = [];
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
    this.lost = 0; // times in a row we could not read their language at all
    this.unclear = 0; // times in a row we did not understand
    this.log = [];
    this.blockedCount = 0;
    this.say('ask_identity');
  }

  // What the session will look like if this move is made.
  after(name) {
    const state = Object.assign(Object.create(Call.prototype), this, { verified: this.verified || ['disclose', 'remind', 'hardship'].includes(name) });
    if (name === 'offer_plan') { state.offer = planFor(this); state.plans = [...this.plans, state.offer]; }
    if (name === 'confirm_plan') state.plan = this.offer;
    state.pending = MOVES[name].asks ?? this.pending;
    return state;
  }

  safeLine(name) {
    return MOVES[name].line(this.after(name));
  }

  // In English the AI may word the reply. In other languages only approved sentences are spoken.
  // care: which caring sentence comes first, for the moves that start with one.
  say(name, suggestion = null, care = null) {
    if (this.lang !== 'en') suggestion = null;
    const move = MOVES[name];
    const state = this.after(name);
    const usual = typeof move.opens === 'function' ? move.opens(state) : move.opens ?? null;
    const kind = usual && care && CARE[care] && !this.cared.includes(care) ? care : usual;
    const line = move.line(state);
    const safe = kind ? `${CARE[kind]} ${line}` : line;
    let text = safe;
    if (suggestion?.trim() && !move.fixed) {
      const own = caringPart(suggestion);
      text = !usual ? suggestion.trim() : own ? `${own} ${line}` : safe;
    }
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
      text = scriptLine(name, state, this.lang, kind);
      const must = (move.must?.(state) ?? []).filter((m) => /\d/.test(m)).map((m) => (m.startsWith('₹') ? m : localDate(m, this.lang)));
      const missing = must.find((m) => !text.includes(m));
      if (missing) throw new Error(`The ${this.lang} line for "${name}" does not say ${missing}`);
    }
    Object.assign(this, { verified: state.verified, offer: state.offer, plans: state.plans, pending: state.pending });
    if (kind) this.cared.push(kind);
    if (move.asks) this.asked.push(move.asks);
    if (move.asks && this.stage !== 'offered') this.stage = 'discuss';
    if (name === 'offer_plan') this.stage = 'offered';
    if (move.closes) {
      this.stage = move.noAsk ? 'released' : 'agreed';
      this.plan = state.plan;
      if (name !== 'confirm_plan') this.plan = null;
      this.promise = this.promised(name);
    }
    this.unclear = ['clarify', 'ask_identity_again'].includes(name) ? this.unclear + 1 : name === 'still_there' ? this.unclear : 0;
    if (move.result) { this.result = move.result; this.next = typeof move.next === 'function' ? move.next(this) : move.next; this.kind = move.kind ?? 'open'; }
    if (name === 'call_back' && this.reminder) this.kind = 'person'; // the one automatic follow-up is used up
    if (!['goodbye', 'still_there'].includes(name)) this.lastMove = name;
    this.log.push({ who: 'agent', at: Date.now(), text, move: name, checks: checked.checks, blocked, ...(this.lang !== 'en' && { lang: this.lang, english }) });
    return text;
  }

  // The payments they agreed to. The key opens their payment page and nothing else.
  promised(name) {
    const payments = name === 'confirm_plan' ? this.plan.payments
      : name === 'confirm_today' ? [{ date: this.day, amount: this.due }, ...(this.reminder?.rest ?? [])] : null;
    return payments && { key: randomUUID(), payments: payments.map(({ date, amount }) => ({ date, amount, paidAt: null })) };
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
  async hear(raw, { full: all = raw, stale = () => false, limitMs = 0 } = {}) {
    this.silences = 0;
    const heardAt = Date.now();
    const full = hidePrivate(all);
    const said = { who: 'customer', at: heardAt, text: hidePrivate(raw) };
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
    const inWords = readFacts(english || full, { today: this.today, due: this.due, pending: this.pending });
    if (!intent && /(?=\p{L})\P{Script=Latin}/u.test(full)) {
      // Without the AI we cannot read this language. Ask once more, then pass it to a person.
      this.lost += 1;
      intent = urgent ?? (notNow(full) ? 'call_later' : this.lost > 1 ? 'not_understood' : 'unclear');
    } else this.lost = 0;
    intent ??= basicIntent(full, this.stage, this.customer.name, { facts: inWords, pending: this.pending, due: this.due });
    if (intent === 'hardship') this.hardshipHeard = true;
    const correct = (better) => { if (intent !== better) { intent = better; suggestion = null; } };
    if (this.stage === 'verify' && intent === 'identity_confirmed' && (someoneElse(full) || someoneElse(english ?? ''))) correct('wrong_person');
    if (this.stage === 'agreed' && ['stop', ...PLAN_TALK].includes(intent) && !urgent && nothingElse(words)) correct('unclear');
    if (this.verified && [...PLAN_TALK, 'can_pay_today'].includes(intent)) {
      const byAI = checkFacts(thought ?? {}, this.today);
      const facts = found(byAI) ? byAI : inWords;
      // A promise to pay part of it, or on another day, is never written down as "all of it today".
      const less = [byAI, inWords].find((f) => f.today !== null && f.today < this.due);
      if (intent === 'can_pay_today' && less) { Object.assign(facts, less); correct('can_pay_part'); }
      if (intent !== 'can_pay_today') for (const [key, value] of Object.entries(facts)) if (value !== null) this.canPay[key] = value;
    }
    if (urgent === 'crisis') correct('crisis');
    else if (urgent === 'stop' && intent !== 'crisis') correct('stop');
    else if (urgent === 'hardship' && this.stage !== 'verify' && !['crisis', 'stop'].includes(intent)) correct('hardship');
    if (intent === 'call_later') {
      const asked2 = checkFacts(thought ?? {}, this.today).next ?? readFacts(`can ${english || full}`, { today: this.today, due: this.due, pending: 'when' }).next;
      const soon = /\b(hours?|minutes?|today|tonight|this (evening|afternoon))\b/i.test(english || full);
      this.callBack = { date: asked2 ?? dayKey(soon ? this.today : addDays(this.today, 1)), words: (english || full).slice(0, 100) };
    }
    const care = thought ? thought.care : careFor(full);
    const reply = this.say(nextMove(this, intent), suggestion, care);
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
      // There is only ever one automatic follow-up, so after it a person takes over.
      this.next = this.reminder ? 'A person calls about the missed payment' : 'Try again another day';
      this.kind = this.reminder ? 'person' : 'closed';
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
    const phone = this.phone && { direction: this.phone.direction, status: this.phone.status, from: this.phone.from };
    const { who, text, english } = this.log.at(-1);
    return {
      last: { who, text, english }, phone, checkedCount: this.log.filter((m) => m.who === 'agent').length, id, customer, lang: this.lang ?? 'en', auto: this.auto ?? null, plan: plan?.text ?? null,
      result, next, kind, startedAt, endedAt, followedUp, blockedCount,
      source: this.source ?? 'team', day: this.day ?? dayKey(new Date(startedAt)), code: this.code ?? null, promise: this.promise ?? null, callBack: this.callBack ?? null, reminder: this.reminder ?? null,
    };
  }

  view() {
    return { ...this.summary(), stage: this.stage, pending: this.pending, verified: this.verified, log: this.log };
  }
}
