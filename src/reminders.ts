import { isFinal } from './domain.js';
import type { Application, Status } from './domain.js';
import { STATUSES } from './domain.js';
import { localDate } from './repo.js';

export interface ReminderOptions {
  today: string; // YYYY-MM-DD
  dueWithinDays: number; // "due soon" window
  staleAfterDays: number; // days of silence before a follow-up is suggested
}

export interface Reminders {
  today: string;
  overdue: { application: Application; daysOverdue: number }[];
  dueSoon: { application: Application; daysLeft: number }[]; // 0 means "due today"
  needsFollowUp: { application: Application; daysSinceUpdate: number }[];
}

export interface Summary {
  total: number;
  active: number; // everything except rejected and withdrawn
  byStatus: Record<Status, number>;
}

/** Stages where you are waiting to hear back, so silence for a while is worth a nudge. */
const WAITING_STATUSES: readonly Status[] = ['applied', 'online_assessment', 'interview'];

/** Whole calendar days from one YYYY-MM-DD date to another (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
}

export function buildReminders(applications: Application[], opts: ReminderOptions): Reminders {
  const overdue: Reminders['overdue'] = [];
  const dueSoon: Reminders['dueSoon'] = [];
  const needsFollowUp: Reminders['needsFollowUp'] = [];

  for (const application of applications) {
    // A deadline only matters while you have not applied yet.
    if (application.status === 'wishlist' && application.deadline) {
      const daysLeft = daysBetween(opts.today, application.deadline);
      if (daysLeft < 0) overdue.push({ application, daysOverdue: -daysLeft });
      else if (daysLeft <= opts.dueWithinDays) dueSoon.push({ application, daysLeft });
    }

    if (WAITING_STATUSES.includes(application.status)) {
      const lastTouched = localDate(new Date(application.updatedAt));
      const daysSinceUpdate = daysBetween(lastTouched, opts.today);
      if (daysSinceUpdate >= opts.staleAfterDays) needsFollowUp.push({ application, daysSinceUpdate });
    }
  }

  // Most urgent first in every list.
  overdue.sort((a, b) => b.daysOverdue - a.daysOverdue);
  dueSoon.sort((a, b) => a.daysLeft - b.daysLeft);
  needsFollowUp.sort((a, b) => b.daysSinceUpdate - a.daysSinceUpdate);

  return { today: opts.today, overdue, dueSoon, needsFollowUp };
}

export function summarise(applications: Application[]): Summary {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<Status, number>;
  for (const a of applications) byStatus[a.status] += 1;
  return {
    total: applications.length,
    active: applications.filter((a) => !isFinal(a.status)).length,
    byStatus,
  };
}