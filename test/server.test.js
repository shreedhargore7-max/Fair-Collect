import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

test('a whole practice call over the web server', async (t) => {
  const server = createServer();
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, data) => {
    const r = await fetch(base + path, { method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data) });
    return { status: r.status, body: await r.json() };
  };
  assert.match(await (await fetch(base)).text(), /<title>/);
  const { body: call } = await post('/api/calls', { customerId: 'ravi' });
  assert.equal(call.log.length, 1);
  // Two sentences sent together are handled in order.
  await Promise.all([post(`/api/calls/${call.id}/say`, { text: 'Yes' }), post(`/api/calls/${call.id}/say`, { text: 'I lost my job' })]);
  const { body: cut } = await post(`/api/calls/${call.id}/cut`, { text: "I'm sorry you" });
  assert.equal(cut.log.at(-1).heard, "I'm sorry you");
  const { body: end } = await post(`/api/calls/${call.id}/say`, { text: 'thanks' });
  assert.equal(end.result, 'Customer needs help');
  assert.equal(end.kind, 'person');
  assert.equal((await post(`/api/calls/${call.id}/say`, { text: ' ' })).status, 400);
  assert.equal((await post(`/api/calls/${call.id}/say`, { text: 'x'.repeat(20000) })).status, 413);
  await post(`/api/calls/${call.id}/end`, {});
  assert.equal((await post(`/api/calls/${call.id}/say`, { text: 'hello' })).status, 409);
  assert.equal((await post(`/api/calls/${call.id}/cut`, { text: 'x' })).status, 400);
  await post(`/api/calls/${call.id}/done`, {});
  const [row] = await (await fetch(`${base}/api/calls`)).json();
  assert.equal(row.result, 'Customer needs help');
  assert.ok(row.endedAt && row.followedUp && !row.log);
  assert.equal((await (await fetch(`${base}/api/calls/${call.id}`)).json()).log.length, 7);
  assert.equal((await post('/api/calls', { customerId: 'nobody' })).status, 400);
  assert.equal((await post('/api/calls', '{bad')).status, 400);
  assert.equal((await post('/api/calls/none/say', { text: 'hi' })).status, 404);
});
