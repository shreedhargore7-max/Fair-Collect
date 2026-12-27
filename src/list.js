// Reads the lender's own list (Excel, CSV or pasted rows) and works out who to call.
// Plain code does this, so customer details are never sent to an AI to read the list.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import readExcel from 'read-excel-file/node';
import { Call } from './call.js';
import { LANGUAGES } from './languages.js';
import { MOVES } from './moves.js';
import { dayKey, planFor } from './plans.js';

export const MAX_ROWS = 300;
const DAY = 86_400_000;
const bad = (message) => Object.assign(new Error(message), { status: 400 });

// ---- Reading rows ----
export function rowsFromText(text) {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.trim()) ?? '';
  const mark = ['\t', ';', ','].find((m) => first.includes(m)) ?? ',';
  const rows = [[]];
  let cell = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === mark) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); rows.push([]); cell = ''; }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}

export async function rowsFromExcel(buffer) {
  try {
    const read = await readExcel(buffer);
    return Array.isArray(read[0]) ? read : read[0].data; // some versions return every sheet
  } catch { throw bad('This Excel file could not be read. Save it as .xlsx or CSV and try again.'); }
}

// ---- Which column is which ----
const tidy = (h) => String(h ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// Best match first. "Loan amount" is the whole loan, not the late payment, so it is never guessed.
const HEADINGS = {
  name: [/^(customer|client|borrower|full|contact|person|account holder)? ?name$/, /^(customer|client|borrower)$/, /^(नाम|नाव|naam)$/],
  phone: [/\b(mobile|phone|whatsapp)\b/, /\b(contact|cell|tel|telephone)\b/, /फोन|मोबाइल|मोबाईल/],
  amount: [/\b(overdue|late|due|pending|unpaid|owed) (amount|payment|emi)\b|\bamount (due|overdue|pending|late|owed)\b/, /^(overdue|dues?|pending)$/, /\bemi( amount)?$|\binstal+ment( amount)?$/, /^amount( (rs|inr))?$/, /^(रकम|राशि|रक्कम)$/],
  days: [/\bdays?\b.*\b(late|overdue|due|past)\b|\b(late|overdue|past due) days?\b/, /\bdpd\b/, /^days$/],
  due: [/\bdue (date|on)\b|\bdate due\b/, /\b(emi|instal+ment|payment) date\b/],
  lang: [/\blang(uage)?\b/, /भाषा/],
  status: [/\bstatus\b/],
  stop: [/\bdo not (call|contact)\b|\bdnc\b|\bdnd\b/],
};
export const FIELDS = Object.keys(HEADINGS);

export function guessColumns(header) {
  const names = header.map(tidy);
  const found = {};
  for (const [field, patterns] of Object.entries(HEADINGS)) {
    for (const p of patterns) {
      const at = names.findIndex((n, i) => p.test(n) && !Object.values(found).includes(i));
      if (at >= 0) { found[field] = at; break; }
    }
  }
  return found;
}

// ---- Reading one value ----
function readAmount(v) {
  const t = String(v ?? '').toLowerCase().replace(/₹|\brs\b\.?|\binr\b|rupees|\/-|,|\s/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Math.floor(Number(t)) : null; // drop paise, in the customer's favour
}

export function readPhone(v) {
  const raw = String(v ?? '').trim();
  const d = raw.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^0[6-9]\d{9}$/.test(d)) return `+91${d.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(d)) return `+${d}`;
  return raw.startsWith('+') && /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : null;
}

const midnight = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
function readDate(v) { // Indian order: day, month, year
  if (v instanceof Date) return Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
  const t = String(v ?? '').trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const local = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/);
  const words = t.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{4})$/i);
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3].padStart(4, '20'), local[2], local[1]]
    : words ? [words[3], 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(words[2].toLowerCase()) / 3 + 1, words[1]] : null;
  if (!parts) return null;
  const [y, m, d] = parts.map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.getTime() : null;
}

function readLanguage(v) {
  const t = tidy(v);
  return Object.entries(LANGUAGES).find(([code, l]) => [code, l.name.toLowerCase(), l.own, l.tag.toLowerCase().replace('-', ' ')].includes(t))?.[0] ?? null;
}

// Tries every sentence with this person's details. If one is not safe, a person should call.
function safeToSay(customer) {
  try {
    for (const lang of new Set(['en', customer.lang])) {
      for (const name of Object.keys(MOVES)) {
        const call = new Call({ id: 'check', customer, lang });
        call.verified = !['ask_identity', 'ask_identity_again', 'wrong_person'].includes(name);
        if (name !== 'offer_plan') call.offer = planFor(call);
        call.plans = call.offer ? [call.offer] : [];
        call.reminder = { date: dayKey(call.today) };
        call.callBack = { date: dayKey(call.today), words: '' };
        call.say(name);
      }
    }
    return true;
  } catch { return false; }
}

// Turns rows into customers. Each one has skip: null, or the reason not to call.
export function readList(rows, { columns, today = new Date() } = {}) {
  const used = rows.map((cells, i) => ({ row: i + 1, cells })).filter(({ cells }) => cells.some((c) => String(c ?? '').trim()));
  if (used.length < 2) throw bad('Add a row of headings and at least one customer.');
  if (used.length - 1 > MAX_ROWS) throw bad(`This list has ${used.length - 1} customers. The limit is ${MAX_ROWS} for now.`);
  const header = used[0].cells.map((c, i) => String(c ?? '').trim() || `Column ${i + 1}`);
  const map = columns ?? guessColumns(header);
  const missing = ['name', 'amount'].filter((f) => !(map[f] >= 0));
  if (!(map.days >= 0) && !(map.due >= 0)) missing.push('days');
  if (missing.length) return { header, columns: map, missing, customers: [] };

  const seen = new Map();
  const customers = used.slice(1).map(({ row, cells }) => {
    const get = (f) => (map[f] >= 0 ? cells[map[f]] : undefined);
    const name = String(get('name') ?? '').replace(/\s+/g, ' ').trim();
    const amount = readAmount(get('amount'));
    const phone = readPhone(get('phone'));
    const due = readDate(get('due'));
    const days = String(get('days') ?? '').trim();
    const daysLate = /^\d+$/.test(days) ? Number(days) : due === null ? null : Math.round((midnight(today) - due) / DAY);
    const customer = {
      id: createHash('sha256').update(phone ?? `${name.toLowerCase()}|${row}`).digest('hex').slice(0, 12),
      row, name: name.slice(0, 80), amount, daysLate, asOf: midnight(today), phone, lang: readLanguage(get('lang')) ?? 'en',
    };
    const status = tidy(get('status'));
    const skip = !name ? 'No name'
      : name.length > 50 || !/^[\p{L}][\p{L}\p{M} .'’-]+$/u.test(name) ? 'The name cannot be read out'
        : amount === null ? 'No clear amount'
          : /^(yes|y|true|1|haan?)$/.test(tidy(get('stop'))) || /\b(do not (call|contact)|dnc|stop(ped)?)\b/.test(status) ? 'Marked as do not call'
            : amount === 0 || /^(fully |already )?paid\b|\b(closed|settled|cleared)\b/.test(status) ? 'Already paid'
              : /\b(dispute[ds]?|deceased|died|legal|hardship)\b/.test(status) ? 'A person should handle this one'
                : amount < 10 || amount > 10_000_000 ? 'The amount looks wrong'
                  : daysLate === null ? 'No clear due date'
                    : daysLate <= 0 ? 'Not late yet'
                      : daysLate > 3650 ? 'The due date looks wrong'
                        : seen.has(phone ?? customer.id) ? `Same phone as row ${seen.get(phone)}`
                          : !safeToSay(customer) ? 'A person should call: some words are not safe to say' : null;
    if (!skip && phone) seen.set(phone, row);
    return { ...customer, skip };
  });
  return { header, columns: map, missing, customers };
}

// Days late grows every day the list is kept.
export function upToDate(customer, today = new Date()) {
  if (!customer.asOf) return customer;
  return { ...customer, daysLate: customer.daysLate + Math.round((midnight(today) - customer.asOf) / DAY), asOf: midnight(today) };
}

// ---- Keeping it ----
// stopped: people who told us not to call, or whose number was wrong. Kept even when the list changes.
export function openBook(file, practice) {
  let saved = { list: null, stopped: [] };
  if (file) {
    try { saved = { ...saved, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch (error) {
      if (error.code !== 'ENOENT') {
        renameSync(file, `${file}.unreadable-${Date.now()}`);
        console.error('The saved customer list could not be read. The old file was kept beside the new one.');
      }
    }
  }
  const stopped = new Set(saved.stopped);
  let list = saved.list;
  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.new`, JSON.stringify({ list, stopped: [...stopped] }));
    renameSync(`${file}.new`, file);
  };
  return {
    get own() { return Boolean(list); },
    all: () => (list ?? practice).map((c) => upToDate(c)),
    toCall: () => (list ?? practice).filter((c) => !c.skip).map((c) => upToDate(c)),
    use(customers) { list = customers; save(); },
    stop(id) { if (!stopped.has(id)) { stopped.add(id); save(); } },
    isStopped: (id) => stopped.has(id),
  };
}
