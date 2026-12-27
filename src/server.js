// The team's screen, for this computer only. The phone line is in phone.js.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseBrain } from './brain.js';
import { Call } from './call.js';
import { createPhone, phoneConfig } from './phone.js';
import { isLanguage, LANGUAGES } from './languages.js';
import { approvedPlans, CUSTOMERS, LENDER } from './policy.js';
import { keepSaved, loadCalls } from './store.js';
import { CHECK_LABELS } from './guard.js';

const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.css': ['app.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/voice.js': ['voice.js', 'text/javascript'],
  '/font.woff2': ['../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2', 'font/woff2'],
  '/font-ext.woff2': ['../node_modules/@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2', 'font/woff2'],
};
const MAX_CALLS = 200;

export function createServer({ brain = null, name = 'basic', config = phoneConfig({}), client = null, calls = new Map() } = {}) {
  const startCall = (customer = CUSTOMERS[0], lang = 'en') => {
    const call = new Call({ id: randomUUID(), customer, brain, lang });
    calls.set(call.id, call);
    if (calls.size > MAX_CALLS) calls.delete(calls.keys().next().value);
    return call;
  };
  const phone = config.problems.length ? null : createPhone({ config, calls, startCall, client });

  async function body(req) {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 10_000) throw Object.assign(new Error('Message too long'), { status: 413 });
    }
    try { return JSON.parse(raw || '{}') ?? {}; } catch { throw Object.assign(new Error('Not valid JSON'), { status: 400 }); }
  }

  async function route(req) {
    const { pathname } = new URL(req.url, 'http://local');
    const key = `${req.method} ${pathname}`;
    if (key === 'GET /api/setup') return { mode: name, customers: CUSTOMERS.map((c) => ({ ...c, plans: approvedPlans(c, new Date()).map((p) => p.text) })), languages: Object.entries(LANGUAGES).map(([code, { tag, name: label, own, rupees }]) => ({ code, tag, name: label, own, rupees })), checks: CHECK_LABELS, lender: LENDER, phone: Boolean(phone) };
    if (key === 'POST /api/calls') {
      const { customerId, byPhone, lang = 'en' } = await body(req);
      if (!isLanguage(lang)) throw Object.assign(new Error('Unknown language'), { status: 400 });
      const customer = CUSTOMERS.find((c) => c.id === customerId);
      if (!customer) throw Object.assign(new Error('Unknown customer'), { status: 400 });
      if (byPhone && !phone) throw Object.assign(new Error('The phone line is not connected yet'), { status: 409 });
      const call = startCall(customer, lang);
      if (byPhone) await phone.dial(call);
      return call.view();
    }
    if (key === 'GET /api/calls') return [...calls.values()].reverse().map((c) => c.summary());
    const [, id, action = 'view'] = pathname.match(/^\/api\/calls\/([\w-]+)(?:\/(say|end|done|cut|lang))?$/) ?? [];
    if (id && req.method === (action === 'view' ? 'GET' : 'POST')) {
      const call = calls.get(id);
      if (!call) throw Object.assign(new Error('Call not found'), { status: 404 });
      if (action === 'end') { await call.queue; await phone?.hangUp(call); call.end(); } // let a reply in progress finish
      if (action === 'done') call.followedUp = true;
      if (!['say', 'cut', 'lang'].includes(action)) return call.view();
      const { text, lang } = await body(req);
      if (action === 'lang') {
        if (!isLanguage(lang) || call.endedAt) throw Object.assign(new Error('Could not change the language'), { status: 400 });
        call.speakIn(lang);
        return call.view();
      }
      if (action === 'cut') {
        if (typeof text !== 'string' || text.length > 1000 || call.endedAt) throw Object.assign(new Error('Could not cut in'), { status: 400 });
        call.cutShort(text);
        return call.view();
      }
      if (call.phone) throw Object.assign(new Error('This is a phone call. Please speak on the phone'), { status: 409 });
      if (call.endedAt) throw Object.assign(new Error('This call has ended'), { status: 409 });
      if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw Object.assign(new Error('Say something (up to 1000 letters)'), { status: 400 });
      // One sentence at a time, in order.
      const turn = (call.queue ?? Promise.resolve()).then(() => call.hear(text.trim()));
      call.queue = turn.catch(() => {});
      await turn;
      return call.view();
    }
    throw Object.assign(new Error('Not found'), { status: 404 });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const file = req.method === 'GET' && Object.hasOwn(FILES, req.url.split('?')[0]) && FILES[req.url.split('?')[0]];
      if (file) {
        const content = await readFile(new URL(`../public/${file[0]}`, import.meta.url));
        res.writeHead(200, { 'content-type': file[1].startsWith('text') ? `${file[1]}; charset=utf-8` : file[1], 'cache-control': 'no-cache' });
        return res.end(content);
      }
      const data = await route(req);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    } catch (error) {
      if (!error.status) console.error(error);
      res.writeHead(error.status ?? 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error.status ? error.message : 'Something went wrong' }));
    }
  });
  return Object.assign(server, { phone });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const chosen = chooseBrain(process.env);
  const port = Number(process.env.PORT) || 3000;
  const config = phoneConfig(process.env);
  const file = fileURLToPath(new URL('../data/calls.json', import.meta.url));
  const calls = loadCalls(file);
  keepSaved(file, calls);
  const server = createServer({ ...chosen, config, calls });
  if (server.phone) {
    const phonePort = Number(process.env.PHONE_PORT) || 3001;
    server.phone.server.listen(phonePort, '127.0.0.1', () => console.log(`Phone line is on (${config.mode}). Point your public address at port ${phonePort}.`));
  } else console.log(`Phone line is off. Still needed in .env: ${config.problems.join(', ')}`);
  server.listen(port, '127.0.0.1', () => {
    console.log(`Fair Collect is ready: http://localhost:${port}  (brain: ${chosen.name})`);
  });
}
