// Small pieces used by the team's screen and by the public pages.
const $ = (id) => document.getElementById(id);
// Everything from a call is added as text, never as HTML.
const h = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
const button = (text, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, text);
const link = (text, href, cls = 'btn') => h('a', { href, className: cls }, text);
const money = (n) => '₹' + n.toLocaleString('en-IN');
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const when = (t) => (new Date(t).toDateString() === new Date().toDateString() ? `Today, ${time(t)}` : `${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time(t)}`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const HANG_UP_AFTER = ['goodbye', 'stop', 'wrong_person', 'call_back'];
const DOCK = { speaking: 'Agent is speaking', listening: 'Listening to you', thinking: 'Agent is thinking', paused: 'Waiting for you', silent: 'Read the reply above' };

// Things to say next, depending on what the agent just asked.
const ANSWERS = {
  verify: ['Yes, speaking', 'Who is this?', "I'm at a wedding, call me tomorrow", 'No, wrong number'],
  today: ['My salary is late', 'I can pay 1500 today and the rest after the 5th', 'I can pay today', 'I already paid this!', 'I lost my job', 'Are you a robot?'],
  amount: ['1500', 'Nothing today', "I don't know", 'I want a real person'],
  when: ['After the 5th', 'In two weeks', "I don't know"],
  offered: ['Yes, that works', 'No, that is too much', 'I can only pay 1000 today', 'I lost my job'],
  agreed: ['No, thank you', 'Actually, I lost my job'],
  released: ['Thank you', 'Okay, bye'],
};
const answersFor = (call) => ANSWERS[call.stage === 'discuss' ? call.pending : call.stage] ?? ANSWERS.today;

const facts = (pairs) => pairs.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)));
function message(m, name) {
  const label = [m.who === 'customer' ? name : 'AI agent', m.at && time(m.at), m.ms > 50 && `replied in ${(m.ms / 1000).toFixed(1)} s`].filter(Boolean).join(', ');
  return h('div', { className: `msg ${m.who}` }, h('small', {}, label), h('p', { lang: m.lang ?? '' }, m.text),
    m.english && h('small', { className: 'en' }, `In English: ${m.english}`),
    m.heard !== undefined && h('small', { className: 'tip' }, m.heard ? `Customer cut in after “${m.heard}”` : 'Customer cut in at the start'),
    m.blocked && h('small', { className: 'swap' }, 'The first reply was blocked. This safe one was spoken.'),
    (m.warning || m.simple) && h('small', { className: 'tip' }, m.warning ?? 'The AI was too slow or busy, so a simple approved reply was used'));
}
const halted = (blocked) => h('div', { className: 'halt' }, h('strong', {}, 'Blocked, never spoken'), h('q', {}, blocked.text), blocked.reasons.map((r) => h('small', {}, `${r.label}: ${r.problem}`)));
// The usual time between the customer stopping and the agent's reply being ready.
function replyTime(call) {
  const list = call.log.filter((m) => m.who === 'agent' && m.ms > 50).map((m) => m.ms).sort((x, y) => x - y);
  return list.length ? `${(list[Math.floor(list.length / 2)] / 1000).toFixed(1)} seconds` : null;
}
