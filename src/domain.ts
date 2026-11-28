import { z } from 'zod';
import { ValidationError } from './errors.js';

// ---- Pipeline ---------------------------------------------------------------

export const STATUSES = [
  'wishlist',
  'applied',
  'online_assessment',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const;
export type Status = (typeof STATUSES)[number];

/** The legal pipeline. Rejected and withdrawn are final; an offer can still be declined (withdrawn). */
const TRANSITIONS: Record<Status, readonly Status[]> = {
  wishlist: ['applied', 'withdrawn'],
  applied: ['online_assessment', 'interview', 'offer', 'rejected', 'withdrawn'],
  online_assessment: ['interview', 'rejected', 'withdrawn'],
  interview: ['offer', 'rejected', 'withdrawn'],
  offer: ['withdrawn'],
  rejected: [],
  withdrawn: [],
};

export const canTransition = (from: Status, to: Status): boolean => TRANSITIONS[from].includes(to);
export const isFinal = (status: Status): boolean => TRANSITIONS[status].length === 0;

// ---- Entities ---------------------------------------------------------------

export interface Application {
  id: number;
  company: string;
  role: string;
  location: string | null;
  url: string | null;
  status: Status;
  appliedOn: string | null; // YYYY-MM-DD
  deadline: string | null; // YYYY-MM-DD
  notes: string | null;
  createdAt: string; // ISO timestamp
  updatedAt: string;
}

export interface StatusEvent {
  id: number;
  applicationId: number;
  fromStatus: Status | null; // null for the first event
  toStatus: Status;
  note: string | null;
  at: string;
}

// ---- Input validation (all user input goes through these) --------------------

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // rejects 2027-02-30
}

const dateString = z.string().refine(isRealDate, 'must be a real date written like 2027-03-01');

const text = (max: number) => z.string().trim().max(max);
const requiredText = (max: number) => z.string().trim().min(1, 'is required').max(max);
const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url('must be a valid URL')
  .refine((u) => /^https?:\/\//i.test(u), 'must start with http:// or https://');

/** Empty or whitespace-only strings from forms become null, so "no value" has one representation. */
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    schema.nullish().transform((v) => v ?? null),
  );

const NewApplicationSchema = z.object({
  company: requiredText(100),
  role: requiredText(100),
  location: optional(text(100)),
  url: optional(httpUrl),
  status: z.enum(['wishlist', 'applied']).default('wishlist'),
  appliedOn: optional(dateString),
  deadline: optional(dateString),
  notes: optional(text(2000)),
});
export type NewApplication = z.infer<typeof NewApplicationSchema>;

const UpdateApplicationSchema = z
  .object({
    company: requiredText(100),
    role: requiredText(100),
    location: text(100).nullable(),
    url: httpUrl.nullable(),
    appliedOn: dateString.nullable(),
    deadline: dateString.nullable(),
    notes: text(2000).nullable(),
  })
  .partial()
  .strict(); // unknown keys (for example "status") are rejected, not silently ignored
export type UpdateApplication = z.infer<typeof UpdateApplicationSchema>;

const StatusChangeSchema = z.object({
  status: z.enum(STATUSES),
  note: optional(text(500)),
});
export type StatusChange = z.infer<typeof StatusChangeSchema>;

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ValidationError(
    result.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
  );
}

export const parseNewApplication = (input: unknown) => parse(NewApplicationSchema, input);
export const parseUpdateApplication = (input: unknown) => parse(UpdateApplicationSchema, input);
export const parseStatusChange = (input: unknown) => parse(StatusChangeSchema, input);