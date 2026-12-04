import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Application } from '../src/domain.js';
import { buildReminders, daysBetween, summarise } from '../src/reminders.js';

const TODAY = '2026-12-10';
const opts = { today: TODAY, dueWithinDays: 7, staleAfterDays: 7 };

let nextId = 1;
/** Build an Application for tests. updatedAt is noon local time on `updated`. */
function app(over: Partial<Application> & { updated?: string } = {}): Application {
  const { updated = '2026-12-10', ...rest } = over;
  const [y, m, d] = updated.split('-').map(Number) as [number, number, number];
  return {
    id: nextId++,
    company: 'Co',
    role: 'Intern',
    location: null,
    url: null,
    status: 'wishlist',
    appliedOn: null,
    deadline: null,
    notes: null,
    createdAt: new Date(y, m - 1, d, 12).toISOString(),
    updatedAt: new Date(y, m - 1, d, 12).toISOString(),
    ...rest,
  };
}

describe('daysBetween', () => {
  test('counts whole calendar days in either direction', () => {
    assert.equal(daysBetween('2026-12-10', '2026-12-10'), 0);
    assert.equal(daysBetween('2026-12-10', '2026-12-17'), 7);
    assert.equal(daysBetween('2026-12-10', '2026-12-03'), -7);
  });

  test('works across month and year ends and leap days', () => {
    assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
    assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2); // 2028 is a leap year
    assert.equal(daysBetween('2027-02-28', '2027-03-01'), 1);
  });
});

describe('deadline reminders', () => {
  test('splits wishlist deadlines into overdue, due soon and later', () => {
    const overdue = app({ company: 'Late', deadline: '2026-12-07' });
    const today = app({ company: 'Today', deadline: '2026-12-10' });
    const soon = app({ company: 'Soon', deadline: '2026-12-15' });
    const edge = app({ company: 'Edge', deadline: '2026-12-17' }); // exactly 7 days away: included
    const later = app({ company: 'Later', deadline: '2026-12-18' }); // 8 days away: not included
    const r = buildReminders([later, edge, soon, today, overdue], opts);

    assert.deepEqual(r.overdue.map((x) => [x.application.company, x.daysOverdue]), [['Late', 3]]);
    assert.deepEqual(r.dueSoon.map((x) => [x.application.company, x.daysLeft]), [
      ['Today', 0],
      ['Soon', 5],
      ['Edge', 7],
    ]);
  });

  test('most overdue comes first', () => {
    const r = buildReminders(
      [app({ company: 'A', deadline: '2026-12-09' }), app({ company: 'B', deadline: '2026-11-30' })],
      opts,
    );
    assert.deepEqual(r.overdue.map((x) => x.application.company), ['B', 'A']);
  });

  test('deadlines are ignored once you have applied (or the application is closed)', () => {
    const apps = (['applied', 'interview', 'rejected', 'withdrawn'] as const).map((status) =>
      app({ status, deadline: '2026-12-01' }),
    );
    const r = buildReminders(apps, opts);
    assert.equal(r.overdue.length, 0);
    assert.equal(r.dueSoon.length, 0);
  });

  test('the due-soon window is configurable', () => {
    const a = app({ deadline: '2026-12-24' }); // 14 days away
    assert.equal(buildReminders([a], opts).dueSoon.length, 0);
    assert.equal(buildReminders([a], { ...opts, dueWithinDays: 14 }).dueSoon.length, 1);
  });
});

describe('follow-up reminders', () => {
  test('flags waiting applications that have been silent long enough', () => {
    const quiet = app({ company: 'Quiet', status: 'applied', updated: '2026-12-01' }); // 9 days
    const exact = app({ company: 'Exact', status: 'interview', updated: '2026-12-03' }); // exactly 7 days
    const recent = app({ company: 'Recent', status: 'applied', updated: '2026-12-05' }); // 5 days
    const r = buildReminders([recent, exact, quiet], opts);
    assert.deepEqual(r.needsFollowUp.map((x) => [x.application.company, x.daysSinceUpdate]), [
      ['Quiet', 9],
      ['Exact', 7],
    ]);
  });

  test('only stages where you are waiting for a reply count', () => {
    const old = '2026-11-01';
    const apps = (['wishlist', 'offer', 'rejected', 'withdrawn'] as const).map((status) => app({ status, updated: old }));
    assert.equal(buildReminders(apps, opts).needsFollowUp.length, 0);
    assert.equal(buildReminders([app({ status: 'online_assessment', updated: old })], opts).needsFollowUp.length, 1);
  });

  test('the silence threshold is configurable', () => {
    const a = app({ status: 'applied', updated: '2026-12-08' }); // 2 days
    assert.equal(buildReminders([a], opts).needsFollowUp.length, 0);
    assert.equal(buildReminders([a], { ...opts, staleAfterDays: 2 }).needsFollowUp.length, 1);
  });
});

describe('summary', () => {
  test('counts every status, including zeros, and the active total', () => {
    const s = summarise([
      app({ status: 'wishlist' }),
      app({ status: 'applied' }),
      app({ status: 'applied' }),
      app({ status: 'offer' }),
      app({ status: 'rejected' }),
    ]);
    assert.equal(s.total, 5);
    assert.equal(s.active, 4); // rejected is closed, an open offer still counts
    assert.deepEqual(s.byStatus, {
      wishlist: 1,
      applied: 2,
      online_assessment: 0,
      interview: 0,
      offer: 1,
      rejected: 1,
      withdrawn: 0,
    });
  });

  test('an empty list gives all zeros', () => {
    const s = summarise([]);
    assert.equal(s.total, 0);
    assert.equal(s.active, 0);
    assert.equal(s.byStatus.applied, 0);
  });
});