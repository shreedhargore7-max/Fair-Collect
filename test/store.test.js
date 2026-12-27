import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Call } from '../src/call.js';
import { CUSTOMERS } from '../src/policy.js';
import { keepSaved, loadCalls } from '../src/store.js';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fair-collect-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}

test('calls survive a restart, and an unfinished one is closed', async (t) => {
  const file = join(folder(t), 'data', 'calls.json');
  assert.equal(loadCalls(file).size, 0);
  const agreed = new Call({ id: 'a', customer: CUSTOMERS[0] });
  for (const text of ['Yes', 'I can pay 1500 today and the rest on the 5th', 'Yes']) await agreed.hear(text);
  agreed.end();
  const open = new Call({ id: 'b', customer: CUSTOMERS[1] });
  const calls = new Map([['a', agreed], ['b', open]]);
  keepSaved(file, calls)();
  const back = loadCalls(file);
  assert.deepEqual(back.get('a').view(), agreed.view());
  assert.ok(back.get('a').promise.payments.length === 2);
  assert.equal(back.get('b').result, 'Stopped by a restart');
  assert.ok(back.get('b').endedAt);
});

test('a damaged file is kept, not overwritten', (t) => {
  const dir = folder(t);
  const file = join(dir, 'calls.json');
  writeFileSync(file, '{broken');
  assert.equal(loadCalls(file).size, 0);
  assert.equal(readdirSync(dir).filter((n) => n.includes('unreadable')).length, 1);
});
