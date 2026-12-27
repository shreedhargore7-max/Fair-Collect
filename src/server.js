// The team's screen, and the one place where all the parts are joined together.
// On your own computer the team's screen has its own private port. Online it needs a password.
import http from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseBrain } from './brain.js';
import { Call, LIVE_WAIT_MS } from './call.js';
import { paidSoFar, promiseState, reminderFrom, unpaid } from './followup.js';
import { createPhone, phoneConfig } from './phone.js';
import { isLanguage, LANGUAGES } from './languages.js';
import { addDays, dayKey, fromKey } from './plans.js';
import { CUSTOMERS, LENDER, spokenDate } from './policy.js';
import { openBook, readList, rowsFromExcel, rowsFromText } from './list.js';
import { createRunner } from './runner.js';
import { openSettings } from './settings.js';
import { keepSaved, loadCalls } from './store.js';
import { CHECK_LABELS } from './guard.js';
import { counter, createVisits, oops, readBody, sendFile, SHARED, visitorOf } from './visit.js';

const FILES = { ...SHARED, '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'] };
const MAX_CALLS = 1000;
const DAY = 86_400_000;
const VISITOR = CUSTOMERS.find((c) => c.id === 'maya'); // who visitors pretend to be
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export function createServer({ brain = null, name = 'basic', config = phoneConfig({}), client = null, calls = new Map(), book = openBook(null, CUSTOMERS), settings = openSettings(), pace, password = null } = {}) {
  // The team can pretend that a promised date has come, to show or test the follow-up call.
  let ahead = 0;
  const now = () => addDays(new Date(), ahead);
  const today = () => dayKey(now());

  // Calls with one customer, in order. phone: only real phone calls. Visitors' calls never count.
  const callsWith = (customer, { phone: real = false } = {}) => [...calls.values()].filter((c) => (c.source ?? 'team') === 'team' && c.customer.id === customer.id && (!real || c.phone));
  const promiseOf = (customer, options) => promiseState(callsWith(customer, options), today());

  // followUp: if this customer missed a promised payment, make this the follow-up call for it.
  function startCall(customer = VISITOR, lang = 'en', { followUp = false, byPhone = false, ...options } = {}) {
    const state = followUp ? promiseOf(customer, { phone: byPhone }) : null;
    const reminder = state && reminderFrom(state);
    const who = reminder ? { ...customer, amount: reminder.total } : customer;
    const call = new Call({ id: randomUUID(), customer: who, brain, lang, today: now(), limits: settings.limits, reminder, ...options });
    calls.set(call.id, call);
    if (calls.size > MAX_CALLS) calls.delete(([...calls.values()].find((c) => c.source !== 'team') ?? calls.values().next().value).id);
    return call;
  }

  const visits = createVisits({
    calls, startCall, settings, today, visitor: VISITOR, number: config.problems.length ? null : config.number, minutesLeft: () => phone?.minutesLeft() ?? 0,
  });
  const phone = config.problems.length ? null : createPhone({ config, calls, startCall: () => startCall(VISITOR, 'en', { source: 'line' }), client, visit: visits });

  // Why not to ring this person now, or null. Practice calls ring nobody, so they do not count.
  function whyNot(customer, mode) {
    if (mode === 'practice') return null;
    const real = callsWith(customer, { phone: true });
    if (real.some((c) => ['Asked us to stop', 'Wrong person'].includes(c.result))) book.stop(customer.id);
    if (book.isStopped(customer.id)) return 'Asked us to stop, or wrong number';
    const last = real.at(-1);
    if (last && !last.endedAt) return 'On a call now';
    if (last && ['person', 'urgent'].includes(last.kind) && !last.followedUp) return 'Waiting for a person';
    const promise = promiseOf(customer, { phone: true });
    if (promise && promise.state !== 'missed') return { paid: 'Already paid', waiting: 'Already agreed to pay', person: 'A person is handling this' }[promise.state];
    if (last?.callBack && today() < last.callBack.date) return `Asked for a call on ${spokenDate(fromKey(last.callBack.date))}`;
    if (last && last.day === today() && last.callBack?.date !== today()) return 'Already called today';
    if (book.own && !customer.phone) return 'No valid phone number';
    if (customer.phone && !phone?.mayRing(customer.phone)) return 'Not in ALLOWED_PHONES in .env';
    return null;
  }
  const startAuto = (customer, lang, options) => startCall(customer, lang, { ...options, followUp: true, byPhone: options.auto === 'phone' });
  const runner = createRunner({ startCall: startAuto, whyNot, getPhone: () => phone, ...(pace && { pace }) });

  function people() {
    const show = (c) => ({ ...c, notByPhone: phone ? whyNot(c, 'phone') : null });
    return { ownList: book.own, customers: book.toCall().map(show), skipped: book.all().filter((c) => c.skip) };
  }

  // The money promised and paid. Shown to the team only: the agent never has a target.
  function money() {
    const newest = new Map();
    for (const c of calls.values()) if ((c.source ?? 'team') === 'team') newest.set(c.customer.id, c.customer);
    const rows = [...newest.values()].map((customer) => promiseOf(customer)).filter(Boolean).map(({ call, state, missed, next }) => ({
      callId: call.id, customer: call.customer, state, plan: call.plan?.text ?? null, pay: `/pay/${call.promise.key}`, payments: call.promise.payments.map((p) => ({ ...p, on: spokenDate(fromKey(p.date)), late: missed.includes(p) })),
      nextOn: next && spokenDate(fromKey(next.date)), followUpBy: state === 'missed' && call.phone ? 'phone' : 'practice',
    }));
    const all = [...calls.values()].filter((c) => rows.some((r) => r.callId === c.id));
    const add = (f) => all.reduce((n, c) => n + f(c.promise), 0);
    return { today: spokenDate(now()), moved: ahead > 0, paid: add(paidSoFar), waiting: add((p) => unpaid(p).reduce((n, x) => n + x.amount, 0)), rows };
  }

  async function readRequest(req) {
    const { text, file, columns } = await readBody(req, 6_000_000);
    if (typeof file !== 'string' && typeof text !== 'string') throw oops('Choose a file or paste your rows');
    const rows = typeof file === 'string' ? await rowsFromExcel(Buffer.from(file, 'base64')) : rowsFromText(text);
    return readList(rows, { columns: columns && Object.fromEntries(Object.entries(columns).filter(([, at]) => Number.isInteger(at) && at >= 0)) });
  }

  async function route(req) {
    const { pathname } = new URL(req.url, 'http://local');
    const key = `${req.method} ${pathname}`;
    const lender = () => ({ limits: settings.limits, complaints: settings.complaints });
    if (key === 'GET /api/setup') return { mode: name, ...people(), ...lender(), languages: Object.entries(LANGUAGES).map(([code, { tag, name: label, own, rupees }]) => ({ code, tag, name: label, own, rupees })), checks: CHECK_LABELS, lender: LENDER, phone: Boolean(phone) };
    if (key === 'GET /api/customers') return people();
    if (key === 'POST /api/settings') { settings.change(await readBody(req)); return lender(); }
    if (key === 'GET /api/money') return money();
    if (key === 'POST /api/date') {
      if (runner.active) throw oops('Stop the calls first', 409);
      const { callId = null } = await readBody(req);
      if (callId === null) { ahead = 0; return money(); }
      const next = calls.get(callId)?.promise && unpaid(calls.get(callId).promise)[0];
      if (!next) throw oops('There is no payment to wait for');
      // The day after it was due, when we would know it has not come.
      while (today() <= next.date) ahead += 1;
      return money();
    }
    if (key === 'POST /api/list/check') return readRequest(req);
    if (key === 'POST /api/list' || key === 'POST /api/list/practice') {
      if (runner.active) throw oops('Stop the calls first, then change the list', 409);
      if (key.endsWith('practice')) { book.use(null); runner.clear(); return people(); }
      const { customers, missing } = await readRequest(req);
      if (missing.length || !customers.some((c) => !c.skip)) throw oops('There is nobody to call in this list');
      book.use(customers);
      runner.clear();
      return people();
    }
    if (key === 'GET /api/run') return runner.view();
    if (key === 'POST /api/run') {
      const { mode, atOnce = 1, onlyMissed = false } = await readBody(req);
      if (!['practice', 'phone'].includes(mode) || ![1, 3, 5].includes(atOnce)) throw oops('Unknown way of calling');
      if (mode === 'phone' && !phone) throw oops('The phone line is not connected yet', 409);
      const list = book.toCall().filter((c) => !onlyMissed || promiseOf(c, { phone: mode === 'phone' })?.state === 'missed');
      runner.start(list.sort((a, b) => b.daysLate - a.daysLate), { mode, atOnce });
      return runner.view();
    }
    const [, change] = key.match(/^POST \/api\/run\/(pause|resume|stop|clear)$/) ?? [];
    if (change) { runner[change](); return runner.view(); }
    if (key === 'POST /api/calls') {
      const { customerId, byPhone = false, lang = 'en', followUp = false } = await readBody(req);
      if (!isLanguage(lang)) throw oops('Unknown language');
      const customer = book.toCall().find((c) => c.id === customerId);
      if (!customer) throw oops('Unknown customer');
      if (byPhone && !phone) throw oops('The phone line is not connected yet', 409);
      if (byPhone && customer.phone && whyNot(customer, 'phone')) throw oops(`Cannot ring ${customer.name}: ${whyNot(customer, 'phone')}`, 409);
      if (followUp && promiseOf(customer)?.state !== 'missed') throw oops(`${customer.name} has not missed a payment`, 409);
      const call = startCall(customer, lang, { followUp });
      if (byPhone) await phone.dial(call);
      return call.view();
    }
    if (key === 'GET /api/calls') return [...calls.values()].reverse().map((c) => c.summary());
    const [, id, action = 'view'] = pathname.match(/^\/api\/calls\/([\w-]+)(?:\/(say|end|done|cut|lang))?$/) ?? [];
    if (id && req.method === (action === 'view' ? 'GET' : 'POST')) {
      const call = calls.get(id);
      if (!call) throw oops('Call not found', 404);
      if (action === 'end') { await call.queue; await phone?.hangUp(call); call.end(); } // let a reply in progress finish
      if (action === 'done') call.followedUp = true;
      if (!['say', 'cut', 'lang'].includes(action)) return call.view();
      const { text, lang, live = false } = await readBody(req);
      if (action === 'lang') {
        if (!isLanguage(lang) || call.endedAt) throw oops('Could not change the language');
        call.speakIn(lang);
        return call.view();
      }
      if (action === 'cut') {
        if (typeof text !== 'string' || text.length > 1000 || call.endedAt) throw oops('Could not cut in');
        call.cutShort(text);
        return call.view();
      }
      if (call.auto) throw oops('The agent is handling this call by itself', 409);
      if (call.phone) throw oops('This is a phone call. Please speak on the phone', 409);
      if (call.source !== 'team') throw oops('A visitor is having this call', 409);
      if (call.endedAt) throw oops('This call has ended', 409);
      if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw oops('Say something (up to 1000 letters)');
      // One sentence at a time, in order. live: someone is listening, so do not keep them waiting.
      const turn = (call.queue ?? Promise.resolve()).then(() => call.hear(text.trim(), { limitMs: live ? LIVE_WAIT_MS : 0 }));
      call.queue = turn.catch(() => {});
      await turn;
      return call.view();
    }
    throw oops('Not found', 404);
  }

  // Online, the team's screen asks for a password. Guessing is slowed down.
  const wrongOnes = counter(20, 10 * 60_000);
  function letIn(req, res) {
    if (!password) return true;
    const given = Buffer.from(req.headers.authorization?.match(/^Basic (.+)$/)?.[1] ?? '', 'base64').toString().replace(/^[^:]*:/, '');
    const who = visitorOf(req);
    if (given && !wrongOnes.full(who) && same(given, password)) return true;
    if (given) wrongOnes.add(who);
    if (!given && req.url === '/') { res.writeHead(302, { location: '/try' }); res.end(); return false; }
    res.writeHead(wrongOnes.full(who) ? 429 : 401, { 'www-authenticate': 'Basic realm="Fair Collect team"', 'content-type': 'text/plain' });
    res.end('Please sign in');
    return false;
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (password) {
        if (phone && req.url.startsWith('/twilio/')) return await phone.handle(req, res);
        if (req.url !== '/' && await visits(req, res)) return undefined;
        if (!letIn(req, res)) return undefined;
        if (req.url === '/team') { res.writeHead(302, { location: '/' }); return res.end(); }
      }
      // Only this page itself may use this server, not another website open in the browser.
      const { host = '', origin } = req.headers;
      if ((!password && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) || (origin && new URL(origin).host !== host)) throw oops('Not allowed', 403);
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && Object.hasOwn(FILES, path)) return await sendFile(res, FILES[path]);
      if (/^\/(try|pay)(\/|\.|$)/.test(path) && await visits(req, res)) return undefined; // so the links also work here
      const data = await route(req);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(data));
    } catch (error) {
      if (!error.status) console.error(error);
      res.writeHead(error.status ?? 500, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: error.status ? error.message : 'Something went wrong' }));
    }
  });
  if (password && phone) server.on('upgrade', phone.upgrade);
  // Visits that were left open are closed, so they do not wait for ever.
  setInterval(() => { for (const c of calls.values()) if (c.source === 'web' && !c.endedAt && Date.now() - c.startedAt > 15 * 60_000) c.end(); }, 60_000).unref();
  const outside = phone?.server ?? http.createServer(async (req, res) => { if (!(await visits(req, res))) { res.writeHead(404); res.end(); } });
  return Object.assign(server, { phone, outside });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { env } = process;
  env.TZ ||= env.CALL_TIMEZONE || 'Asia/Kolkata'; // "today" means today where the customers live
  const chosen = chooseBrain(env);
  const config = phoneConfig(env);
  const port = Number(env.PORT) || 3000;
  const password = env.TEAM_PASSWORD?.trim() || null;
  if (password && password.length < 12) throw new Error('TEAM_PASSWORD must have at least 12 letters or numbers');
  const file = (n) => join(env.DATA_DIR || fileURLToPath(new URL('../data', import.meta.url)), n);
  const calls = loadCalls(file('calls.json'));
  const save = keepSaved(file('calls.json'), calls);
  for (const sign of ['SIGTERM', 'SIGINT']) process.on(sign, () => { save(); process.exit(0); });
  const server = createServer({ ...chosen, config, calls, password, book: openBook(file('customers.json'), CUSTOMERS), settings: openSettings(file('settings.json')) });
  console.log(server.phone ? `Phone line is on (${config.mode}).` : `Phone line is off. Still needed in .env: ${config.problems.join(', ')}`);
  if (password) server.listen(port, '0.0.0.0', () => console.log(`Fair Collect is online on port ${port} (brain: ${chosen.name}). Visitors: /try   Team: /team`));
  else {
    const publicPort = Number(env.PHONE_PORT) || 3001;
    server.outside.listen(publicPort, '127.0.0.1', () => console.log(`Public pages: http://localhost:${publicPort}/try  (point your public address at port ${publicPort})`));
    server.listen(port, '127.0.0.1', () => console.log(`Fair Collect is ready: http://localhost:${port}  (brain: ${chosen.name})`));
  }
}
