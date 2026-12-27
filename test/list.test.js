import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Call } from '../src/call.js';
import { guessColumns, openBook, readList, readPhone, rowsFromExcel, rowsFromText, upToDate } from '../src/list.js';
import { CUSTOMERS } from '../src/policy.js';

const today = new Date(2026, 11, 27);
const read = (text, options) => readList(rowsFromText(text), { today, ...options });

test('reads a normal call-center list and says who not to call, and why', () => {
  const { customers, missing } = read(`Customer Name,Mobile No.,Loan Amount,Overdue Amount,Due Date,Language,Status
"Patil, Sunita",98200 00001,50000,"₹7,200",15/12/2026,Marathi,
Ravi Kumar,+91 98200 00002,90000,4500.75,2026-12-15,hindi,Unpaid
Asha Rao,9820000003,1,2000,20-12-2026,தமிழ்,PAID
Vijay Shah,9820000004,1,2000,05/01/2027,,
Meena Iyer,9820000002,1,900,1 Dec 2026,,
Dev Nair,12345,1,Rs. 900/-,1 Dec 2026,Bengali,
Om,9820000006,1,ask him,1 Dec 2026,,
,9820000007,1,500,1 Dec 2026,,
Tom,9820000008,1,500,31/02/2026,,
Lee,9820000009,1,500,1 Dec 2026,,Do not call
Ann,9820000010,1,500,1 Dec 2026,,Disputed`);
  assert.deepEqual(missing, []);
  assert.deepEqual(customers.map((c) => c.skip), ['The name cannot be read out', null, 'Already paid', 'Not late yet', 'Same phone as row 3', null,
    'No clear amount', 'No name', 'No clear due date', 'Marked as do not call', 'A person should handle this one']);
  const { name, amount, daysLate, phone, lang } = customers[1];
  assert.deepEqual([name, amount, daysLate, phone, lang], ['Ravi Kumar', 4500, 12, '+919820000002', 'hi']); // never the whole loan
  assert.deepEqual([customers[5].phone, customers[5].lang], [null, 'en']);
});

test('finds columns by their headings, and never guesses the whole loan', () => {
  assert.deepEqual(guessColumns(['Sr', 'Borrower', 'Contact', 'EMI', 'DPD']), { name: 1, phone: 2, amount: 3, days: 4 });
  assert.deepEqual(guessColumns(['नाम', 'मोबाइल', 'राशि', 'Days Late']), { name: 0, phone: 1, amount: 2, days: 3 });
  const unclear = read('Name,Loan Amount,Days Late\nRavi,50000,3');
  assert.deepEqual(unclear.missing, ['amount']);
  assert.equal(read('Who,Money,Days Late\nRavi,500,3', { columns: { name: 0, amount: 1, days: 2 } }).customers[0].amount, 500);
});

test('rows pasted from Excel or Google Sheets work', () => {
  assert.equal(read('Name\tAmount\tDays\nRavi\t4,500\t12\n').customers[0].amount, 4500);
  assert.throws(() => read('Name,Amount,Days'), /at least one customer/);
  assert.throws(() => read(`Name,Amount,Days\n${'A B,5000,3\n'.repeat(301)}`), /limit/);
});

test('phone numbers', () => {
  assert.deepEqual(['9820000001', '09820000001', '919820000001', '+1 415 555 0101', 9820000001, '22334455', ''].map(readPhone),
    ['+919820000001', '+919820000001', '+919820000001', '+14155550101', '+919820000001', null, null]);
});

test('unusual names and long delays do not break a call', async () => {
  const { customers } = read("Name,Amount,Days\nGrace Court,4500,120\nरवि कुमार,900,1\nD'Souza (Jr),500,3\nPay Now or Police 5,500,3\nA. K. Police,500,400");
  assert.deepEqual(customers.map((c) => c.skip), [null, null, 'The name cannot be read out', 'The name cannot be read out', null]);
  for (const customer of customers.filter((c) => !c.skip)) {
    const call = new Call({ id: 't', customer, today });
    for (const line of [`Yes this is ${customer.name}`, 'I need more time', 'ok']) await call.hear(line);
    assert.equal(call.blockedCount, 0, customer.name);
  }
  const one = new Call({ id: 't', customer: customers[1], today });
  await one.hear('Yes');
  assert.match(one.log.at(-1).text, /1 day late/);
});

test('days late grows while the list is kept', () => {
  const [ravi] = read('Name,Amount,Days\nRavi,500,3').customers;
  assert.equal(upToDate(ravi, new Date(2027, 0, 2)).daysLate, 9);
});

test('the list and the do-not-call names survive a restart and a new list', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fair-collect-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'data', 'customers.json');
  const book = openBook(file, CUSTOMERS);
  assert.equal(book.toCall().length, 3);
  const { customers } = read('Name,Amount,Days,Phone,Status\nRavi,500,3,9820000001,\nMaya,500,3,9820000002,Paid');
  book.use(customers);
  book.stop(customers[0].id);
  const again = openBook(file, CUSTOMERS);
  assert.equal(again.own, true);
  assert.deepEqual([again.all().length, again.toCall().length], [2, 1]);
  again.use(null);
  assert.ok(again.isStopped(read('Full Name,Amount,Days,Phone\nRavi K,900,9,+91 98200 00001').customers[0].id));
  assert.match(readFileSync(file, 'utf8'), /stopped/);
});

test('a real Excel file: numbers, dates and a second sheet', async () => {
  const rows = await rowsFromExcel(readFileSync(new URL('./late-payments.xlsx', import.meta.url)));
  const { missing } = readList(rows, { today });
  assert.deepEqual(missing, ['amount']); // the heading is just "Money", so the person chooses the column
  const { customers } = readList(rows, { today, columns: { name: 0, phone: 1, amount: 2, due: 3, lang: 4 } });
  assert.deepEqual(customers.map((c) => [c.name, c.phone, c.amount, c.daysLate, c.lang, c.skip]), [
    ['Asha Rao', '+919820000001', 1500, 26, 'ta', null], ['Dev Nair', '+919820000002', 2000, 22, 'en', null], ['Tia Sen', null, 300, -64, 'hi', 'Not late yet']]);
  await assert.rejects(rowsFromExcel(Buffer.from('not excel')), /could not be read/);
});
