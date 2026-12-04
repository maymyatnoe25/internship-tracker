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

interface Result {
  status: number;
  body: any;
}

/** Send a real HTTP request to our server and return the status code and parsed JSON. */
async function call(method: string, path: string, body?: unknown, rawBody?: string): Promise<Result> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body !== undefined || rawBody !== undefined ? { 'content-type': 'application/json' } : {},
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// A fresh empty database before every test, so tests never affect each other.
beforeEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  now = new Date(2026, 11, 1, 10, 0, 0);
  server = createApp(new ApplicationRepo(openDb(':memory:'), () => now));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)); // port 0 = any free port
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const create = async (over: Record<string, unknown> = {}) =>
  (await call('POST', '/applications', { company: 'Experian', role: 'AI Developer Intern', ...over })).body;

describe('basics', () => {
  test('health check', async () => {
    assert.deepEqual(await call('GET', '/health'), { status: 200, body: { status: 'ok' } });
  });

  test('unknown route is 404, wrong method is 405', async () => {
    assert.equal((await call('GET', '/nothing')).status, 404);
    assert.equal((await call('PUT', '/applications')).status, 405);
  });

  test('broken JSON is a 400, not a crash', async () => {
    const r = await call('POST', '/applications', undefined, '{ not json');
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'invalid_json');
  });
});

describe('create', () => {
  test('201 with the saved application', async () => {
    const r = await call('POST', '/applications', { company: 'Exact', role: 'Software Engineer Intern', deadline: '2026-12-20' });
    assert.equal(r.status, 201);
    assert.equal(r.body.id, 1);
    assert.equal(r.body.status, 'wishlist');
    assert.equal(r.body.deadline, '2026-12-20');
  });

  test('400 with a list of what is wrong', async () => {
    const r = await call('POST', '/applications', { company: '', role: 'x', deadline: '2027-02-30' });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'validation_error');
    const fields = r.body.error.issues.map((i: { field: string }) => i.field).sort();
    assert.deepEqual(fields, ['company', 'deadline']);
  });

  test('400 when the body is missing entirely', async () => {
    assert.equal((await call('POST', '/applications')).status, 400);
  });
});

describe('read', () => {
  test('get by id, and 404 when it does not exist', async () => {
    const a = await create();
    assert.equal((await call('GET', `/applications/${a.id}`)).body.company, 'Experian');
    assert.equal((await call('GET', '/applications/999')).status, 404);
  });

  test('a bad id is a 400', async () => {
    assert.equal((await call('GET', '/applications/abc')).status, 400);
    assert.equal((await call('GET', '/applications/-5')).status, 400);
    assert.equal((await call('GET', '/applications/1.5')).status, 400);
  });

  test('list supports ?status= and ?q= and rejects an unknown status', async () => {
    const a = await create({ company: 'Alpha' });
    await create({ company: 'Beta', role: 'Data Intern' });
    await call('POST', `/applications/${a.id}/status`, { status: 'applied' });

    assert.equal((await call('GET', '/applications')).body.length, 2);
    assert.deepEqual((await call('GET', '/applications?status=applied')).body.map((x: any) => x.company), ['Alpha']);
    assert.deepEqual((await call('GET', '/applications?q=data')).body.map((x: any) => x.company), ['Beta']);
    assert.equal((await call('GET', '/applications?status=hired')).status, 400);
  });

  test('a SQL injection attempt in ?q= is harmless', async () => {
    await create();
    const r = await call('GET', `/applications?q=${encodeURIComponent("'; DROP TABLE applications; --")}`);
    assert.deepEqual(r.body, []);
    assert.equal((await call('GET', '/applications')).body.length, 1);
  });
});

describe('update and delete', () => {
  test('PATCH changes only what you send, and null clears a field', async () => {
    const a = await create({ location: 'Cyberjaya', deadline: '2026-12-20' });
    const r = await call('PATCH', `/applications/${a.id}`, { notes: 'Phone screen booked', deadline: null });
    assert.equal(r.status, 200);
    assert.equal(r.body.notes, 'Phone screen booked');
    assert.equal(r.body.deadline, null);
    assert.equal(r.body.location, 'Cyberjaya');
  });

  test('PATCH cannot change status or unknown fields', async () => {
    const a = await create();
    assert.equal((await call('PATCH', `/applications/${a.id}`, { status: 'offer' })).status, 400);
    assert.equal((await call('PATCH', `/applications/${a.id}`, { salary: 1 })).status, 400);
  });

  test('DELETE gives 204, then the application is gone', async () => {
    const a = await create();
    assert.equal((await call('DELETE', `/applications/${a.id}`)).status, 204);
    assert.equal((await call('GET', `/applications/${a.id}`)).status, 404);
    assert.equal((await call('DELETE', `/applications/${a.id}`)).status, 404);
  });
});

describe('status and history', () => {
  test('moves along the pipeline and records each step', async () => {
    const a = await create();
    await call('POST', `/applications/${a.id}/status`, { status: 'applied', note: 'Applied online' });
    await call('POST', `/applications/${a.id}/status`, { status: 'interview' });

    const h = await call('GET', `/applications/${a.id}/history`);
    assert.equal(h.status, 200);
    assert.deepEqual(h.body.map((e: any) => e.toStatus), ['wishlist', 'applied', 'interview']);
    assert.equal(h.body[1].note, 'Applied online');
  });

  test('an illegal move is 409 and changes nothing', async () => {
    const a = await create();
    const r = await call('POST', `/applications/${a.id}/status`, { status: 'offer' });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'invalid_transition');
    assert.equal((await call('GET', `/applications/${a.id}`)).body.status, 'wishlist');
  });

  test('an unknown status is 400, and history of a missing application is 404', async () => {
    const a = await create();
    assert.equal((await call('POST', `/applications/${a.id}/status`, { status: 'hired' })).status, 400);
    assert.equal((await call('GET', '/applications/999/history')).status, 404);
  });
});