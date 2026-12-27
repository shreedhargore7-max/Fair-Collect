// The pretend payment page. Pressing a button only marks a payment as paid.
const here = location.pathname.replace(/\/$/, '');
async function load(data) {
  const r = await fetch(data ? here : `${here}/info`, data ? { method: 'POST', body: JSON.stringify(data) } : undefined);
  const page = await r.json();
  if (!r.ok) throw new Error(page.error);
  $('who').textContent = `${page.name}, to ${page.lender}`;
  $('title').textContent = page.payments.every((p) => p.paid) ? 'All paid. Thank you' : 'Your payment plan';
  $('rows').replaceChildren(...page.payments.map((p, i) => h('div', { className: `payrow ${p.paid ? 'paid' : ''}` },
    h('div', {}, h('b', {}, money(p.amount)), h('div', {}, p.paid ? 'Paid' : p.today ? 'Due today' : p.late ? `Was due on ${p.on}` : `Due on ${p.on}`)),
    !p.paid && button(`Pay ${money(p.amount)} (pretend)`, () => go({ payment: i }), 'go'))));
  const { name, phone, email } = page.complaints;
  $('help').replaceChildren(h('strong', {}, name), h('p', {}, [phone, email].filter(Boolean).join(', ')));
}
const go = (data) => load(data).catch((e) => { $('toast').textContent = e.message; $('toast').hidden = false; });
go();
