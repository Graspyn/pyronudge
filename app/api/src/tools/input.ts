import type { z } from 'zod';
import { badRequest } from '../errors';

/** Parses tool input with a zod schema; a mismatch is a 400 that names the fields. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input ?? {});
  if (r.success) return r.data;
  const details = r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  throw badRequest(details[0] ?? 'Invalid input', details);
}
