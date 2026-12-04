import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { ApplicationRepo } from '../src/repo.js';

let server: Server;
let base: string;
let now: Date;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  now = new Date(2026, 11, 1, 10, 0, 0); // 1 Dec 2026
  const clock = () => now;
  server = createApp(new ApplicationRepo(openDb(':memory:'), clock), clock);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('GET /reminders', () => {
  test('is empty when there is nothing to do', async () => {
    const r = await call('GET', '/reminders');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { today: '2026-12-01', overdue: [], dueSoon: [], needsFollowUp: [] });
  });

  test('reports deadlines and quiet applications relative to "today"', async () => {
    await call('POST', '/applications', { company: 'Late', role: 'x', deadline: '2026-11-28' });
    await call('POST', '/applications', { company: 'Soon', role: 'x', deadline: '2026-12-04' });
    await call('POST', '/applications', { company: 'Quiet', role: 'x', status: 'applied' });

    now = new Date(2026, 11, 10, 10, 0, 0); // nine days pass
    const r = await call('GET', '/reminders');
    assert.equal(r.body.today, '2026-12-10');
    assert.deepEqual(r.body.overdue.map((x: any) => x.application.company), ['Late', 'Soon']);
    assert.equal(r.body.needsFollowUp[0].application.company, 'Quiet');
    assert.equal(r.body.needsFollowUp[0].daysSinceUpdate, 9);
  });

  test('?days= and ?staleDays= change the windows', async () => {
    await call('POST', '/applications', { company: 'Later', role: 'x', deadline: '2026-12-15' }); // 14 days away
    await call('POST', '/applications', { company: 'Waiting', role: 'x', status: 'applied' });

    assert.equal((await call('GET', '/reminders')).body.dueSoon.length, 0); // default window is 7 days
    assert.equal((await call('GET', '/reminders?days=14')).body.dueSoon.length, 1);

    now = new Date(2026, 11, 3, 10, 0, 0); // two quiet days pass
    assert.equal((await call('GET', '/reminders')).body.needsFollowUp.length, 0); // default is 7 days
    assert.equal((await call('GET', '/reminders?staleDays=2')).body.needsFollowUp.length, 1);
  });

  test('rejects nonsense settings with 400', async () => {
    for (const q of ['days=abc', 'days=0', 'days=1000', 'staleDays=-1', 'days=1.5']) {
      assert.equal((await call('GET', `/reminders?${q}`)).status, 400, q);
    }
  });

  test('acting on a reminder clears it', async () => {
    const a = (await call('POST', '/applications', { company: 'Quiet', role: 'x', status: 'applied' })).body;
    now = new Date(2026, 11, 10, 10, 0, 0);
    assert.equal((await call('GET', '/reminders')).body.needsFollowUp.length, 1);
    await call('PATCH', `/applications/${a.id}`, { notes: 'Emailed the recruiter' });
    assert.equal((await call('GET', '/reminders')).body.needsFollowUp.length, 0);
  });
});

describe('GET /summary', () => {
  test('counts applications by status', async () => {
    await call('POST', '/applications', { company: 'A', role: 'x' });
    const b = (await call('POST', '/applications', { company: 'B', role: 'x', status: 'applied' })).body;
    await call('POST', `/applications/${b.id}/status`, { status: 'rejected' });
    const r = await call('GET', '/summary');
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.equal(r.body.active, 1);
    assert.equal(r.body.byStatus.wishlist, 1);
    assert.equal(r.body.byStatus.rejected, 1);
  });
});