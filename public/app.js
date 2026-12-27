const PHONE = { ringing: 'The phone is ringing…', 'in-progress': 'Live phone call. The words appear here as people speak.' };

const state = { setup: null, calls: [], who: null, call: null, busy: false, saying: null, filter: 'all', report: null, startLang: 'en', run: null, checked: null, money: null, followUp: false };
const needsPerson = (c) => ['person', 'urgent'].includes(c.kind) && !c.followedUp;
const isLive = () => Boolean(state.call && !state.call.endedAt);
const ours = () => state.calls.filter((c) => c.source === 'team'); // not the visitors' calls
const lastCall = (customer) => ours().find((c) => c.customer.id === customer.id);
const promiseOf = (customer) => state.money.rows.find((r) => r.customer.id === customer.id);
const language = (code) => state.setup.languages.find((l) => l.code === (code ?? 'en'));
const spokenBy = (call) => call.log.filter((m) => m.who === 'agent');

const load = async () => { [state.calls, state.run, state.money] = await Promise.all([api('/api/calls'), api('/api/run'), api('/api/money')]); };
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
  state.busy = true; $('toast').hidden = true; draw();
  let ok = true;
  try { await job(); await load(); } catch (e) { ok = false; toast(e.message); }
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
const markDone = (id) => run(async () => {
  const c = await api(`/api/calls/${id}/done`, {});
  if (state.call?.id === id) state.call = c;
  if (state.report?.id === id) state.report = c;
});
function callRow(c, handle) {
  const who = c.source === 'team' ? c.customer.name : `Visitor as ${c.customer.name}`;
  return h('div', { className: 'row' }, face(c.customer.name),
    h('div', {}, h('strong', {}, who), h('small', {}, c.endedAt ? `${when(c.startedAt)}, ${clock(c.endedAt - c.startedAt)} long` : 'On a call now')),
    h('div', {}, chip(c), h('small', {}, c.plan ?? c.next)),
    h('div', { className: 'acts' }, handle && needsPerson(c) && button('Mark as handled', () => markDone(c.id), 'go'), link('Open', c.endedAt || c.auto || c.source !== 'team' ? `#report-${c.id}` : '#call')));
}

// ---- Pages ----
const STATE = { paid: ['Paid', 'agreed'], waiting: ['Waiting for the money', 'agreed'], missed: ['Did not come', 'person'], person: ['Did not come. A person should call', 'person'] };
function promiseRow(r) {
  const paid = r.payments.every((p) => p.paidAt);
  return h('div', { className: 'row' }, face(r.customer.name),
    h('div', {}, h('strong', {}, r.customer.name), h('span', { className: `chip ${STATE[r.state][1]}` }, STATE[r.state][0])),
    h('ul', { className: 'pays' }, r.payments.map((p) => h('li', { className: p.paidAt ? 'paid' : p.late ? 'late' : '' }, h('b', {}, money(p.amount)), ` on ${p.on}, ${p.paidAt ? 'paid' : p.late ? 'not received' : 'not due yet'}`))),
    h('div', { className: 'acts' }, r.state === 'missed' && button('Follow-up call', () => followUp(r), 'go'),
      r.state === 'waiting' && button('Move to the promised date', () => moveDate(r.callId)), !paid && h('a', { className: 'btn', href: r.pay, target: '_blank' }, 'Payment page')));
}
const moveDate = (callId) => run(async () => { state.money = await api('/api/date', { callId }); });
async function followUp(r) {
  const customer = state.setup.customers.find((c) => c.id === r.customer.id);
  if (!customer) { toast(`${r.customer.name} is not in the list any more.`); return; }
  await pick(customer, true);
}

function drawResults() {
  const { money: m, setup: { customers } } = state;
  const calls = ours(), waiting = calls.filter(needsPerson).sort((x, y) => (y.kind === 'urgent') - (x.kind === 'urgent'));
  $('headline').textContent = waiting.length ? `${plural(waiting.length, 'person needs', 'people need')} a call from your team` : calls.length ? 'Nobody is waiting for your team' : 'No calls yet';
  $('subline').textContent = calls.length ? `${plural(calls.length, 'call', 'calls')} made. ${plural(calls.reduce((n, c) => n + c.checkedCount, 0), 'reply', 'replies')} checked for fairness, ${calls.reduce((n, c) => n + c.blockedCount, 0)} blocked before being spoken.` : 'Results appear here after the first call.';
  $('moved').hidden = !m.moved; $('movedto').textContent = `Pretending today is ${m.today}, to show what happens on the promised date.`;
  const groups = { paid: ['Paid', 0], agreed: ['Promised', 0], person: ['With your team', 0], open: ['No agreement yet', 0] };
  for (const c of customers) {
    const p = promiseOf(c), k = lastCall(c)?.kind;
    const paid = p ? p.payments.filter((x) => x.paidAt).reduce((n, x) => n + x.amount, 0) : 0;
    const left = Math.max(0, c.amount - paid);
    groups.paid[1] += c.amount - left;
    groups[p && ['waiting', 'missed'].includes(p.state) ? 'agreed' : ['person', 'urgent'].includes(k) || p?.state === 'person' ? 'person' : 'open'][1] += left;
  }
  $('owed').textContent = money(customers.reduce((n, c) => n + c.amount, 0));
  const list = Object.entries(groups);
  $('bar').ariaLabel = list.map(([, [label, n]]) => `${label}: ${money(n)}`).join(', ');
  $('bar').replaceChildren(...list.filter(([, [, n]]) => n).map(([k, [, n]]) => { const i = h('i', { className: `s-${k}` }); i.style.flexGrow = n; return i; }));
  $('split').replaceChildren(...list.map(([k, [label, n]]) => h('div', {}, h('dt', {}, h('i', { className: `s-${k}` }), label), h('dd', {}, money(n)))));
  $('promisebox').hidden = !m.rows.length;
  const order = { missed: 0, person: 1, waiting: 2, paid: 3 };
  rowsInto($('promises'), [...m.rows].sort((x, y) => order[x.state] - order[y.state]), (r) => r.callId, promiseRow);
  const q = $('findcall').value.trim().toLowerCase();
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', b.dataset.filter === state.filter);
  const wanted = { all: () => true, person: needsPerson, agreed: (c) => c.kind === 'agreed', visitors: (c) => c.source !== 'team' }[state.filter];
  const found = state.calls.filter((c) => wanted(c) && `${c.customer.name} ${c.result}`.toLowerCase().includes(q)).sort((x, y) => needsPerson(y) - needsPerson(x));
  $('rows').replaceChildren(...(found.length ? found.map((c) => callRow(c, true)) : [state.calls.length ? none('No calls match', 'Try another word or show all calls.') : none('No calls yet', 'Finished calls are kept here.')]));
}

function drawRules() {
  const { limits: l } = state.setup;
  $('rulesline').textContent = rulesText(l);
}
const rulesText = (l) => `Up to ${plural(l.maxPayments, 'payment', 'payments')}, finished within ${l.maxDays} days. First payment at least ${money(l.minFirst)}${l.startLater ? ', or later if they have nothing today' : ', today'}.`;
function showRules(open) {
  $('rulesform').hidden = !open; $('rules').setAttribute('aria-expanded', open);
  if (!open) return;
  const { limits, complaints } = state.setup;
  for (const k of ['maxPayments', 'maxDays', 'minFirst']) $(k).value = limits[k];
  $('startLater').checked = limits.startLater;
  for (const k of ['name', 'phone', 'email']) $(`c-${k}`).value = complaints[k];
  showList(false);
}

function drawCustomers() {
  const { ownList, skipped } = state.setup;
  drawRules();
  $('listtitle').textContent = `${plural(state.setup.customers.length, 'person', 'people')}, ${money(state.setup.customers.reduce((n, c) => n + c.amount, 0))} late`;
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
function showList(open) { $('listpanel').hidden = !open; $('addlist').setAttribute('aria-expanded', open); if (open) showRules(false); }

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
  const missed = $('whoto').value === 'missed';
  const ready = customers.filter((c) => !missed || promiseOf(c)?.state === 'missed').sort((a, b) => b.daysLate - a.daysLate);
  $('runtitle').textContent = !r ? `${plural(ready.length, 'person', 'people')} ready to call`
    : active ? `${{ running: 'Calling', paused: 'Paused', stopped: 'Stopping' }[r.status]}: ${done} of ${items.length} done` : r.status === 'stopped' ? `Stopped after ${done} of ${items.length}` : `All ${items.length} done`;
  $('runsub').textContent = !r ? `${money(ready.reduce((n, c) => n + c.amount, 0))} in late payments. The agent calls everyone and writes down each result.`
    : `${r.mode === 'practice' ? 'Practice run with pretend customers' : 'Real phone calls'}, ${plural(r.atOnce, 'call', 'calls')} at a time`;
  $('setup').hidden = Boolean(r); $('progress').hidden = !r; $('runlist').hidden = Boolean(r);
  $('hold').hidden = !active || r.status === 'stopped'; $('hold').textContent = r?.status === 'paused' ? 'Continue' : 'Pause'; $('hold').className = r?.status === 'paused' ? 'go' : '';
  $('halt').hidden = !active || r.status === 'stopped'; $('download').hidden = !r || !done; $('newrun').hidden = !r || active;
  const ringable = ready.filter((c) => !c.notByPhone).length;
  $('runphone').disabled = state.busy || !phone || !ringable; $('runpractice').disabled = state.busy || !ready.length;
  $('runphonehint').textContent = !phone ? 'Needs your Twilio account first' : ringable ? `Rings ${plural(ringable, 'person', 'people')} you allowed. Twilio charges for each minute` : ready.length ? `Nobody can be rung now: ${ready[0].notByPhone}` : 'Nobody missed a promised payment';
  if (r) {
    $('runreason').textContent = r.status === 'stopped' && r.live ? 'No new calls will start. Calls in progress will finish.' : r.reason ?? '';
    const groups = { agreed: ['Agreed to pay', 0, 0], person: ['Needs a person', 0, 0], open: ['No agreement', 0, 0], left: ['Still to do', 0, 0] };
    for (const i of items) { const g = groups[outcome(i)]; g[1] += 1; g[2] += i.amount; }
    const list = Object.entries(groups);
    $('runbar').ariaLabel = list.map(([, [label, n]]) => `${label}: ${n}`).join(', ');
    $('runbar').replaceChildren(...list.filter(([, [, n]]) => n).map(([k, [, n]]) => { const i = h('i', { className: `s-${k}` }); i.style.flexGrow = n; return i; }));
    $('runsplit').replaceChildren(...list.map(([k, [label, n, sum]]) => h('div', {}, h('dt', {}, h('i', { className: `s-${k}` }), label), h('dd', {}, String(n)), h('small', {}, money(sum)))));
  }
  if (!r && !ready.length) { $('runrows').replaceChildren(none('Nobody to call', 'Nobody has missed a promised payment.')); return; }
  rowsInto($('runrows'), r ? items : ready.map((c) => ({ ...c, customerId: c.id, state: 'waiting', note: `${plural(c.daysLate, 'day', 'days')} late` })), (i) => i.customerId, runRow);
}
async function startRun(mode) {
  if (mode === 'phone' && !confirm(`Ring real phones now? ${$('runphonehint').textContent}.`)) return;
  await run(async () => { state.run = await api('/api/run', { mode, atOnce: Number($('atonce').value), onlyMissed: $('whoto').value === 'missed' }); });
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

const missedOf = (c) => promiseOf(c)?.payments.find((p) => p.late);
function drawCall() {
  const { who, call, busy, saying, setup } = state;
  const live = isLive(), phone = live && call.phone;
  $('face').textContent = who.name[0];
  $('title').textContent = live ? `On a call with ${who.name}` : call ? `Call with ${who.name} has ended` : `${state.followUp ? 'Follow-up call to' : 'Call'} ${who.name}`;
  tick();
  $('end').hidden = !live; $('end').disabled = busy;
  $('ready').hidden = Boolean(call); $('talk').hidden = !call; $('after').hidden = !call || live;
  $('brief').replaceChildren(...facts([['Late payment', `${money(who.amount)}, ${who.daysLate} days late`], ...(state.followUp && missedOf(who) ? [['Missed payment', `${money(missedOf(who).amount)}, promised for ${missedOf(who).on}`]] : []), ['Plans it may offer', rulesText(setup.limits)], ['Never does', 'Threaten, pressure, or offer anything else']]));
  $('byvoice').disabled = busy || !Voice.supported; $('bytext').disabled = busy; $('byphone').disabled = busy || !setup.phone || Boolean(who.phone && who.notByPhone);
  $('voicehint').textContent = Voice.supported ? "Free. Uses this computer's microphone" : 'Open this page in Chrome or Edge to use voice';
  $('phonehint').textContent = !setup.phone ? 'Needs your Twilio account first' : who.phone ? who.notByPhone ?? `Rings ${who.phone}` : 'Rings the number you saved';
  $('dock').hidden = !live || !Voice.on; $('onphone').hidden = !phone; $('composer').hidden = !live || Voice.on || Boolean(phone);
  if (phone) $('onphone').textContent = PHONE[phone.status] ?? 'Connecting the call…';
  $('play').textContent = `You are ${who.name}. Type what you say`;
  $('text').disabled = $('send').disabled = $('tovoice').disabled = busy; $('tovoice').hidden = !Voice.supported;
  $('quick').replaceChildren(...(live ? answersFor(call) : []).map((q) => Object.assign(button(q, () => say(q)), { disabled: busy })));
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
  $('r-sub').textContent = `${when(c.startedAt)}, ${clock((c.endedAt ?? Date.now()) - c.startedAt)} long, ${{ in: 'a visitor phoned the practice line', out: 'we phoned' }[c.phone?.direction] ?? { web: 'a visitor tried it on the web page' }[c.source] ?? { practice: 'practice run with a pretend customer' }[c.auto] ?? 'practice call'}`;
  $('r-done').hidden = !needsPerson(c);
  $('r-talk').replaceChildren(...c.log.map((m) => message(m, c.customer.name)));
  $('r-result').textContent = c.result; $('r-result').className = `big t-${c.kind}`;
  $('r-facts').replaceChildren(...facts([['Amount late', `${money(c.customer.amount)}, ${c.customer.daysLate} days`], ['Identity', c.verified ? 'Confirmed' : 'Not confirmed'], ['Language', language(c.lang).name], ['Payment plan', c.plan ?? 'None'], ['Next step', c.followedUp ? 'Handled by a person' : c.next], ...(replyTime(c) ? [['Usual reply time', replyTime(c)]] : [])]));
  $('r-score').textContent = stopped.length ? `${plural(spoken.length, 'reply was', 'replies were')} spoken. ${plural(stopped.length, 'unsafe reply was', 'unsafe replies were')} blocked first.` : `All ${spoken.length} replies passed every check.`;
  $('r-checks').replaceChildren(...state.setup.checks.map((k) => { const n = stopped.filter((m) => m.blocked.reasons.some((r) => r.label === k.label)).length; return h('li', {}, h('b', { className: n ? 'no' : '' }, n ? '!' : '✓'), k.label, h('span', {}, n ? `${n} blocked` : '')); }));
  $('r-blocked').replaceChildren(...stopped.map((m) => halted(m.blocked)));
}

function tick() {
  const { call, who } = state;
  if (!who) return;
  $('sub').textContent = call ? `${call.endedAt ? 'Lasted' : 'Time'} ${clock((call.endedAt ?? Date.now()) - call.startedAt)}` : `${money(who.amount)}, ${who.daysLate} days late`;
}

const PAGES = { list: drawCustomers, calls: drawRun, results: drawResults, call: drawCall, report: drawReport };
const PARENT = { report: 'results', call: 'list' };
function page() { const p = location.hash.slice(1).split('-')[0]; return PAGES[p] ? p : 'list'; }
function draw() {
  if (!state.setup) return;
  const now = page();
  for (const p of Object.keys(PAGES)) $(`v-${p}`).hidden = p !== now;
  for (const a of document.querySelectorAll('nav a')) if (a.hash === `#${now === 'call' && isLive() ? 'call' : PARENT[now] ?? now}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  const n = ours().filter(needsPerson).length;
  $('badge').hidden = !n; $('badge').textContent = n; $('livelink').hidden = !isLive();
  $('rundot').hidden = !runActive(); if (runActive()) $('rundot').textContent = state.run.items.filter((i) => ['waiting', 'calling'].includes(i.state)).length;
  PAGES[now]();
}
async function navigate() {
  if (page() === 'report') {
    const id = location.hash.slice('#report-'.length);
    if (state.report?.id !== id) { state.report = null; try { state.report = await api(`/api/calls/${id}`); } catch (e) { toast(e.message); location.hash = 'results'; return; } }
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
  const ok = await run(async () => { state.call = await api('/api/calls', { customerId: state.who.id, byPhone: how === 'phone', lang: state.startLang, followUp: state.followUp }); });
  if (ok) sayAloud(); else { Voice.stop(); draw(); }
}
async function finish() {
  Voice.stop();
  await run(async () => { if (isLive()) state.call = await api(`/api/calls/${state.call.id}/end`, {}); });
}
async function pick(c, follow = false) {
  if (isLive() && c.id !== state.who.id) { toast(`End the call with ${state.who.name} first.`); location.hash = 'call'; return; }
  if (!isLive()) { state.who = c; state.call = null; state.followUp = follow; state.startLang = c.lang ?? 'en'; }
  location.hash = 'call';
}
async function say(text) {
  if (!text.trim() || state.busy || !isLive()) return;
  $('text').value = ''; state.saying = text.trim();
  const ok = await run(async () => { state.call = await api(`/api/calls/${state.call.id}/say`, { text, live: Voice.on }); });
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
$('again').onclick = () => { state.call = null; state.followUp = false; draw(); };
$('done').onclick = () => markDone(state.call.id); $('r-done').onclick = () => markDone(state.report.id); $('r-print').onclick = () => print();
$('form').onsubmit = (e) => { e.preventDefault(); say($('text').value); };
$('find').oninput = $('status').onchange = drawCustomers; $('findcall').oninput = drawResults;
for (const b of document.querySelectorAll('[data-filter]')) b.onclick = () => { state.filter = b.dataset.filter; drawResults(); };
$('addlist').onclick = () => showList($('listpanel').hidden);
$('rules').onclick = () => showRules($('rulesform').hidden); $('today').onclick = () => moveDate(null); $('whoto').onchange = drawRun;
$('rulesform').onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    Object.assign(state.setup, await api('/api/settings', {
      limits: { maxPayments: Number($('maxPayments').value), maxDays: Number($('maxDays').value), minFirst: Number($('minFirst').value), startLater: $('startLater').checked },
      complaints: { name: $('c-name').value, phone: $('c-phone').value, email: $('c-email').value },
    }));
    showRules(false);
    toast('Saved. The next call uses these rules.');
  });
};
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
  // Payment pages and visitors can change the results too.
  if (state.setup && (state.setup.phone || runActive() || page() === 'results') && !state.busy && !document.hidden) {
    try {
      const [calls, auto, cash] = await Promise.all([api('/api/calls'), api('/api/run'), api('/api/money')]);
      const open = page() === 'report' && state.report && !state.report.endedAt ? await api(`/api/calls/${state.report.id}`) : null;
      const ended = runActive() && auto && !['running', 'paused'].includes(auto.status) && !auto.live;
      const people = ended && state.setup.phone ? await api('/api/customers') : null;
      const follow = isLive() && state.call.phone && state.call.id;
      const call = follow ? await api(`/api/calls/${follow}`) : null;
      // Someone may have pressed a button while we were asking.
      if (!state.busy) {
        const seen = JSON.stringify([calls, call, auto, open, cash]);
        const changed = seen !== state.seen;
        state.seen = seen; state.calls = calls; state.run = auto; state.money = cash;
        if (people) Object.assign(state.setup, people);
        if (open && state.report?.id === open.id) state.report = open;
        if (call) state.call = call;
        if (changed) draw();
      }
    } catch { /* the next look may work */ }
  }
  setTimeout(refresh, 1000);
}

(async () => {
  try {
    state.setup = await api('/api/setup'); await load();
  } catch (e) { toast(e.message); return; }
  state.who = state.setup.customers[0];
  for (const id of ['startlang', 'lang']) $(id).replaceChildren(...state.setup.languages.map((l) => h('option', { value: l.code }, l.code === 'en' ? l.name : `${l.own} (${l.name})`)));
  $('lender').textContent = state.setup.lender;
  $('mode').textContent = { groq: 'AI on (Groq)', claude: 'AI on (Claude)' }[state.setup.mode] ?? 'Simple mode, no AI'; $('mode').className = state.setup.mode === 'basic' ? 'off' : '';
  $('line').textContent = state.setup.phone ? 'Phone line on' : 'Phone line off'; $('line').className = state.setup.phone ? '' : 'off';
  await navigate(); refresh();
})();
