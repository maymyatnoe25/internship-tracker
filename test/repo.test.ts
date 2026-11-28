import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { parseNewApplication } from '../src/domain.js';
import { InvalidTransitionError, NotFoundError } from '../src/errors.js';
import { ApplicationRepo } from '../src/repo.js';

let now: Date;
let repo: ApplicationRepo;

const draft = (over: Record<string, unknown> = {}) =>
  parseNewApplication({ company: 'Experian', role: 'AI Developer Intern', ...over });

beforeEach(() => {
  now = new Date(2026, 11, 1, 10, 0, 0); // 1 Dec 2026, local time
  repo = new ApplicationRepo(openDb(':memory:'), () => now);
});

describe('create and get', () => {
  test('stores an application and records its first history event', () => {
    const a = repo.create(draft({ location: 'Cyberjaya', deadline: '2026-12-20' }));
    assert.equal(a.status, 'wishlist');
    assert.equal(a.appliedOn, null);
    assert.deepEqual(repo.get(a.id), a);
    const history = repo.history(a.id);
    assert.equal(history.length, 1);
    assert.equal(history[0]?.fromStatus, null);
    assert.equal(history[0]?.toStatus, 'wishlist');
  });

  test('creating directly as applied sets appliedOn to today', () => {
    assert.equal(repo.create(draft({ status: 'applied' })).appliedOn, '2026-12-01');
  });

  test('an explicit appliedOn is kept', () => {
    assert.equal(repo.create(draft({ status: 'applied', appliedOn: '2026-11-20' })).appliedOn, '2026-11-20');
  });

  test('missing id throws NotFoundError', () => {
    assert.throws(() => repo.get(999), NotFoundError);
  });
});

describe('list and search', () => {
  test('filters by status', () => {
    const a = repo.create(draft({ company: 'A' }));
    repo.create(draft({ company: 'B' }));
    repo.changeStatus(a.id, { status: 'applied', note: null });
    assert.deepEqual(repo.list({ status: 'applied' }).map((x) => x.company), ['A']);
    assert.equal(repo.list({ status: 'wishlist' }).length, 1);
    assert.equal(repo.list().length, 2);
  });

  test('search is case-insensitive over company and role', () => {
    repo.create(draft({ company: 'Exact', role: 'Software Engineer Intern' }));
    repo.create(draft({ company: 'Experian', role: 'AI Developer Intern' }));
    assert.deepEqual(repo.list({ q: 'exact' }).map((x) => x.company), ['Exact']);
    assert.deepEqual(repo.list({ q: 'developer' }).map((x) => x.company), ['Experian']);
  });

  test('wildcard characters in the search are treated as plain text', () => {
    repo.create(draft({ company: 'Acme', role: '100% remote' }));
    repo.create(draft({ company: 'Other', role: 'onsite' }));
    assert.equal(repo.list({ q: '%' }).length, 1);
    assert.equal(repo.list({ q: '_' }).length, 0);
  });

  test('SQL injection attempt in search returns nothing and breaks nothing', () => {
    repo.create(draft());
    assert.deepEqual(repo.list({ q: "'; DROP TABLE applications; --" }), []);
    assert.equal(repo.list().length, 1);
  });

  test('most recently updated comes first', () => {
    const a = repo.create(draft({ company: 'First' }));
    now = new Date(2026, 11, 2);
    repo.create(draft({ company: 'Second' }));
    now = new Date(2026, 11, 3);
    repo.update(a.id, { notes: 'touched' });
    assert.deepEqual(repo.list().map((x) => x.company), ['First', 'Second']);
  });
});

describe('update', () => {
  test('changes only the given fields and bumps updatedAt', () => {
    const a = repo.create(draft({ location: 'Cyberjaya', notes: 'hello' }));
    now = new Date(2026, 11, 5);
    const b = repo.update(a.id, { notes: 'phone screen booked' });
    assert.equal(b.notes, 'phone screen booked');
    assert.equal(b.location, 'Cyberjaya');
    assert.notEqual(b.updatedAt, a.updatedAt);
  });

  test('null clears a field', () => {
    const a = repo.create(draft({ deadline: '2026-12-20' }));
    assert.equal(repo.update(a.id, { deadline: null }).deadline, null);
  });

  test('an empty patch changes nothing', () => {
    const a = repo.create(draft());
    assert.deepEqual(repo.update(a.id, {}), a);
  });

  test('unknown id throws NotFoundError', () => {
    assert.throws(() => repo.update(42, { notes: 'x' }), NotFoundError);
  });
});

describe('status changes', () => {
  test('walks the pipeline and records every step in order', () => {
    const a = repo.create(draft());
    repo.changeStatus(a.id, { status: 'applied', note: 'Applied via careers page' });
    repo.changeStatus(a.id, { status: 'interview', note: null });
    const done = repo.changeStatus(a.id, { status: 'offer', note: 'Verbal offer' });
    assert.equal(done.status, 'offer');
    assert.deepEqual(
      repo.history(a.id).map((e) => `${e.fromStatus ?? 'none'}>${e.toStatus}`),
      ['none>wishlist', 'wishlist>applied', 'applied>interview', 'interview>offer'],
    );
    assert.equal(repo.history(a.id)[1]?.note, 'Applied via careers page');
  });

  test('moving to applied sets appliedOn once and never overwrites it', () => {
    const a = repo.create(draft());
    const applied = repo.changeStatus(a.id, { status: 'applied', note: null });
    assert.equal(applied.appliedOn, '2026-12-01');
    now = new Date(2026, 11, 9);
    const later = repo.changeStatus(a.id, { status: 'interview', note: null });
    assert.equal(later.appliedOn, '2026-12-01');
  });

  test('an illegal move throws and leaves status and history untouched', () => {
    const a = repo.create(draft());
    assert.throws(() => repo.changeStatus(a.id, { status: 'offer', note: null }), InvalidTransitionError);
    assert.equal(repo.get(a.id).status, 'wishlist');
    assert.equal(repo.history(a.id).length, 1);
  });

  test('final states cannot be left', () => {
    const a = repo.create(draft({ status: 'applied' }));
    repo.changeStatus(a.id, { status: 'rejected', note: 'Unfortunately...' });
    assert.throws(() => repo.changeStatus(a.id, { status: 'interview', note: null }), InvalidTransitionError);
  });
});

describe('remove', () => {
  test('deletes the application and its history', () => {
    const a = repo.create(draft());
    repo.remove(a.id);
    assert.throws(() => repo.get(a.id), NotFoundError);
    assert.throws(() => repo.remove(a.id), NotFoundError);
  });
});