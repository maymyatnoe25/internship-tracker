import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { ApplicationRepo } from '../src/repo.js';

let server: Server;
let base: string;

async function post(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json() as Promise<any>;
}

beforeEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  const now = new Date(2026, 11, 4, 10, 0, 0); // 4 Dec 2026
  const clock = () => now;
  server = createApp(new ApplicationRepo(openDb(':memory:'), clock), clock);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('GET /export/applications.csv', () => {
  test('downloads a CSV file with the right headers', async () => {
    await post('/applications', { company: 'Experian', role: 'AI Developer Intern' });
    const res = await fetch(`${base}/export/applications.csv`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="applications-2026-12-04.csv"');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  test('the file really begins with the three UTF-8 marker bytes (text() would hide them)', async () => {
    const bytes = new Uint8Array(await (await fetch(`${base}/export/applications.csv`)).arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  });

  test('the body has a header row and one row per application', async () => {
    await post('/applications', { company: 'Experian', role: 'AI Developer Intern' });
    await post('/applications', { company: 'Exact', role: 'Software Engineer Intern' });
    const text = await (await fetch(`${base}/export/applications.csv`)).text();
    const lines = text.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[0]?.startsWith('ID,Company,Role'));
  });

  test('respects ?status= and ?q= filters, and rejects an unknown status', async () => {
    const a = await post('/applications', { company: 'Alpha', role: 'x' });
    await post('/applications', { company: 'Beta', role: 'y' });
    await post(`/applications/${a.id}/status`, { status: 'applied' });

    const applied = await (await fetch(`${base}/export/applications.csv?status=applied`)).text();
    assert.ok(applied.includes('Alpha') && !applied.includes('Beta'));
    const searched = await (await fetch(`${base}/export/applications.csv?q=beta`)).text();
    assert.ok(searched.includes('Beta') && !searched.includes('Alpha'));
    assert.equal((await fetch(`${base}/export/applications.csv?status=hired`)).status, 400);
  });

  test('a formula typed into a field is neutralised in the export', async () => {
    await post('/applications', { company: '=HYPERLINK("http://evil.example")', role: 'x', notes: '@SUM(1+1)' });
    const text = await (await fetch(`${base}/export/applications.csv`)).text();
    assert.ok(text.includes(`"'=HYPERLINK(""http://evil.example"")"`));
    assert.ok(text.includes("'@SUM(1+1)"));
    assert.ok(!/,=HYPERLINK/.test(text));
  });

  test('an empty tracker exports just the header', async () => {
    const text = await (await fetch(`${base}/export/applications.csv`)).text();
    assert.equal(text.replace(/^\uFEFF/, '').trimEnd().split('\r\n').length, 1);
  });
});