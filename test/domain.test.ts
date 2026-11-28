import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, canTransition, isFinal, parseNewApplication, parseStatusChange, parseUpdateApplication } from '../src/domain.js';
import { ValidationError } from '../src/errors.js';

describe('pipeline', () => {
  test('allows the normal journey', () => {
    assert.ok(canTransition('wishlist', 'applied'));
    assert.ok(canTransition('applied', 'online_assessment'));
    assert.ok(canTransition('online_assessment', 'interview'));
    assert.ok(canTransition('interview', 'offer'));
    assert.ok(canTransition('offer', 'withdrawn')); // declining an offer
  });

  test('allows shortcuts that really happen (applied straight to interview or offer)', () => {
    assert.ok(canTransition('applied', 'interview'));
    assert.ok(canTransition('applied', 'offer'));
  });

  test('rejects going backwards and leaving final states', () => {
    assert.ok(!canTransition('interview', 'applied'));
    assert.ok(!canTransition('wishlist', 'interview'));
    for (const to of STATUSES) {
      assert.ok(!canTransition('rejected', to));
      assert.ok(!canTransition('withdrawn', to));
    }
  });

  test('only rejected and withdrawn are final', () => {
    assert.deepEqual(STATUSES.filter(isFinal), ['rejected', 'withdrawn']);
  });
});

describe('new application validation', () => {
  test('accepts a minimal application and fills defaults', () => {
    const a = parseNewApplication({ company: 'Experian', role: 'AI Developer Intern' });
    assert.equal(a.status, 'wishlist');
    assert.equal(a.location, null);
    assert.equal(a.deadline, null);
  });

  test('trims text and turns empty strings into null', () => {
    const a = parseNewApplication({ company: '  Exact  ', role: 'Intern', location: '', notes: '   ' });
    assert.equal(a.company, 'Exact');
    assert.equal(a.location, null);
    assert.equal(a.notes, null);
  });

  test('rejects missing company, bad URL and bad dates', () => {
    for (const bad of [
      { role: 'x' },
      { company: '   ', role: 'x' },
      { company: 'A', role: 'x', url: 'not a url' },
      { company: 'A', role: 'x', url: 'javascript:alert(1)' },
      { company: 'A', role: 'x', deadline: '2027-02-30' },
      { company: 'A', role: 'x', deadline: '01/03/2027' },
    ]) {
      assert.throws(() => parseNewApplication(bad), ValidationError, JSON.stringify(bad));
    }
  });

  test('cannot create an application directly in a later stage', () => {
    assert.throws(() => parseNewApplication({ company: 'A', role: 'x', status: 'offer' }), ValidationError);
  });

  test('error lists the offending field', () => {
    try {
      parseNewApplication({ company: '', role: 'x' });
      assert.fail('should throw');
    } catch (e) {
      assert.ok(e instanceof ValidationError);
      assert.equal(e.issues[0]?.field, 'company');
    }
  });
});

describe('update and status-change validation', () => {
  test('update accepts a partial patch and null to clear a field', () => {
    assert.deepEqual(parseUpdateApplication({ deadline: null }), { deadline: null });
    assert.deepEqual(parseUpdateApplication({ notes: 'follow up Monday' }), { notes: 'follow up Monday' });
  });

  test('update refuses to change status (it has its own endpoint) or unknown fields', () => {
    assert.throws(() => parseUpdateApplication({ status: 'offer' }), ValidationError);
    assert.throws(() => parseUpdateApplication({ salary: 5000 }), ValidationError);
  });

  test('status change needs a real status', () => {
    assert.deepEqual(parseStatusChange({ status: 'interview', note: 'Round 1 on Friday' }), {
      status: 'interview',
      note: 'Round 1 on Friday',
    });
    assert.throws(() => parseStatusChange({ status: 'hired' }), ValidationError);
  });
});