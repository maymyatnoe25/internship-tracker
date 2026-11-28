# Internship Tracker

Track internship applications through every stage (wishlist, applied, online assessment, interview, offer), with deadlines,
a full status history and notes. Built in TypeScript on Node.js with SQLite.

I built it because I needed it: I am applying to several companies at once and spreadsheets do not warn me about deadlines
or remember what happened at each stage.

## Status

- [x] **Step 1: core model.** Validated input, legal pipeline, SQLite storage with status history, 30 tests.
- [ ] Step 2: REST API
- [ ] Step 3: deadline and follow-up reminders
- [ ] Step 4: CSV export
- [ ] Step 5: web interface
- [ ] Step 6: CI, Docker, final README

## Run the tests

Requires Node.js 22.13 or newer. In a terminal, run these three commands:

    npm install
    npm run typecheck
    npm test

## Design notes

- **One legal pipeline** (`src/domain.ts`). The status can only move along allowed paths (for example `interview` to `offer`,
  never back to `applied`). Rejected and withdrawn are final.
- **Every status change is recorded** in `status_events` with a timestamp and optional note, so the timeline is never lost.
- **All input is validated with zod** before it reaches the database. Blank strings become `null`, dates must be real
  calendar dates, URLs must be http(s).
- **No SQL built from user input.** Values are bound parameters; the only dynamic SQL (partial updates) uses a fixed
  whitelist of column names. Search escapes `%` and `_`. Tests include an injection attempt.
- **Status changes are transactional** and guarded with `WHERE status = <the status I read>`, so two changes cannot silently
  overwrite each other.
- **The clock is injected** into the repository, so tests control "today" instead of depending on the real date.