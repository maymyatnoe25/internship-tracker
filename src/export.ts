import { UTF8_BOM, toCsv } from './csv.js';
import type { Application } from './domain.js';

const HEADERS = [
  'ID',
  'Company',
  'Role',
  'Location',
  'URL',
  'Status',
  'Applied on',
  'Deadline',
  'Notes',
  'Created',
  'Updated',
];

export function applicationsToCsv(applications: Application[]): string {
  const rows = applications.map((a) => [
    a.id,
    a.company,
    a.role,
    a.location,
    a.url,
    a.status,
    a.appliedOn,
    a.deadline,
    a.notes,
    a.createdAt,
    a.updatedAt,
  ]);
  return UTF8_BOM + toCsv(HEADERS, rows);
}