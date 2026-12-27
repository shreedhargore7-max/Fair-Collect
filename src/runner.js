// Works through the list by itself: calls each person, waits, then calls the next.
import { pretend } from './practice.js';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const LONGEST_MS = 11 * 60_000;

// whyNot(customer, mode) gives a reason to leave someone out, or null.
export function createRunner({ startCall, whyNot, getPhone, pace = { ring: 1500, turn: 1900, gap: 3000, look: 500 } }) {
  let run = null;
  let live = 0;
  let failures = 0;

  const pause = (reason) => { if (run.status === 'running') Object.assign(run, { status: 'paused', reason }); };

  async function practice(item, n) {
    const { lines, brain } = pretend(n, item.customer.lang ?? 'en');
    const call = startCall(item.customer, item.customer.lang, { brain, auto: 'practice' });
    item.callId = call.id;
    await sleep(pace.ring);
    if (!lines.length) return call.end('Did not answer');
    for (const line of lines) {
      if (run.status === 'stopped' || call.endedAt) break;
      await call.hear(line);
      await sleep(pace.turn);
    }
    return call.end();
  }

  async function phoneCall(item) {
    const phone = getPhone();
    const call = startCall(item.customer, item.customer.lang, { auto: 'phone' });
    item.callId = call.id;
    await phone.dial(call);
    failures = 0;
    const until = Date.now() + LONGEST_MS;
    while (!call.endedAt && Date.now() < until) await sleep(pace.look);
    if (!call.endedAt) { await phone.hangUp(call); call.end('Call was too long'); }
    await sleep(pace.gap);
  }

  async function handle(item, n) {
    const mine = run;
    live += 1;
    item.state = 'calling';
    try {
      if (mine.mode === 'practice') await practice(item, n); else await phoneCall(item);
      item.state = 'done';
    } catch (error) {
      Object.assign(item, { state: 'failed', note: error.message });
      failures += 1;
      // Two in a row means something is wrong with the line, so do not burn through the list.
      if (failures >= 2) pause(`Paused, because calls are failing: ${error.message}`);
    }
    live -= 1;
    next();
  }

  function next() {
    while (run.status === 'running' && live < run.atOnce) {
      const n = run.items.findIndex((i) => i.state === 'waiting');
      if (n < 0) break;
      const item = run.items[n];
      if (run.mode === 'phone' && !getPhone().open()) { pause('Paused. Calls are allowed only from 8 am to 7 pm.'); break; }
      // Look again right before calling: they may have phoned us or asked us to stop.
      const reason = whyNot(item.customer, run.mode);
      if (reason) { Object.assign(item, { state: 'skipped', note: reason }); continue; }
      handle(item, n);
    }
    if (!live && run.status === 'running') run.status = 'finished';
    if (!live && !run.endedAt && ['finished', 'stopped'].includes(run.status)) run.endedAt = Date.now();
  }

  const active = () => Boolean(run && (live || ['running', 'paused'].includes(run.status)));
  return {
    get active() { return active(); },
    start(customers, { mode, atOnce }) {
      if (active()) throw Object.assign(new Error('Calls are already being made'), { status: 409 });
      const items = customers.filter((c) => !whyNot(c, mode)).map((customer) => ({ customer, state: 'waiting' }));
      if (!items.length) throw Object.assign(new Error('There is nobody to call now'), { status: 409 });
      failures = 0;
      run = { mode, atOnce, status: 'running', reason: null, items, startedAt: Date.now(), endedAt: null };
      next();
    },
    pause: () => run && pause('Paused by you.'),
    resume() { if (run?.status === 'paused') { failures = 0; Object.assign(run, { status: 'running', reason: null }); next(); } },
    // People already on the phone are never cut off.
    stop() { if (active()) { run.status = 'stopped'; next(); } },
    clear() { if (!active()) run = null; },
    view: () => run && {
      mode: run.mode, atOnce: run.atOnce, status: run.status, reason: run.reason, live, startedAt: run.startedAt, endedAt: run.endedAt,
      items: run.items.map(({ customer, state, note, callId }) => ({ customerId: customer.id, name: customer.name, amount: customer.amount, lang: customer.lang ?? 'en', state, note, callId })),
    },
  };
}
