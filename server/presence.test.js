import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A database of its own, made before anything opens one.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-'));
process.env.PP_DATA_DIR = dir;
const start = Date.parse('2026-12-17T18:00:00Z');
mock.timers.enable({ apis: ['Date', 'setInterval'], now: start });
const { db, run } = await import('./db.js');
const { isActive, mountLive } = await import('./live.js');
const { doNotDisturb, lastActiveShown, mountPresence } = await import('./presence.js');
test.after(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

run("INSERT INTO users (id, email, name, password_hash) VALUES (1, 'ann@example.com', 'Ann', ''), (2, 'bo@example.com', 'Bo', ''), (3, 'cy@example.com', 'Cy', '')");
const routes = {};
const app = Object.fromEntries(['get', 'put', 'post'].map((m) => [m, (url, fn) => (routes[`${m} ${url}`] = fn)]));
mountLive(app);
// Ann and Bo share a chat. Cy shares nothing with them.
mountPresence(app, (u) => new Set(u.id === 1 ? [2] : u.id === 2 ? [1] : []));

function call(route, user, body = {}) {
  let out;
  const res = { json: (v) => (out = v), status: (code) => ({ json: (v) => (out = { code, ...v }) }) };
  routes[route]({ user: { id: user }, body }, res);
  return out;
}
/** Opens the app as someone: what their browser hears, and a way to close it. */
function open(user) {
  const heard = [];
  let shut;
  routes['get /api/live']({ user: { id: user }, on: (_e, fn) => (shut = fn) }, { writeHead() {}, write: (s) => s.includes('event: presence') && heard.push(JSON.parse(s.split('data: ')[1])) });
  return { heard, shut: () => shut() };
}
const seenBy = (user, who) => call('get /api/presence', user).people[who];
const bo = open(2);
const cy = open(3);
let ann = open(1);

test('online while in use, away after five quiet minutes, and back at the next click', () => {
  call('post /api/presence/here', 1);
  assert.equal(seenBy(2, 1), 'online');
  mock.timers.tick(5 * 60_000 + 10_000);
  assert.equal(seenBy(2, 1), 'away');
  assert.deepEqual(bo.heard.filter((e) => e.id === 1).at(-1), { id: 1, status: 'away' });
  call('post /api/presence/here', 1);
  assert.deepEqual(bo.heard.filter((e) => e.id === 1).at(-1), { id: 1, status: 'online' });
});

test('away and do not disturb stay put while the person is active', () => {
  for (const status of ['away', 'dnd']) {
    call('put /api/presence', 1, { status });
    call('post /api/presence/here', 1);
    assert.equal(seenBy(2, 1), status);
    assert.equal(doNotDisturb(1), status === 'dnd');
  }
  assert.equal(call('put /api/presence', 1, { status: 'asleep' }).code, 400);
});

test('someone invisible is offline to others, who are never told otherwise', () => {
  call('put /api/presence', 1, { status: 'online' });
  bo.heard.length = 0;
  call('put /api/presence', 1, { status: 'invisible' });
  call('post /api/presence/here', 1);
  assert.equal(seenBy(2, 1), 'offline');
  assert.deepEqual(bo.heard, [{ id: 1, status: 'offline' }]);
  assert.equal(call('get /api/presence', 1).mine, 'invisible');
  assert.ok(!JSON.stringify(call('get /api/presence', 2)).includes('invisible'));
  // The people who run an organization see when they were last active up to then, and no later.
  const at = new Date().toISOString();
  const later = new Date(Date.now() + 60_000).toISOString();
  assert.equal(lastActiveShown({ last_action_at: later, visibility: 'invisible', visibility_at: at }), at);
  assert.equal(lastActiveShown({ last_action_at: later, visibility: 'online', visibility_at: at }), later);
  assert.equal(lastActiveShown({ last_action_at: null, last_login_at: null, visibility: 'invisible', visibility_at: at }), null);
});

test('the system administrator’s own mark is not touched by any of it', () => {
  assert.equal(isActive(1), false);
});

test('changing page is not leaving, and closing the app is', () => {
  call('put /api/presence', 1, { status: 'online' });
  ann.shut();
  assert.equal(seenBy(2, 1), 'online');
  ann = open(1);
  mock.timers.tick(30_000);
  assert.equal(seenBy(2, 1), 'online');
  ann.shut();
  mock.timers.tick(30_000);
  assert.equal(seenBy(2, 1), 'offline');
  assert.deepEqual(bo.heard.at(-1), { id: 1, status: 'offline' });
});

test('nobody hears about someone they share nothing with', () => {
  assert.deepEqual(cy.heard.filter((e) => e.id !== 3), []);
  assert.equal(seenBy(3, 1), undefined);
});
