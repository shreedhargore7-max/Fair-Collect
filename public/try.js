// The public page where anyone can talk to the agent and see the fairness report.
let setup = null, call = null, busy = false, saying = null;
const live = () => Boolean(call && !call.endedAt);
const mainLang = () => setup.languages.find((l) => l.code === call?.lang) ?? setup.languages.find((l) => l.code === $('lang').value);
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000); }
async function api(path, data) {
  let r;
  try { r = await fetch(path, data ? { method: 'POST', body: JSON.stringify(data) } : undefined); } catch { throw new Error('Cannot reach the agent. Check your internet and try again.'); }
  const out = await r.json();
  if (!r.ok) throw new Error(out.error);
  return out;
}
async function act(path, data) {
  if (busy) return false;
  busy = true; $('toast').hidden = true; draw();
  let ok = true;
  try { call = await api(path, data); } catch (e) { ok = false; toast(e.message); }
  busy = false; saying = null; draw();
  return ok;
}

function draw() {
  $('start').hidden = Boolean(call); $('visit').hidden = !call;
  for (const id of ['byvoice', 'bytext']) $(id).disabled = busy || (id === 'byvoice' && !Voice.supported);
  if (!call) return;
  const { name, amount, daysLate } = call.customer, on = live(), web = call.by === 'web';
  $('title').textContent = on ? `You are ${name}, ${money(amount)} late` : 'Your call and its fairness report';
  $('mycode').textContent = call.code;
  $('end').hidden = !on || !web; $('dock').hidden = !on || !web || !Voice.on; $('composer').hidden = !on || !web || Voice.on; $('after').hidden = on && web;
  $('tovoice').hidden = !Voice.supported;
  for (const e of [$('text'), $('tovoice'), $('end')]) e.disabled = busy;
  $('quick').replaceChildren(...(on ? answersFor(call) : []).map((q) => Object.assign(button(q, () => say(q)), { disabled: busy })));
  $('talk').replaceChildren(...call.log.map((m) => message(m, 'You')), ...(saying ? [message({ who: 'customer', text: saying }, 'You'), h('p', { className: 'thinking' }, 'Agent is thinking…')] : []));
  $('talk').scrollTop = $('talk').scrollHeight;
  $('result').textContent = call.result; $('result').className = `big t-${call.kind}`;
  $('facts').replaceChildren(...facts([['Late payment', `${money(amount)}, ${daysLate} days`], ['Identity', call.verified ? 'Confirmed' : 'Not confirmed'], ['Payment plan', call.plan ?? 'None yet'], ...(replyTime(call) ? [['Usual reply time', replyTime(call)]] : [])]));
  $('pay').hidden = !call.pay; if (call.pay) $('pay').href = call.pay;
  const said = call.log.filter((m) => m.who === 'agent'), stopped = said.filter((m) => m.blocked);
  $('score').textContent = `${plural(said.length, 'reply', 'replies')} checked, ${stopped.length} blocked and replaced.`;
  $('checks').replaceChildren(...setup.checks.map((k) => { const n = stopped.filter((m) => m.blocked.reasons.some((r) => r.label === k.label)).length; return h('li', {}, h('b', { className: n ? 'no' : '' }, n ? '!' : '✓'), k.label, h('span', {}, n ? `${n} blocked` : '')); }));
  $('blocked').replaceChildren(...stopped.map((m) => halted(m.blocked)));
}

const hooks = {
  lang: mainLang,
  novoice: () => toast('This browser has no voice for this language, so read the reply on the screen.'),
  interim: (text) => { $('interim').textContent = text; },
  state: (s) => { $('orb').dataset.s = s; $('dockstate').textContent = DOCK[s]; $('cut').textContent = ['paused', 'silent'].includes(s) ? 'Speak now' : 'Cut in'; $('cut').disabled = !['speaking', 'paused', 'silent'].includes(s); $('cut').dataset.s = s; },
  said: (text) => say(text),
  failed: (why) => { toast(why); draw(); $('text').focus(); },
};
function aloud() {
  if (!Voice.on || !live()) return;
  const last = call.log.findLast((m) => m.who === 'agent');
  Voice.speak(last.text, HANG_UP_AFTER.includes(last.move) ? () => finish() : undefined);
}
async function start(voice) {
  if (voice) Voice.start(hooks); else Voice.stop();
  if (await act('/try/start', { lang: $('lang').value })) { scrollTo(0, 0); aloud(); if (!voice) $('text').focus(); } else { Voice.stop(); draw(); }
}
async function say(text) {
  if (!text.trim() || busy || !live()) return;
  $('text').value = ''; saying = text.trim();
  const ok = await act('/try/say', { code: call.code, text });
  if (ok) aloud(); else if (Voice.on) Voice.resume();
  if (!Voice.on && live()) $('text').focus({ preventScroll: true });
}
async function finish() { Voice.stop(); if (live()) await act('/try/end', { code: call.code }); else draw(); }
$('byvoice').onclick = () => start(true); $('bytext').onclick = () => start(false); $('end').onclick = finish;
$('totext').onclick = () => { Voice.stop(); draw(); $('text').focus(); }; $('tovoice').onclick = () => { Voice.start(hooks); draw(); aloud(); };
$('form').onsubmit = (e) => { e.preventDefault(); say($('text').value); };
$('cut').onclick = async () => {
  if (['paused', 'silent'].includes($('cut').dataset.s)) { Voice.resume(); return; }
  const text = Voice.cut();
  try { const c = await api('/try/cut', { code: call.code, text }); if (!busy) { call = c; draw(); } } catch (e) { toast(e.message); }
};
$('again').onclick = () => { call = null; draw(); scrollTo(0, 0); $('main').focus(); };
$('codeform').onsubmit = async (e) => { e.preventDefault(); if (await act('/try/see', { code: $('code').value.replace(/\D/g, '') })) { $('code').value = ''; scrollTo(0, 0); } };
addEventListener('pagehide', () => Voice.stop());
// A phone call shown by its code keeps growing until it ends.
setInterval(async () => { if (live() && call.by === 'phone' && !busy && !document.hidden) { try { call = await api('/try/see', { code: call.code }); draw(); } catch { /* next time */ } } }, 2000);

(async () => {
  try { setup = await api('/try/setup'); } catch (e) { toast(e.message); return; }
  const { name, amount, daysLate } = setup.customer;
  $('role').textContent = `You are ${name}. Your loan payment of ${money(amount)} is ${daysLate} days late.`;
  $('lang').replaceChildren(...setup.languages.map((l) => h('option', { value: l.code }, l.code === 'en' ? l.name : `${l.own} (${l.name})`)));
  if (!Voice.supported) $('voicehint').textContent = 'Open this page in Chrome or Edge to use voice';
  if (setup.number) {
    $('phonebox').hidden = false; $('number').textContent = setup.number; $('number').href = `tel:${setup.number}`; $('webtitle').textContent = 'Or talk here, without a phone';
    $('phonenote').textContent = setup.minutesLeft ? 'Write down the six-digit code it says first. Your phone company may charge you for the call.' : 'The phone line has used its minutes for today. You can still talk to the agent here.';
  }
  draw();
})();
