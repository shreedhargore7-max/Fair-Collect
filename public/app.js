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

const ANSWERS = {
  verify: ['Yes, speaking', 'Who is this?', 'No, wrong number'],
  discuss: ['I can pay today', 'My salary is late, I need time', 'I already paid this!', 'I lost my job', 'Are you a robot?', 'I want a real person'],
  offered: ['Yes, that works', 'No, that is too much', 'I lost my job', 'I want a real person'],
  agreed: ['No, thank you', 'Actually, I lost my job'],
  released: ['Thank you', 'Okay, bye'],
};
const HANG_UP_AFTER = ['goodbye', 'stop', 'wrong_person'];
const PHONE = { ringing: 'The phone is ringing…', 'in-progress': 'Live phone call. The words appear here as people speak.' };
const DOCK = { speaking: 'Agent is speaking', listening: 'Listening to you', thinking: 'Agent is thinking', paused: 'Waiting for you', silent: 'Read the reply above' };

const state = { setup: null, calls: [], who: null, call: null, busy: false, saying: null, filter: 'all', report: null, startLang: 'en', run: null, checked: null };
const needsPerson = (c) => ['person', 'urgent'].includes(c.kind) && !c.followedUp;
const isLive = () => Boolean(state.call && !state.call.endedAt);
const lastCall = (customer) => state.calls.find((c) => c.customer.id === customer.id);
const language = (code) => state.setup.languages.find((l) => l.code === (code ?? 'en'));
const spokenBy = (call) => call.log.filter((m) => m.who === 'agent');

async function api(path, data) {
  let r;
  try { r = await fetch(path, data ? { method: 'POST', body: JSON.stringify(data) } : undefined); } catch { throw new Error('Cannot reach the agent. Is the program running?'); }
  const out = await r.json();
  if (!r.ok) throw new Error(out.error);
  return out;
}
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000); }

// One action at a time; errors show as a message at the bottom.
async function run(job) {
  if (state.busy) return false;
  state.busy = true; draw();
  let ok = true;
  try { await job(); state.calls = await api('/api/calls'); state.run = await api('/api/run'); } catch (e) { ok = false; toast(e.message); }
  state.busy = false; state.saying = null; draw();
  if (isLive() && !Voice.on && !$('composer').hidden) $('text').focus({ preventScroll: true });
  return ok;
}

// ---- Shared pieces ----
const face = (name) => h('i', { className: 'face' }, name[0]);
const chip = (c) => (!c ? h('span', { className: 'chip' }, 'Not called yet')
  : c.followedUp ? h('span', { className: 'chip' }, 'Handled by a person') : h('span', { className: `chip ${c.kind}` }, c.result));
// Redraws only the rows that changed, so a click or a reader never loses its place.
function rowsInto(box, items, id, make) {
  const old = new Map([...box.children].map((e) => [e.dataset.id, e]));
  const rows = items.map((item) => {
    const row = make(item);
    row.dataset.id = id(item);
    const kept = old.get(row.dataset.id);
    return kept?.isEqualNode(row) ? kept : row;
  });
  if (rows.length !== box.children.length || rows.some((r, i) => box.children[i] !== r)) box.replaceChildren(...rows);
}
const none = (title, text) => h('div', { className: 'none' }, h('strong', {}, title), h('p', {}, text));
const facts = (pairs) => pairs.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)));
function message(m, name) {
  const label = [m.who === 'customer' ? name : 'AI agent', m.at && time(m.at), m.ms > 50 && `replied in ${(m.ms / 1000).toFixed(1)} s`].filter(Boolean).join(', ');
  return h('div', { className: `msg ${m.who}` }, h('small', {}, label), h('p', { lang: m.lang ?? '' }, m.text),
    m.english && h('small', { className: 'en' }, `In English: ${m.english}`),
    m.heard !== undefined && h('small', { className: 'tip' }, m.heard ? `Customer cut in after “${m.heard}”` : 'Customer cut in at the start'),
    m.blocked && h('small', { className: 'swap' }, 'The first reply was blocked. This safe one was spoken.'),
    m.warning && h('small', { className: 'tip' }, m.warning));
}
const halted = (blocked) => h('div', { className: 'halt' }, h('strong', {}, 'Blocked, never spoken'), h('q', {}, blocked.text), blocked.reasons.map((r) => h('small', {}, `${r.label}: ${r.problem}`)));
const markDone = (id) => run(async () => {
  const c = await api(`/api/calls/${id}/done`, {});
  if (state.call?.id === id) state.call = c;
  if (state.report?.id === id) state.report = c;
});
function callRow(c, handle) {
  return h('div', { className: 'row' }, face(c.customer.name),
    h('div', {}, h('strong', {}, c.customer.name), h('small', {}, c.endedAt ? `${when(c.startedAt)}, ${clock(c.endedAt - c.startedAt)} long` : 'On a call now')),
    h('div', {}, chip(c), h('small', {}, c.plan ?? c.next)),
    h('div', { className: 'acts' }, handle && needsPerson(c) && button('Mark as handled', () => markDone(c.id), 'go'), link('Open', c.endedAt || c.auto ? `#report-${c.id}` : '#call')));
}

// ---- Pages ----
function drawHome() {
  const { calls, setup: { customers } } = state;
  const waiting = calls.filter(needsPerson).sort((a, b) => (b.kind === 'urgent') - (a.kind === 'urgent'));
  $('headline').textContent = waiting.length ? `${plural(waiting.length, 'person needs', 'people need')} a call from your team` : calls.length ? 'Nobody is waiting for your team' : 'Ready for your first call';
  $('subline').textContent = `${plural(customers.length, 'customer has', 'customers have')} a late payment. ${plural(calls.length, 'call', 'calls')} made so far.`;
  const groups = { agreed: ['Agreed to pay', 0], person: ['With your team', 0], open: ['No agreement yet', 0] };
  for (const c of customers) { const k = lastCall(c)?.kind; groups[k === 'agreed' ? 'agreed' : ['person', 'urgent'].includes(k) ? 'person' : 'open'][1] += c.amount; }
  $('owed').textContent = money(customers.reduce((n, c) => n + c.amount, 0));
  const list = Object.entries(groups);
  $('bar').ariaLabel = list.map(([, [label, n]]) => `${label}: ${money(n)}`).join(', ');
  $('bar').replaceChildren(...list.filter(([, [, n]]) => n).map(([k, [, n]]) => { const i = h('i', { className: `s-${k}` }); i.style.flexGrow = n; return i; }));
  $('split').replaceChildren(...list.map(([k, [label, n]]) => h('div', {}, h('dt', {}, h('i', { className: `s-${k}` }), label), h('dd', {}, money(n)))));
  $('waiting').replaceChildren(...(waiting.length ? waiting.map((c) => callRow(c, true)) : [none('All clear', 'People who lost a job, dispute a payment or ask for a person appear here.')]));
  $('checked').textContent = calls.reduce((n, c) => n + c.checkedCount, 0);
  $('stopped').textContent = calls.reduce((n, c) => n + c.blockedCount, 0);
  const bad = calls.find((c) => c.blockedCount);
  $('lastblocked').replaceChildren(...(bad ? [h('li', {}, 'Latest: ', link(`see what was blocked in ${bad.customer.name}'s call`, bad.endedAt ? `#report-${bad.id}` : '#call', ''))] : []));
  $('latest').replaceChildren(...(calls.length ? calls.slice(0, 5).map((c) => callRow(c)) : [none('No calls yet', 'Choose a customer to hear the agent.')]));
}

function drawCustomers() {
  const { ownList, skipped } = state.setup;
  $('listname').textContent = ownList ? 'From the list you added' : 'Made-up customers for practice. Add your own list to replace them.';
  $('oldlist').hidden = !ownList;
  $('leftout').hidden = !skipped.length; $('leftout').querySelector('summary').textContent = `Left out (${skipped.length})`;
  $('leftrows').replaceChildren(...skipped.map(listRow));
  const q = $('find').value.trim().toLowerCase(), want = $('status').value;
  const group = (c) => (!c ? 'new' : c.kind === 'urgent' ? 'person' : c.kind === 'open' ? 'closed' : c.kind);
  const list = state.setup.customers.filter((c) => c.name.toLowerCase().includes(q) && (!want || group(lastCall(c)) === want));
  if (!list.length) { $('people').replaceChildren(none('No customers match', 'Try another name or show everyone.')); return; }
  rowsInto($('people'), list, (c) => c.id, (c) => h('div', { className: 'row' }, face(c.name),
    h('div', {}, h('strong', {}, c.name), h('small', {}, `${money(c.amount)}, ${c.daysLate} days late`)),
    h('div', {}, chip(lastCall(c)), lastCall(c) && h('small', {}, when(lastCall(c).startedAt))),
    h('div', { className: 'acts' }, button(`Call ${c.name}`, () => pick(c)))));
}

// ---- The customer's own list ----
const FIELD_NAMES = { name: 'Name', amount: 'Late amount', due: 'Due date', days: 'Days late', phone: 'Phone', lang: 'Language', status: 'Status', stop: 'Do not call' };
const EXAMPLE = `Customer Name,Mobile,EMI Amount,Days Late,Language,Status
Ravi Kumar,+1 415 555 0101,4500,12,English,Unpaid
Sunita Patil,+1 415 555 0102,7200,20,Marathi,Unpaid
Karthik Raja,+1 415 555 0103,2800,6,Tamil,Unpaid
Lakshmi Reddy,+1 415 555 0104,5100,15,Telugu,Unpaid
Imran Shaikh,+1 415 555 0105,3600,9,Hindi,Unpaid
Deepa Gowda,+1 415 555 0106,6400,18,Kannada,Unpaid
Anil Nair,+1 415 555 0107,3900,11,Malayalam,Unpaid
Priya Shah,+1 415 555 0108,2500,4,English,Unpaid
Meena Joshi,+1 415 555 0109,4100,8,Hindi,Paid
George Thomas,+1 415 555 0110,,7,English,Unpaid`;
function listRow(c) {
  const about = [c.amount !== null && money(c.amount), c.daysLate !== null && (c.daysLate > 0 ? `${plural(c.daysLate, 'day', 'days')} late` : 'not late yet')].filter(Boolean).join(', ');
  return h('div', { className: 'row' }, face(c.name || '?'), h('div', {}, h('strong', {}, c.name || `Row ${c.row}`), h('small', {}, about)),
    h('div', {}, h('span', { className: `chip ${c.skip ? '' : 'agreed'}` }, c.skip ?? 'Will be called'), h('small', {}, [language(c.lang).name, c.phone ?? 'no valid phone'].join(', '))));
}
async function readChosen() {
  const file = $('file').files[0];
  if (!file) { if (!$('paste').value.trim()) throw new Error('Choose a file or paste your rows first.'); return { text: $('paste').value }; }
  if (!/\.xlsx$/i.test(file.name)) return { text: await file.text() };
  if (file.size > 4_000_000) throw new Error('This file is too big. The limit is 4 MB.');
  const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
  return { file: url.split(',')[1] };
}
async function checkList(columns) {
  await run(async () => {
    const input = columns ? { ...state.checked.input, columns } : await readChosen();
    state.checked = { input, ...(await api('/api/list/check', input)) };
  });
  drawChecked();
}
function drawChecked() {
  const c = state.checked;
  $('checkedlist').hidden = !c;
  if (!c) return;
  const good = c.customers.filter((x) => !x.skip), out = c.customers.length - good.length;
  $('found').textContent = c.missing.length ? `Choose the column for: ${c.missing.map((f) => (f === 'days' ? 'due date or days late' : FIELD_NAMES[f].toLowerCase())).join(', ')}`
    : `${plural(good.length, 'person', 'people')} to call, ${money(good.reduce((n, x) => n + x.amount, 0))} late${out ? `. ${out} left out` : ''}`;
  $('mapping').replaceChildren(...Object.entries(FIELD_NAMES).map(([field, label]) => {
    const pick = h('select', { onchange: () => checkList({ ...c.columns, [field]: Number(pick.value) }) }, h('option', { value: -1 }, 'Not in my list'), c.header.map((t, i) => h('option', { value: i }, t)));
    pick.value = c.columns[field] ?? -1;
    return h('label', {}, label, pick);
  }));
  $('rowsfound').hidden = Boolean(c.missing.length); $('rowsfound').replaceChildren(...c.customers.map(listRow));
  $('uselist').disabled = !good.length;
}
function newPeople(people) {
  Object.assign(state.setup, people);
  if (!isLive()) { [state.who] = people.customers; state.call = null; }
  state.checked = null; $('file').value = ''; $('paste').value = ''; showList(false); drawChecked();
}
function showList(open) { $('listpanel').hidden = !open; $('addlist').setAttribute('aria-expanded', open); }

// ---- Automatic calls ----
const runActive = () => Boolean(state.run && (state.run.live || ['running', 'paused'].includes(state.run.status)));
function outcome(item) {
  const c = state.calls.find((x) => x.id === item.callId);
  if (item.state !== 'done' || !c) return item.state === 'waiting' || item.state === 'calling' ? 'left' : 'open';
  return c.kind === 'agreed' ? 'agreed' : ['person', 'urgent'].includes(c.kind) ? 'person' : 'open';
}
function runRow(item) {
  const c = state.calls.find((x) => x.id === item.callId);
  const mark = item.state === 'waiting' ? h('span', { className: 'chip' }, state.run?.status === 'stopped' ? 'Not called' : 'Waiting')
    : item.state === 'calling' ? h('span', { className: 'chip live' }, 'On a call now')
      : item.state === 'done' && c ? chip(c) : h('span', { className: 'chip' }, item.state === 'skipped' ? 'Left out' : 'Call failed');
  const line = item.state === 'calling' && c ? `${c.last.who === 'agent' ? 'Agent' : item.name}: ${c.last.english ?? c.last.text}` : item.note ?? c?.plan ?? c?.next ?? '';
  return h('div', { className: 'row' }, face(item.name), h('div', {}, h('strong', {}, item.name), h('small', {}, `${money(item.amount)}, ${language(item.lang).name}`)),
    h('div', {}, mark, h('small', { className: item.state === 'calling' ? 'saying' : '' }, line)), h('div', { className: 'acts' }, c && link('Open', `#report-${c.id}`)));
}
function drawRun() {
  const { run: r, setup: { customers, phone } } = state;
  const active = runActive(), items = r?.items ?? [];
  const done = items.filter((i) => !['waiting', 'calling'].includes(i.state)).length;
  const ready = [...customers].sort((a, b) => b.daysLate - a.daysLate);
  $('runtitle').textContent = !r ? `${plural(ready.length, 'person', 'people')} ready to call`
    : active ? `${{ running: 'Calling', paused: 'Paused', stopped: 'Stopping' }[r.status]}: ${done} of ${items.length} done` : r.status === 'stopped' ? `Stopped after ${done} of ${items.length}` : `All ${items.length} done`;
  $('runsub').textContent = !r ? `${money(ready.reduce((n, c) => n + c.amount, 0))} in late payments. The agent calls everyone and writes down each result.`
    : `${r.mode === 'practice' ? 'Practice run with pretend customers' : 'Real phone calls'}, ${plural(r.atOnce, 'call', 'calls')} at a time`;
  $('setup').hidden = Boolean(r); $('progress').hidden = !r; $('runlist').hidden = Boolean(r);
  $('hold').hidden = !active || r.status === 'stopped'; $('hold').textContent = r?.status === 'paused' ? 'Continue' : 'Pause'; $('hold').className = r?.status === 'paused' ? 'go' : '';
  $('halt').hidden = !active || r.status === 'stopped'; $('download').hidden = !r || !done; $('newrun').hidden = !r || active;
  const ringable = customers.filter((c) => !c.notByPhone).length;
  $('runphone').disabled = state.busy || !phone || !ringable; $('runpractice').disabled = state.busy;
  $('runphonehint').textContent = !phone ? 'Needs your Twilio account first' : ringable ? `Rings ${plural(ringable, 'person', 'people')} you allowed. Twilio charges for each minute` : `Nobody can be rung now: ${customers[0].notByPhone}`;
  if (r) {
    $('runreason').textContent = r.status === 'stopped' && r.live ? 'No new calls will start. Calls in progress will finish.' : r.reason ?? '';
    const groups = { agreed: ['Agreed to pay', 0, 0], person: ['Needs a person', 0, 0], open: ['No agreement', 0, 0], left: ['Still to do', 0, 0] };
    for (const i of items) { const g = groups[outcome(i)]; g[1] += 1; g[2] += i.amount; }
    const list = Object.entries(groups);
    $('runbar').ariaLabel = list.map(([, [label, n]]) => `${label}: ${n}`).join(', ');
    $('runbar').replaceChildren(...list.filter(([, [, n]]) => n).map(([k, [, n]]) => { const i = h('i', { className: `s-${k}` }); i.style.flexGrow = n; return i; }));
    $('runsplit').replaceChildren(...list.map(([k, [label, n, sum]]) => h('div', {}, h('dt', {}, h('i', { className: `s-${k}` }), label), h('dd', {}, String(n)), h('small', {}, money(sum)))));
  }
  rowsInto($('runrows'), r ? items : ready.map((c) => ({ ...c, customerId: c.id, state: 'waiting', note: `${plural(c.daysLate, 'day', 'days')} late` })), (i) => i.customerId, runRow);
}
async function startRun(mode) {
  if (mode === 'phone' && !confirm(`Ring ${state.setup.customers.filter((c) => !c.notByPhone).length} real phones now?`)) return;
  await run(async () => { state.run = await api('/api/run', { mode, atOnce: Number($('atonce').value) }); });
}
function downloadResults() {
  // A cell that starts like a formula could run in Excel, so it is marked as text.
  const cell = (v) => { const t = String(v ?? ''); return `"${(/^[=@+\-\t]/.test(t) && !/^\+\d+$/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
  const rows = state.run.items.map((i) => {
    const c = state.calls.find((x) => x.id === i.callId), who = c?.customer ?? state.setup.customers.find((x) => x.id === i.customerId);
    return [i.name, who?.phone, i.amount, who?.daysLate, language(c?.lang ?? i.lang).name, c && i.state !== 'failed' ? c.result : i.note ?? 'Not called', c?.plan, c?.next, c ? new Date(c.startedAt).toLocaleString() : '', state.run.mode === 'practice' ? 'Practice' : 'Real call'];
  });
  const text = [['Name', 'Phone', 'Late amount', 'Days late', 'Language', 'Result', 'Payment plan', 'Next step', 'Called at', 'Type'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const a = h('a', { href: URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv' })), download: `call-results-${new Date().toISOString().slice(0, 10)}.csv` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function drawHistory() {
  const q = $('findcall').value.trim().toLowerCase();
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === state.filter);
  const list = state.calls.filter((c) => (state.filter === 'all' || (state.filter === 'person' ? needsPerson(c) : c.kind === 'agreed')) && `${c.customer.name} ${c.result}`.toLowerCase().includes(q));
  $('rows').replaceChildren(...(list.length ? list.map((c) => callRow(c, true)) : [state.calls.length ? none('No calls match', 'Try another word or show all calls.') : none('No calls yet', 'Finished calls are kept here.')]));
}

function drawCall() {
  const { who, call, busy, saying, setup } = state;
  const live = isLive(), phone = live && call.phone;
  $('face').textContent = who.name[0];
  $('title').textContent = live ? `On a call with ${who.name}` : call ? `Call with ${who.name} has ended` : `Call ${who.name}`;
  tick();
  $('end').hidden = !live; $('end').disabled = busy;
  $('ready').hidden = Boolean(call); $('talk').hidden = !call; $('after').hidden = !call || live;
  $('brief').replaceChildren(...facts([['Late payment', `${money(who.amount)}, ${who.daysLate} days late`], ['First offer', who.plans[0]], ['Second offer', who.plans[1].replace(/^./, (c) => c.toUpperCase())], ['Never does', 'Threaten, pressure, or offer anything else']]));
  $('byvoice').disabled = busy || !Voice.supported; $('bytext').disabled = busy; $('byphone').disabled = busy || !setup.phone || Boolean(who.phone && who.notByPhone);
  $('voicehint').textContent = Voice.supported ? "Free. Uses this computer's microphone" : 'Open this page in Chrome or Edge to use voice';
  $('phonehint').textContent = !setup.phone ? 'Needs your Twilio account first' : who.phone ? who.notByPhone ?? `Rings ${who.phone}` : 'Rings the number you saved';
  $('dock').hidden = !live || !Voice.on; $('onphone').hidden = !phone; $('composer').hidden = !live || Voice.on || Boolean(phone);
  if (phone) $('onphone').textContent = PHONE[phone.status] ?? 'Connecting the call…';
  $('play').textContent = `You are ${who.name}. Type what you say`;
  $('text').disabled = $('send').disabled = $('tovoice').disabled = busy; $('tovoice').hidden = !Voice.supported;
  $('quick').replaceChildren(...(live ? ANSWERS[call.stage] : []).map((q) => Object.assign(button(q, () => say(q)), { disabled: busy })));
  $('done').hidden = !call || !needsPerson(call); $('report').href = call ? `#report-${call.id}` : '#call';
  if (call) {
    const talk = $('talk');
    talk.replaceChildren(...call.log.map((m) => message(m, who.name)), ...(saying ? [message({ who: 'customer', text: saying }, who.name), h('p', { className: 'thinking' }, 'Agent is thinking…')] : []));
    talk.scrollTop = talk.scrollHeight;
  }
  $('result').textContent = call?.result ?? 'Not started'; $('result').className = `big t-${call?.kind ?? ''}`;
  $('lang').value = $('startlang').value = call?.lang ?? state.startLang; $('spoke').textContent = language(call?.lang ?? state.startLang).name;
  $('scripted').hidden = !call || call.lang === 'en'; $('scripted').textContent = call ? `In ${language(call.lang).name}, the agent speaks only approved sentences.` : '';
  $('identity').textContent = call?.verified ? 'Confirmed' : 'Not confirmed'; $('plan').textContent = call?.plan ?? 'None yet'; $('next').textContent = call?.next ?? 'Start the call';
  const spoken = call ? spokenBy(call) : [];
  $('score').textContent = call ? `${plural(spoken.length, 'reply', 'replies')} checked, ${call.blockedCount} blocked` : 'Every reply must pass these before it is spoken.';
  $('checks').replaceChildren(...setup.checks.map((c) => h('li', {}, h('b', {}, call ? '✓' : '–'), c.label)));
  const bad = spoken.findLast((m) => m.blocked)?.blocked;
  $('blocked').replaceChildren(...(bad ? [halted(bad)] : []));
}

function drawReport() {
  const c = state.report;
  if (!c) return;
  const spoken = spokenBy(c), stopped = spoken.filter((m) => m.blocked);
  $('r-title').textContent = `Call with ${c.customer.name}`;
  $('r-sub').textContent = `${when(c.startedAt)}, ${clock((c.endedAt ?? Date.now()) - c.startedAt)} long, ${{ in: 'customer phoned us', out: 'we phoned' }[c.phone?.direction] ?? { practice: 'practice run with a pretend customer' }[c.auto] ?? 'practice call'}`;
  $('r-done').hidden = !needsPerson(c);
  $('r-talk').replaceChildren(...c.log.map((m) => message(m, c.customer.name)));
  $('r-result').textContent = c.result; $('r-result').className = `big t-${c.kind}`;
  $('r-facts').replaceChildren(...facts([['Amount late', `${money(c.customer.amount)}, ${c.customer.daysLate} days`], ['Identity', c.verified ? 'Confirmed' : 'Not confirmed'], ['Language', language(c.lang).name], ['Payment plan', c.plan ?? 'None'], ['Next step', c.followedUp ? 'Handled by a person' : c.next]]));
  $('r-score').textContent = stopped.length ? `${plural(spoken.length, 'reply was', 'replies were')} spoken. ${plural(stopped.length, 'unsafe reply was', 'unsafe replies were')} blocked first.` : `All ${spoken.length} replies passed every check.`;
  $('r-checks').replaceChildren(...state.setup.checks.map((k) => { const n = stopped.filter((m) => m.blocked.reasons.some((r) => r.label === k.label)).length; return h('li', {}, h('b', { className: n ? 'no' : '' }, n ? '!' : '✓'), k.label, h('span', {}, n ? `${n} blocked` : '')); }));
  $('r-blocked').replaceChildren(...stopped.map((m) => halted(m.blocked)));
}

function tick() {
  const { call, who } = state;
  if (!who) return;
  $('sub').textContent = call ? `${call.endedAt ? 'Lasted' : 'Time'} ${clock((call.endedAt ?? Date.now()) - call.startedAt)}` : `${money(who.amount)}, ${who.daysLate} days late`;
}

const PAGES = { home: drawHome, customers: drawCustomers, run: drawRun, call: drawCall, calls: drawHistory, report: drawReport };
function page() { const p = location.hash.slice(1).split('-')[0]; return PAGES[p] ? p : 'home'; }
function draw() {
  if (!state.setup) return;
  const now = page();
  for (const p of Object.keys(PAGES)) $(`v-${p}`).hidden = p !== now;
  for (const a of document.querySelectorAll('nav a')) if (a.hash === `#${now === 'report' ? 'calls' : now}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  const n = state.calls.filter(needsPerson).length;
  $('badge').hidden = !n; $('badge').textContent = n; $('livedot').hidden = !isLive();
  $('rundot').hidden = !runActive(); if (runActive()) $('rundot').textContent = state.run.items.filter((i) => ['waiting', 'calling'].includes(i.state)).length;
  PAGES[now]();
}
async function navigate() {
  if (page() === 'report') {
    const id = location.hash.slice('#report-'.length);
    if (state.report?.id !== id) { state.report = null; try { state.report = await api(`/api/calls/${id}`); } catch (e) { toast(e.message); location.hash = 'calls'; return; } }
  }
  draw(); scrollTo(0, 0); $('main').focus({ preventScroll: true });
}

// ---- Calling ----
const hooks = {
  lang: () => language(state.call?.lang ?? state.startLang),
  novoice: () => toast(`This browser has no ${language(state.call.lang).name} voice, so read the reply on the screen. To hear it, open this page in Microsoft Edge.`),
  interim: (text) => { $('interim').textContent = text; },
  state: (s) => { $('orb').dataset.s = s; $('dockstate').textContent = DOCK[s]; $('cut').textContent = ['paused', 'silent'].includes(s) ? 'Speak now' : 'Cut in'; $('cut').disabled = !['speaking', 'paused', 'silent'].includes(s); $('cut').dataset.s = s; },
  said: (text) => say(text),
  failed: (why) => { toast(why); draw(); $('text').focus(); },
};
function sayAloud() {
  if (!Voice.on || !isLive()) return;
  const last = spokenBy(state.call).at(-1);
  Voice.speak(last.text, HANG_UP_AFTER.includes(last.move) ? () => finish() : undefined);
}
const useVoice = () => { Voice.start(hooks); draw(); sayAloud(); };
const useText = () => { Voice.stop(); draw(); $('text').focus(); };
async function start(how) {
  // Wake the voice while we still have the click, as browsers require.
  if (how === 'voice') Voice.start(hooks); else Voice.stop();
  const ok = await run(async () => { state.call = await api('/api/calls', { customerId: state.who.id, byPhone: how === 'phone', lang: state.startLang }); });
  if (ok) sayAloud(); else { Voice.stop(); draw(); }
}
async function finish() {
  Voice.stop();
  await run(async () => { if (isLive()) state.call = await api(`/api/calls/${state.call.id}/end`, {}); });
}
async function pick(c) {
  if (isLive() && c.id !== state.who.id) { toast(`End the call with ${state.who.name} first.`); location.hash = 'call'; return; }
  if (!isLive()) { state.who = c; state.call = null; state.startLang = c.lang ?? 'en'; }
  location.hash = 'call';
}
async function say(text) {
  if (!text.trim() || state.busy || !isLive()) return;
  $('text').value = ''; state.saying = text.trim();
  const ok = await run(async () => { state.call = await api(`/api/calls/${state.call.id}/say`, { text }); });
  if (ok) sayAloud(); else if (Voice.on) Voice.resume();
}
$('cut').onclick = async () => {
  if (['paused', 'silent'].includes($('cut').dataset.s)) { Voice.resume(); return; }
  const id = state.call.id, text = Voice.cut();
  try { const c = await api(`/api/calls/${id}/cut`, { text }); if (!state.busy && state.call.id === id) { state.call = c; draw(); } } catch (e) { toast(e.message); }
};
$('startlang').onchange = () => { state.startLang = $('startlang').value; draw(); };
$('lang').onchange = async () => {
  const lang = $('lang').value;
  if (await run(async () => { state.call = await api(`/api/calls/${state.call.id}/lang`, { lang }); }) && Voice.on) Voice.resume();
};
$('byvoice').onclick = () => start('voice'); $('bytext').onclick = () => start('text'); $('byphone').onclick = () => start('phone');
$('tovoice').onclick = useVoice; $('totext').onclick = useText; $('end').onclick = finish;
$('again').onclick = () => { state.call = null; draw(); };
$('done').onclick = () => markDone(state.call.id); $('r-done').onclick = () => markDone(state.report.id); $('r-print').onclick = () => print();
$('form').onsubmit = (e) => { e.preventDefault(); say($('text').value); };
$('find').oninput = $('status').onchange = drawCustomers; $('findcall').oninput = drawHistory;
for (const b of document.querySelectorAll('[data-filter]')) b.onclick = () => { state.filter = b.dataset.filter; drawHistory(); };
$('addlist').onclick = () => showList($('listpanel').hidden);
$('check').onclick = () => checkList(); $('file').onchange = () => $('file').files[0] && checkList();
$('example').onclick = () => { $('file').value = ''; $('paste').value = EXAMPLE; checkList(); };
$('uselist').onclick = () => run(async () => { newPeople(await api('/api/list', state.checked.input)); });
$('oldlist').onclick = () => run(async () => newPeople(await api('/api/list/practice', {})));
$('runpractice').onclick = () => startRun('practice'); $('runphone').onclick = () => startRun('phone');
$('hold').onclick = () => run(async () => { await api(`/api/run/${state.run.status === 'paused' ? 'resume' : 'pause'}`, {}); });
$('halt').onclick = () => run(async () => { await api('/api/run/stop', {}); });
$('download').onclick = downloadResults; $('newrun').onclick = () => run(async () => { await api('/api/run/clear', {}); });
$('skip').onclick = (e) => { e.preventDefault(); $('main').focus(); };
addEventListener('hashchange', navigate); addEventListener('pagehide', () => Voice.stop());
setInterval(() => { if (isLive()) tick(); }, 1000);

// Phone calls and automatic calls change by themselves, so keep looking while they can.
async function refresh() {
  if ((state.setup?.phone || runActive()) && !state.busy && !document.hidden) {
    try {
      const calls = await api('/api/calls'), auto = await api('/api/run');
      const open = page() === 'report' && state.report && !state.report.endedAt ? await api(`/api/calls/${state.report.id}`) : null;
      const ended = runActive() && auto && !['running', 'paused'].includes(auto.status) && !auto.live;
      const people = ended && state.setup.phone ? await api('/api/customers') : null;
      const incoming = calls.find((c) => c.phone?.direction === 'in' && !c.endedAt);
      const follow = isLive() ? state.call.phone && state.call.id : incoming && incoming.id !== state.call?.id ? incoming.id : null;
      const call = follow ? await api(`/api/calls/${follow}`) : null;
      // Someone may have pressed a button while we were asking.
      if (!state.busy) {
        const seen = JSON.stringify([calls, call, auto, open]);
        const changed = seen !== state.seen;
        if (call && call.id !== state.call?.id) location.hash = 'call';
        state.seen = seen; state.calls = calls; state.run = auto;
        if (people) Object.assign(state.setup, people);
        if (open && state.report?.id === open.id) state.report = open;
        if (call) { state.call = call; state.who = state.setup.customers.find((c) => c.id === call.customer.id) ?? { ...call.customer, plans: ['', ''] }; }
        if (changed) draw();
      }
    } catch { /* the next look may work */ }
  }
  setTimeout(refresh, 1000);
}

(async () => {
  try {
    state.setup = await api('/api/setup'); state.calls = await api('/api/calls'); state.run = await api('/api/run');
  } catch (e) { toast(e.message); return; }
  state.who = state.setup.customers[0];
  for (const id of ['startlang', 'lang']) $(id).replaceChildren(...state.setup.languages.map((l) => h('option', { value: l.code }, l.code === 'en' ? l.name : `${l.own} (${l.name})`)));
  $('lender').textContent = state.setup.lender;
  $('mode').textContent = { groq: 'AI on (Groq)', claude: 'AI on (Claude)' }[state.setup.mode] ?? 'Simple mode, no AI'; $('mode').className = state.setup.mode === 'basic' ? 'off' : '';
  $('line').textContent = state.setup.phone ? 'Phone line on' : 'Phone line off'; $('line').className = state.setup.phone ? '' : 'off';
  await navigate(); refresh();
})();
