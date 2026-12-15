import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { STATUSES, parseNewApplication, parseStatusChange, parseUpdateApplication } from './domain.js';
import type { Status } from './domain.js';
import { ValidationError } from './errors.js';
import { applicationsToCsv } from './export.js';
import { Router } from './http.js';
import { buildReminders, summarise } from './reminders.js';
import { localDate } from './repo.js';
import type { ApplicationRepo, ListFilter } from './repo.js';

/** Turn the :id from the URL into a number, or reject it with a 400. */
function parseId(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new ValidationError([{ field: 'id', message: 'must be a positive whole number' }]);
  }
  return n;
}

/** Read ?status=...&q=... from the URL. */
function parseListFilter(query: URLSearchParams): ListFilter {
  const filter: ListFilter = {};
  const status = query.get('status');
  if (status) {
    if (!(STATUSES as readonly string[]).includes(status)) {
      throw new ValidationError([{ field: 'status', message: `must be one of: ${STATUSES.join(', ')}` }]);
    }
    filter.status = status as Status;
  }
  const q = query.get('q');
  if (q) filter.q = q;
  return filter;
}

/** Read a whole-number query setting such as ?days=14, with a default and allowed range. */
function parseIntParam(query: URLSearchParams, name: string, fallback: number, min: number, max: number): number {
  const raw = query.get(name);
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ValidationError([{ field: name, message: `must be a whole number from ${min} to ${max}` }]);
  }
  return n;
}

/** `clock` supplies "now". Tests pass a fixed clock so reminders do not depend on the real date. */
export function createApp(repo: ApplicationRepo, clock: () => Date = () => new Date()): Server {
  const router = new Router();

  router.add('GET', '/health', () => ({ status: 200, body: { status: 'ok' } }));

  router.add('GET', '/applications', (ctx) => ({
    status: 200,
    body: repo.list(parseListFilter(ctx.query)),
  }));

  router.add('POST', '/applications', (ctx) => ({
    status: 201,
    body: repo.create(parseNewApplication(ctx.body)),
  }));

  router.add('GET', '/applications/:id', (ctx) => ({
    status: 200,
    body: repo.get(parseId(ctx.params.id)),
  }));

  router.add('PATCH', '/applications/:id', (ctx) => ({
    status: 200,
    body: repo.update(parseId(ctx.params.id), parseUpdateApplication(ctx.body)),
  }));

  router.add('DELETE', '/applications/:id', (ctx) => {
    repo.remove(parseId(ctx.params.id));
    return { status: 204 };
  });

  router.add('POST', '/applications/:id/status', (ctx) => ({
    status: 200,
    body: repo.changeStatus(parseId(ctx.params.id), parseStatusChange(ctx.body)),
  }));

  router.add('GET', '/applications/:id/history', (ctx) => ({
    status: 200,
    body: repo.history(parseId(ctx.params.id)),
  }));

  router.add('GET', '/reminders', (ctx) => ({
    status: 200,
    body: buildReminders(repo.list(), {
      today: localDate(clock()),
      dueWithinDays: parseIntParam(ctx.query, 'days', 7, 1, 90),
      staleAfterDays: parseIntParam(ctx.query, 'staleDays', 7, 1, 90),
    }),
  }));
    router.add('GET', '/export/applications.csv', (ctx) => ({
    status: 200,
    file: {
      contentType: 'text/csv; charset=utf-8',
      filename: `applications-${localDate(clock())}.csv`,
      content: applicationsToCsv(repo.list(parseListFilter(ctx.query))),
    },
  }));
  router.add('GET', '/summary', () => ({
    status: 200,
    body: summarise(repo.list()),
  }));

  return createServer((req, res) => {
    void router.handle(req, res);
  });
}