# Internship Tracker

Track internship applications through every stage (wishlist, applied, online assessment, interview, offer), with deadlines,
a full status history and notes. Built in TypeScript on Node.js with SQLite.

I built it because I needed it: I am applying to several companies at once and spreadsheets do not warn me about deadlines
or remember what happened at each stage.

## Status

- [x] **Step 1: core model.** Validated input, legal pipeline, SQLite storage with status history, 30 tests.
- [x] **Step 2: REST API.** Eight endpoints, consistent JSON errors, 46 tests in total.
- [x] **Step 3: reminders.** Overdue and upcoming deadlines, follow-up nudges, status summary. 63 tests in total.
- [x] **Step 4: CSV export.** Spreadsheet download with correct quoting and CSV-injection protection. 82 tests in total.
- [ ] Step 5: web interface
- [ ] Step 6: CI, Docker, final README

## Run the tests

Requires Node.js 22.13 or newer. In a terminal, run these three commands:

    npm install
    npm run typecheck
    npm test
## Run the API

    npm start

The API runs at http://127.0.0.1:3000 and saves data to `tracker.db`. It only accepts connections from your own computer.
Set `PORT` or `DB_PATH` to change the port or data file.

| Method and path | What it does |
|---|---|
| `GET /health` | Check the server is running |
| `GET /applications` | List applications. Optional `?status=applied` and `?q=experian` |
| `POST /applications` | Add an application |
| `GET /applications/:id` | Show one application |
| `PATCH /applications/:id` | Edit fields (send `null` to clear one) |
| `DELETE /applications/:id` | Delete an application |
| `POST /applications/:id/status` | Move it along the pipeline, with an optional note |
| `GET /applications/:id/history` | Show every status change |
| `GET /reminders` | Overdue deadlines, deadlines due soon, and applications that need a follow-up. Optional `?days=7` and `?staleDays=7` |
| `GET /summary` | How many applications are in each status |
| `GET /export/applications.csv` | Download applications as a CSV file. Supports the same `?status=` and `?q=` filters as the list |
Errors always look like `{ "error": { "code": "validation_error", "message": "...", "issues": [...] } }`.
Status codes: 400 invalid input, 404 not found, 409 illegal status move.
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
- **One place for errors.** Routes just call the repository. A single function maps domain errors to HTTP codes, so
  every endpoint reports problems the same way and internal details never reach the client.
  - **Reminder logic is a pure function** (`src/reminders.ts`): it takes applications plus "today" and returns the reminders,
  with no database or clock inside, so it is tested directly, including the edge days (exactly 7 days, month ends, leap years).
- **Rules:** a deadline only matters while an application is still in `wishlist`. A follow-up is suggested after 7 quiet days
  in `applied`, `online_assessment` or `interview`. Any edit counts as activity.
  - **CSV injection is neutralised.** A cell starting with `=`, `+`, `-` or `@` would run as a formula in Excel, so such cells
  get a leading apostrophe. Trade-off: a note that legitimately starts with `-` shows an apostrophe.
- **CSV is written to the standard:** fields containing commas, quotes or line breaks are quoted, quotes are doubled, rows
  end in CRLF, and a UTF-8 marker keeps non-English characters correct in Excel. A round-trip test proves tricky values
  survive being written and read back.
- **Download responses are locked down:** `Content-Disposition: attachment`, `nosniff` and `no-store`, and the file name is
  built by the server, never from user input.