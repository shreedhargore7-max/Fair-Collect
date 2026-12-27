// The phone line. Twilio carries the call; call.js still decides every word.
//
// Everything under /twilio/ must be signed by Twilio. The same public server also
// shows the pages in visit.js. The team's screen is never part of it.
//
// Two modes:
//   relay  - Conversation Relay: live speech, the caller can interrupt.
//   gather - Say + Gather: speak, then listen. Simpler, no interrupting.
import http from 'node:http';
import { createHmac } from 'node:crypto';
import twilio from 'twilio';
import { WebSocketServer } from 'ws';
import { LIVE_WAIT_MS } from './call.js';
import { LANGUAGES, spoken } from './languages.js';
import { dayKey } from './plans.js';
import { callingHoursOpen } from './policy.js';

const { VoiceResponse } = twilio.twiml;
const E164 = /^\+[1-9]\d{7,14}$/;
const HANG_UP_AFTER = ['goodbye', 'stop', 'wrong_person', 'call_back'];
const OVER = ['completed', 'busy', 'no-answer', 'failed', 'canceled'];
const MAX_LIVE_CALLS = 5;
const MAX_CALL_SECONDS = 300;
const SILENCE_MS = 10_000;
const voiceFor = (lang) => ({ voice: LANGUAGES[lang].say, language: LANGUAGES[lang].tag });
const VOICE = voiceFor('en');

export function phoneConfig(env) {
  const config = {
    accountSid: env.TWILIO_ACCOUNT_SID?.trim(),
    authToken: env.TWILIO_AUTH_TOKEN?.trim(),
    number: env.TWILIO_NUMBER?.replace(/[\s()-]/g, ''),
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL)?.trim().replace(/\/+$/, ''),
    testPhone: env.TEST_PHONE?.replace(/[\s()-]/g, ''),
    // The only numbers this program may ever ring.
    allowed: [env.TEST_PHONE, ...(env.ALLOWED_PHONES ?? '').split(',')].map((p) => (p ?? '').replace(/[\s()-]/g, '')).filter((p) => E164.test(p)),
    mode: env.PHONE_MODE || 'relay',
    timezone: env.CALL_TIMEZONE || 'Asia/Kolkata',
    anyHour: env.ALLOW_ANY_HOUR === 'yes',
    // The practice line costs money, so it has a daily limit, and a smaller one for each caller.
    lineMinutes: Number(env.LINE_MINUTES_A_DAY) || 30,
    callerMinutes: Number(env.CALLER_MINUTES_A_DAY) || 10,
  };
  const problems = [];
  if (!/^AC[0-9a-f]{32}$/i.test(config.accountSid ?? '')) problems.push('TWILIO_ACCOUNT_SID');
  if (!config.authToken) problems.push('TWILIO_AUTH_TOKEN');
  if (!E164.test(config.number ?? '')) problems.push('TWILIO_NUMBER');
  if (!/^https:\/\/[^/]+$/.test(config.publicUrl ?? '')) problems.push('PUBLIC_URL');
  if (!['relay', 'gather'].includes(config.mode)) problems.push('PHONE_MODE');
  return { ...config, problems };
}

const speakingMs = (text) => Math.max(text.split(/\s+/).length * 380, text.length * 70) + 1200;
// The code comes first, so a caller who hangs up early can still see their report.
const digits = (code) => [...code].join(', ');
const intro = (call) => (call.phone.direction === 'in'
  ? `Welcome to the Fair Collect practice line. Your code is ${digits(call.code)}. Use it on our web page to see your report. Now please pretend to be ${call.customer.name}, who missed a loan payment. ` : '');
const farewell = (call) => (call.phone?.direction === 'in' && call.lang === 'en' ? ` Your code was ${digits(call.code)}.` : '');
const opening = (call) => intro(call) + spoken(call.log[0].text, call.lang);
const lastMove = (call) => call.log.findLast((m) => m.who === 'agent').move;

export function createPhone({ config, calls, startCall, client = null, visit = null, now = () => new Date(), silenceMs = SILENCE_MS, pace = speakingMs }) {
  const { publicUrl, authToken, mode } = config;
  const api = client ?? twilio(config.accountSid, authToken);
  const signed = (req, urls, params = {}) => {
    const signature = req.headers['x-twilio-signature'];
    return Boolean(signature) && urls.some((url) => twilio.validateRequest(authToken, signature, url, params));
  };
  const link = (path, call) => `${publicUrl}/twilio/${path}?call=${call.id}`;

  // Minutes used on the practice line today, by everyone or by one caller.
  const usedMinutes = (from = null) => [...calls.values()].filter((c) => c.source === 'line' && dayKey(new Date(c.startedAt)) === dayKey(now()) && (!from || c.phone?.from === from))
    .reduce((n, c) => n + ((c.endedAt ?? Date.now()) - c.startedAt) / 60_000, 0);

  function listen(call, text) {
    const voice = voiceFor(call.lang);
    const response = new VoiceResponse();
    if (HANG_UP_AFTER.includes(lastMove(call))) {
      response.say(voice, text + spoken(farewell(call), call.lang));
      response.hangup();
      return response;
    }
    const gather = response.gather({ input: 'speech', language: voice.language, speechTimeout: 'auto', timeout: 8, action: link('listen', call), actionOnEmptyResult: true });
    gather.say(voice, text);
    return response;
  }

  function answer(call) {
    if (mode === 'gather') return listen(call, opening(call));
    const response = new VoiceResponse();
    const relay = response.connect({ action: link('ended', call) }).conversationRelay({
      url: `${publicUrl.replace('https:', 'wss:')}/twilio/relay`,
      welcomeGreeting: opening(call),
      ...LANGUAGES[call.lang].relay,
    });
    relay.parameter({ name: 'callId', value: call.id });
    return response;
  }

  async function webhook(url, params) {
    if (!['voice', 'listen', 'status', 'ended'].some((p) => url.pathname === `/twilio/${p}`)) return null;
    const id = url.searchParams.get('call');
    let call = id ? calls.get(id) : [...calls.values()].find((c) => c.phone?.sid === params.CallSid);
    const bye = new VoiceResponse();
    if (url.pathname === '/twilio/voice') {
      if (!call && !id) {
        const live = [...calls.values()].filter((c) => c.phone && !c.endedAt).length;
        if (live >= MAX_LIVE_CALLS) { bye.say(VOICE, 'All our lines are busy. Please call again in a few minutes.'); bye.hangup(); return bye; }
        // Only a scrambled form of the number is kept, to share the minutes fairly.
        const from = createHmac('sha256', authToken).update(params.From ?? '').digest('hex').slice(0, 16);
        if (usedMinutes() >= config.lineMinutes || usedMinutes(from) >= config.callerMinutes) {
          bye.say(VOICE, 'The practice line has used its minutes for today. You can still talk to the agent on our web page. Goodbye.');
          bye.hangup();
          return bye;
        }
        call = startCall();
        call.phone = { direction: 'in', status: 'in-progress', from };
      }
      if (!call || call.endedAt) { bye.hangup(); return bye; }
      Object.assign(call.phone, { sid: params.CallSid, status: 'in-progress' });
      return answer(call);
    }
    if (!call) { bye.hangup(); return bye; }
    if (url.pathname === '/twilio/listen') {
      const heard = params.SpeechResult?.trim();
      // Twilio waits only 5 seconds for this answer on a trial account.
      const tooLong = Date.now() - call.startedAt > MAX_CALL_SECONDS * 1000;
      const text = tooLong ? call.say('goodbye') : heard ? await call.hear(heard, { limitMs: LIVE_WAIT_MS }) : call.silent();
      return listen(call, spoken(text, call.lang));
    }
    if (url.pathname === '/twilio/status') {
      call.phone.status = params.CallStatus;
      if (OVER.includes(params.CallStatus)) {
        call.end({ busy: 'Line was busy', 'no-answer': 'Did not answer', failed: 'Call could not connect', canceled: 'Call was cancelled' }[params.CallStatus]);
      }
      return new VoiceResponse();
    }
    call.end(); // Conversation Relay has finished
    bye.hangup();
    return bye;
  }

  async function handle(req, res) {
    const reply = (status, text = '', type = 'text/plain') => { res.writeHead(status, { 'content-type': type }); res.end(text); };
    try {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 50_000) return reply(413); }
      const params = Object.fromEntries(new URLSearchParams(raw));
      if (req.method !== 'POST' || !signed(req, [publicUrl + req.url], params)) return reply(403, 'Not allowed');
      const twiml = await webhook(new URL(req.url, publicUrl), params);
      return twiml ? reply(200, twiml.toString(), 'text/xml') : reply(404);
    } catch (error) {
      console.error('Phone error:', error);
      return reply(500);
    }
  }
  const server = http.createServer(async (req, res) => { if (!(await visit?.(req, res))) await handle(req, res); });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 100_000 });
  const upgrade = (req, socket, head) => {
    // Twilio does not say which form of the address it signs, so accept either.
    // Each one still needs a signature made with our secret token.
    const urls = ['wss:', 'https:'].flatMap((p) => ['', '/'].map((end) => publicUrl.replace('https:', p) + req.url + end));
    if (req.url !== '/twilio/relay' || !signed(req, urls)) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return sockets.handleUpgrade(req, socket, head, relay);
  };
  server.on('upgrade', upgrade);

  // One live conversation over Conversation Relay.
  function relay(ws) {
    let call = null;
    let lang = null; // the language Twilio is set to now
    let turn = 0;
    let unanswered = [];
    let timer = null;
    const send = (message) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)); };
    const wait = (ms, job) => { clearTimeout(timer); timer = setTimeout(job, ms); };
    const waitForCaller = (ms) => wait(ms + silenceMs, () => { turn += 1; speak(call.silent()); });
    const limit = setTimeout(() => send({ type: 'end' }), MAX_CALL_SECONDS * 1000);

    function speak(text) {
      if (call.lang !== lang) {
        lang = call.lang;
        send({ type: 'language', ...LANGUAGES[lang].relay });
      }
      const last = HANG_UP_AFTER.includes(lastMove(call));
      send({ type: 'text', token: spoken(last ? text + farewell(call) : text, lang), last: true });
      // Let the last sentence finish before hanging up.
      if (last) wait(pace(text + farewell(call)), () => send({ type: 'end' }));
      else waitForCaller(pace(text));
    }

    async function heard(text) {
      clearTimeout(timer);
      unanswered.push(text);
      const mine = turn += 1;
      // If the caller keeps talking while the AI thinks, answer everything at once.
      const reply = await call.hear(text, { full: unanswered.join(' '), stale: () => mine !== turn, limitMs: LIVE_WAIT_MS });
      if (reply === null) return;
      unanswered = [];
      speak(reply);
    }

    ws.on('message', (data) => {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      if (message.type === 'setup') {
        call = calls.get(message.customParameters?.callId) ?? null;
        if (!call || call.endedAt) { call = null; ws.close(); return; }
        lang = call.lang;
        waitForCaller(pace(opening(call)));
      } else if (!call) {
        ws.close();
      } else if (message.type === 'prompt') {
        clearTimeout(timer);
        if (message.last && message.voicePrompt?.trim()) heard(message.voicePrompt.trim()).catch((error) => console.error('Phone error:', error));
        else if (message.last) waitForCaller(0);
      } else if (message.type === 'interrupt') {
        call.cutShort(message.utteranceUntilInterrupt ?? '');
        waitForCaller(0);
      } else if (message.type === 'error') {
        console.error('Twilio says:', message.description);
      }
    });
    ws.on('error', (error) => console.error('Phone error:', error.message));
    ws.on('close', () => { clearTimeout(timer); clearTimeout(limit); turn += 1; call?.end(); });
  }

  return {
    server,
    handle,
    upgrade,
    minutesLeft: () => config.lineMinutes - usedMinutes(),
    open: () => config.anyHour || callingHoursOpen(now(), config.timezone),
    mayRing: (number) => config.allowed.includes(number),
    // Rings only numbers you listed in .env, so the program can never ring a stranger.
    async dial(call) {
      const fail = (message) => { call.end('Call could not start'); throw Object.assign(new Error(message), { status: 409 }); };
      call.phone = { direction: 'out', status: 'starting' };
      const to = call.customer.phone ?? config.testPhone;
      if (call.customer.phone && !config.allowed.includes(to)) fail('This number is not in ALLOWED_PHONES in .env');
      if (!E164.test(to ?? '')) fail('Add your own phone number as TEST_PHONE in .env first, like +919876543210');
      if (!this.open()) fail('Recovery calls are allowed only from 8 am to 7 pm. To test on your own phone now, set ALLOW_ANY_HOUR=yes in .env');
      try {
        const made = await api.calls.create({
          to, from: config.number, url: link('voice', call), timeLimit: MAX_CALL_SECONDS,
          statusCallback: link('status', call), statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
        });
        call.phone.sid = made.sid;
        if (call.phone.status === 'starting') call.phone.status = 'queued';
      } catch (error) {
        console.error('Twilio could not start the call:', error.code, error.message);
        fail(`Twilio could not start the call: ${error.message}`);
      }
    },
    async hangUp(call) {
      if (call.phone?.sid && !call.endedAt) await api.calls(call.phone.sid).update({ status: 'completed' });
    },
  };
}
