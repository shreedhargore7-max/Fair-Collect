// The public pages: anyone with the link can try the agent (/try) or open a payment page (/pay/...).
// Nothing here shows the team's customers, and nothing here can make a phone ring.
import { readFile } from 'node:fs/promises';
import { LIVE_WAIT_MS } from './call.js';
import { payView } from './followup.js';
import { CHECK_LABELS } from './guard.js';
import { LANGUAGES } from './languages.js';
import { LENDER } from './policy.js';

const FONTS = '../node_modules/@fontsource-variable/figtree/files/figtree-latin';
export const SHARED = {
  '/app.css': ['app.css', 'text/css'],
  '/voice.js': ['voice.js', 'text/javascript'],
  '/shared.js': ['shared.js', 'text/javascript'],
  '/font.woff2': [`${FONTS}-wght-normal.woff2`, 'font/woff2'],
  '/font-ext.woff2': [`${FONTS}-ext-wght-normal.woff2`, 'font/woff2'],
};
const FILES = { ...SHARED, '/try': ['try.html', 'text/html'], '/try.js': ['try.js', 'text/javascript'], '/pay.js': ['pay.js', 'text/javascript'] };
// These two are the only languages offered to visitors until a fluent speaker has checked the others.
const OFFERED = ['en', 'hi'];
const DAY = 86_400_000;
const LONGEST_VISIT_MS = 10 * 60_000;
const MOST_MESSAGES = 60;
export const oops = (message, status = 400) => Object.assign(new Error(message), { status });

export async function sendFile(res, [path, type]) {
  const content = await readFile(new URL(`../public/${path}`, import.meta.url));
  res.writeHead(200, { 'content-type': type.startsWith('text') ? `${type}; charset=utf-8` : type, 'cache-control': 'no-cache' });
  res.end(content);
}
export async function readBody(req, limit = 10_000) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > limit) throw oops('Message too long', 413); }
  try { return JSON.parse(raw || '{}') ?? {}; } catch { throw oops('Not valid JSON'); }
}

// Counts how often something happened lately. key: who did it.
export function counter(most, ms, clock = Date.now) {
  const seen = new Map();
  const recent = (key) => { const list = (seen.get(key) ?? []).filter((t) => t > clock() - ms); if (list.length) seen.set(key, list); else seen.delete(key); return list; };
  return {
    full: (key = 'all') => recent(key).length >= most,
    add(key = 'all') { if (seen.size > 5000) for (const k of [...seen.keys()]) recent(k); seen.set(key, [...recent(key), clock()].slice(-most)); },
  };
}

// Behind a host or tunnel, the visitor's own address comes first in this header. It is used only
// to share the limits fairly; the limits for everyone together do not depend on it.
export const visitorOf = (req) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';

export function createVisits({ calls, startCall, settings, today, visitor: customer, number = null, minutesLeft = () => 0 }) {
  const mine = counter(20, DAY);
  const everyone = counter(300, DAY);
  const wrong = counter(10, 10 * 60_000);
  const allWrong = counter(300, 10 * 60_000);

  function byCode(code, visitor) {
    if (wrong.full(visitor) || allWrong.full()) throw oops('Too many wrong codes. Please wait ten minutes.', 429);
    const call = /^\d{6}$/.test(code ?? '') ? [...calls.values()].findLast((c) => c.code === code) : null;
    if (!call) { wrong.add(visitor); allWrong.add(); throw oops('We have no call with this code. Check the six digits.', 404); }
    return call;
  }
  function show(call) {
    const { customer: { name, amount, daysLate }, ...v } = call.view();
    return {
      code: v.code, customer: { name, amount, daysLate }, by: v.source === 'line' ? 'phone' : 'web', lang: v.lang, kind: v.kind, result: v.result, plan: v.plan, stage: v.stage, pending: v.pending, verified: v.verified,
      startedAt: v.startedAt, endedAt: v.endedAt, blockedCount: v.blockedCount, pay: v.promise && `/pay/${v.promise.key}`,
      log: v.log.map(({ who, at, text, english, lang, move, heard, ms, blocked, warning }) => ({ who, at, text, english, lang, move, heard, ms, blocked, simple: Boolean(warning) })),
    };
  }
  const tooLong = (call) => Date.now() - call.startedAt > LONGEST_VISIT_MS || call.log.length > MOST_MESSAGES * 2;

  async function route(req, path) {
    const key = `${req.method} ${path}`;
    if (key === 'GET /try/setup') {
      return {
        lender: LENDER, number, minutesLeft: number ? Math.max(0, Math.floor(minutesLeft())) : 0, checks: CHECK_LABELS,
        customer: { name: customer.name, amount: customer.amount, daysLate: customer.daysLate },
        languages: OFFERED.map((code) => ({ code, tag: LANGUAGES[code].tag, name: LANGUAGES[code].name, own: LANGUAGES[code].own, rupees: LANGUAGES[code].rupees })),
      };
    }
    const pay = path.match(/^\/pay\/([\w-]{36})(\/info)?$/);
    if (pay) {
      const call = [...calls.values()].findLast((c) => c.promise?.key === pay[1]);
      if (!call) throw oops('This payment page does not exist any more', 404);
      if (req.method === 'POST') {
        const { payment } = await readBody(req);
        const p = Number.isInteger(payment) ? call.promise.payments[payment] : null;
        if (!p) throw oops('Unknown payment');
        p.paidAt ??= Date.now();
      }
      return payView(call, { lender: LENDER, complaints: settings.complaints, today: today() });
    }
    if (req.method !== 'POST') throw oops('Not found', 404);
    const visitor = visitorOf(req);
    const { code, text, lang = 'en' } = await readBody(req);
    if (path === '/try/start') {
      if (mine.full(visitor)) throw oops('You have made many calls today. Please come back tomorrow, or phone the number.', 429);
      if (everyone.full()) throw oops('Many people tried the agent today. Please come back tomorrow, or phone the number.', 429);
      if (!OFFERED.includes(lang)) throw oops('Unknown language');
      mine.add(visitor); everyone.add();
      return show(startCall(customer, lang, { source: 'web' }));
    }
    const call = byCode(code, visitor);
    if (path === '/try/see') return show(call);
    if (call.source !== 'web') throw oops('This is a phone call. Please speak on the phone.', 409);
    if (path === '/try/end') { await call.queue; call.end(); return show(call); }
    if (call.endedAt || tooLong(call)) { call.end(); throw oops('This call has ended', 409); }
    if (typeof text !== 'string' || text.length > 500) throw oops('Say something shorter');
    if (path === '/try/cut') { call.cutShort(text); return show(call); }
    if (path !== '/try/say') throw oops('Not found', 404);
    if (!text.trim()) throw oops('Say something first');
    const turn = (call.queue ?? Promise.resolve()).then(() => call.hear(text.trim(), { limitMs: LIVE_WAIT_MS }));
    call.queue = turn.catch(() => {});
    await turn;
    return show(call);
  }

  // Answers a public request and returns true, or returns false if the address is not public.
  return async function visit(req, res) {
    const path = req.url.split('?')[0].replace(/(?<=.)\/$/, '');
    if (!Object.hasOwn(FILES, path) && !/^\/(try|pay)\//.test(path)) return false;
    for (const [k, v] of Object.entries({
      'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex',
    })) res.setHeader(k, v);
    try {
      if (req.method === 'GET' && Object.hasOwn(FILES, path)) { await sendFile(res, FILES[path]); return true; }
      if (req.method === 'GET' && /^\/pay\/[\w-]{36}$/.test(path)) { await sendFile(res, ['pay.html', 'text/html']); return true; }
      const { origin, host } = req.headers;
      if (origin && new URL(origin).host !== host) throw oops('Not allowed', 403);
      const data = await route(req, path);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    } catch (error) {
      if (!error.status) console.error(error);
      res.writeHead(error.status ?? 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.status ? error.message : 'Something went wrong' }));
    }
    return true;
  };
}
