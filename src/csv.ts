/** Characters that make Excel, Google Sheets and LibreOffice treat a cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * CSV injection defence. If a cell starts with = + - @ (or a tab/return), a spreadsheet may run it as a
 * formula, for example =HYPERLINK(...) or =cmd|... . A leading apostrophe forces it to be plain text.
 */
export function neutraliseFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** Turn one value into one CSV cell: neutralise formulas, then quote if it contains , " or a line break. */
export function escapeCell(value: string | number | null): string {
  if (value === null) return '';
  let cell = typeof value === 'number' ? String(value) : neutraliseFormula(value);
  if (/[",\r\n]/.test(cell)) {
    cell = `"${cell.replace(/"/g, '""')}"`; // a quote inside quotes is written as two quotes
  }
  return cell;
}

/** Build CSV text: a header row plus data rows, joined with CRLF as the CSV standard (RFC 4180) says. */
export function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  return [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
}

/** Byte-order mark: tells Excel the file is UTF-8, so names like "Nurul Aina binti Ahmad" or "Ünal" display correctly. */
export const UTF8_BOM = '\uFEFF';