import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { UTF8_BOM, escapeCell, neutraliseFormula, toCsv } from '../src/csv.js';
import type { Application } from '../src/domain.js';
import { applicationsToCsv } from '../src/export.js';

/** A small CSV reader used only to prove that what we write can be read back unchanged. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return rows;
}

describe('escapeCell', () => {
  test('plain text and numbers are left alone, null becomes empty', () => {
    assert.equal(escapeCell('Experian'), 'Experian');
    assert.equal(escapeCell(42), '42');
    assert.equal(escapeCell(null), '');
  });

  test('quotes cells containing commas, quotes or line breaks', () => {
    assert.equal(escapeCell('Kuala Lumpur, Malaysia'), '"Kuala Lumpur, Malaysia"');
    assert.equal(escapeCell('line one\nline two'), '"line one\nline two"');
    assert.equal(escapeCell('windows\r\nbreak'), '"windows\r\nbreak"');
  });

  test('doubles quotes inside a quoted cell', () => {
    assert.equal(escapeCell('She said "hello"'), '"She said ""hello"""');
  });
});

describe('CSV injection defence', () => {
  test('a leading = + - @ tab or return gets an apostrophe', () => {
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\tcmd', '\rcmd']) {
      assert.equal(neutraliseFormula(bad), `'${bad}`, JSON.stringify(bad));
    }
  });

  test('ordinary text, and = or - in the middle, are untouched', () => {
    for (const ok of ['Experian', 'a=b', 'part-time', 'email me@x.com', '2026-12-20', 'http://example.com']) {
      assert.equal(neutraliseFormula(ok), ok);
    }
  });

  test('a dangerous formula is neutralised and still quoted correctly', () => {
    assert.equal(
      escapeCell('=HYPERLINK("http://evil.example","Click me")'),
      '"\'=HYPERLINK(""http://evil.example"",""Click me"")"',
    );
  });
});

describe('toCsv', () => {
  test('writes a header row, CRLF line endings and a trailing newline', () => {
    assert.equal(toCsv(['A', 'B'], [['1', 'x,y'], [null, '3']]), 'A,B\r\n1,"x,y"\r\n,3\r\n');
  });

  test('no rows still gives the header', () => {
    assert.equal(toCsv(['A', 'B'], []), 'A,B\r\n');
  });

  test('tricky values survive a write then read round trip', () => {
    const tricky = ['plain', 'a,b', 'say "hi"', 'two\nlines', '', 'ends with comma,', '"', ',,,'];
    const parsed = parseCsv(toCsv(['H'], tricky.map((t) => [t])));
    assert.deepEqual(parsed.slice(1).map((r) => r[0]), tricky);
  });
});

describe('applicationsToCsv', () => {
  const sample = (over: Partial<Application> = {}): Application => ({
    id: 1,
    company: 'Experian',
    role: 'AI Developer Intern',
    location: 'Cyberjaya',
    url: 'https://example.com/job',
    status: 'applied',
    appliedOn: '2026-12-01',
    deadline: null,
    notes: null,
    createdAt: '2026-12-01T02:00:00.000Z',
    updatedAt: '2026-12-01T02:00:00.000Z',
    ...over,
  });

  test('starts with the UTF-8 marker and a header row', () => {
    const csv = applicationsToCsv([]);
    assert.ok(csv.startsWith(UTF8_BOM));
    assert.equal(csv.slice(1), 'ID,Company,Role,Location,URL,Status,Applied on,Deadline,Notes,Created,Updated\r\n');
  });

  test('writes one row per application with empty cells for missing values', () => {
    const rows = parseCsv(applicationsToCsv([sample()]).slice(1));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[1], [
      '1',
      'Experian',
      'AI Developer Intern',
      'Cyberjaya',
      'https://example.com/job',
      'applied',
      '2026-12-01',
      '',
      '',
      '2026-12-01T02:00:00.000Z',
      '2026-12-01T02:00:00.000Z',
    ]);
  });

  test('notes with commas, quotes and line breaks stay in one cell', () => {
    const notes = 'Call Aina, ask about "start date"\nthen email HR';
    const rows = parseCsv(applicationsToCsv([sample({ notes })]).slice(1));
    assert.equal(rows[1]?.[8], notes);
  });

  test('a malicious company name cannot become a formula', () => {
    const rows = parseCsv(applicationsToCsv([sample({ company: '=cmd|\' /C calc\'!A0' })]).slice(1));
    assert.ok(rows[1]?.[1]?.startsWith("'="));
  });
});