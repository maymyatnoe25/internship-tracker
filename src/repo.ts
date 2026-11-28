import { queryAll, queryOne, run, withTransaction } from './db.js';
import type { DB } from './db.js';
import { canTransition } from './domain.js';
import type { Application, NewApplication, Status, StatusChange, StatusEvent, UpdateApplication } from './domain.js';
import { InvalidTransitionError, NotFoundError } from './errors.js';

interface AppRow {
  id: number;
  company: string;
  role: string;
  location: string | null;
  url: string | null;
  status: Status;
  applied_on: string | null;
  deadline: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}
interface EventRow {
  id: number;
  application_id: number;
  from_status: Status | null;
  to_status: Status;
  note: string | null;
  at: string;
}

const COLUMNS = 'id, company, role, location, url, status, applied_on, deadline, notes, created_at, updated_at';

const toApplication = (r: AppRow): Application => ({
  id: r.id,
  company: r.company,
  role: r.role,
  location: r.location,
  url: r.url,
  status: r.status,
  appliedOn: r.applied_on,
  deadline: r.deadline,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toEvent = (r: EventRow): StatusEvent => ({
  id: r.id,
  applicationId: r.application_id,
  fromStatus: r.from_status,
  toStatus: r.to_status,
  note: r.note,
  at: r.at,
});

/** Local calendar date as YYYY-MM-DD (not UTC, so it is right for Malaysia in the evening too). */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Maps editable fields to column names. A fixed whitelist: user input never becomes SQL text. */
const EDITABLE: Record<keyof UpdateApplication, string> = {
  company: 'company',
  role: 'role',
  location: 'location',
  url: 'url',
  appliedOn: 'applied_on',
  deadline: 'deadline',
  notes: 'notes',
};

export interface ListFilter {
  status?: Status;
  q?: string; // matches company or role, case-insensitive
}

export class ApplicationRepo {
  /** `clock` is injectable so tests can control "now". */
  constructor(
    private readonly db: DB,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  create(input: NewApplication): Application {
    return withTransaction(this.db, () => {
      const now = this.clock();
      const iso = now.toISOString();
      const appliedOn = input.appliedOn ?? (input.status === 'applied' ? localDate(now) : null);
      const { lastId } = run(
        this.db,
        `INSERT INTO applications
           (company, role, location, url, status, applied_on, deadline, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.company,
        input.role,
        input.location,
        input.url,
        input.status,
        appliedOn,
        input.deadline,
        input.notes,
        iso,
        iso,
      );
      run(
        this.db,
        'INSERT INTO status_events (application_id, from_status, to_status, note, at) VALUES (?, NULL, ?, NULL, ?)',
        lastId,
        input.status,
        iso,
      );
      return this.get(lastId);
    });
  }

  get(id: number): Application {
    const row = queryOne<AppRow>(this.db, `SELECT ${COLUMNS} FROM applications WHERE id = ?`, id);
    if (!row) throw new NotFoundError('Application', id);
    return toApplication(row);
  }

  list(filter: ListFilter = {}): Application[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.status) {
      where.push('status = ?');
      params.push(filter.status);
    }
    if (filter.q?.trim()) {
      // Escape LIKE wildcards so searching for "100%" matches the text "100%", not everything.
      const pattern = `%${filter.q.trim().replace(/[\\%_]/g, '\\$&')}%`;
      where.push("(company LIKE ? ESCAPE '\\' OR role LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern);
    }
    const sql = `SELECT ${COLUMNS} FROM applications ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY updated_at DESC, id DESC`;
    return queryAll<AppRow>(this.db, sql, ...params).map(toApplication);
  }

  update(id: number, patch: UpdateApplication): Application {
    this.get(id); // 404 if missing
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    for (const key of Object.keys(EDITABLE) as (keyof UpdateApplication)[]) {
      const value = patch[key];
      if (value !== undefined) {
        sets.push(`${EDITABLE[key]} = ?`);
        params.push(value);
      }
    }
    if (sets.length > 0) {
      sets.push('updated_at = ?');
      params.push(this.clock().toISOString());
      run(this.db, `UPDATE applications SET ${sets.join(', ')} WHERE id = ?`, ...params, id);
    }
    return this.get(id);
  }

  changeStatus(id: number, change: StatusChange): Application {
    return withTransaction(this.db, () => {
      const current = this.get(id);
      if (!canTransition(current.status, change.status)) {
        throw new InvalidTransitionError(current.status, change.status);
      }
      const now = this.clock();
      const iso = now.toISOString();
      const appliedOn = current.appliedOn ?? (change.status === 'applied' ? localDate(now) : null);
      // "AND status = ?" means a concurrent change cannot be silently overwritten.
      const { changes } = run(
        this.db,
        'UPDATE applications SET status = ?, applied_on = ?, updated_at = ? WHERE id = ? AND status = ?',
        change.status,
        appliedOn,
        iso,
        id,
        current.status,
      );
      if (changes !== 1) throw new InvalidTransitionError(current.status, change.status);
      run(
        this.db,
        'INSERT INTO status_events (application_id, from_status, to_status, note, at) VALUES (?, ?, ?, ?, ?)',
        id,
        current.status,
        change.status,
        change.note,
        iso,
      );
      return this.get(id);
    });
  }

  history(id: number): StatusEvent[] {
    this.get(id);
    return queryAll<EventRow>(
      this.db,
      'SELECT id, application_id, from_status, to_status, note, at FROM status_events WHERE application_id = ? ORDER BY id',
      id,
    ).map(toEvent);
  }

  remove(id: number): void {
    const { changes } = run(this.db, 'DELETE FROM applications WHERE id = ?', id);
    if (changes !== 1) throw new NotFoundError('Application', id);
  }
}