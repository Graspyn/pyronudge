import { v7 } from 'uuid';
import { z } from 'zod';

export const newId = (): string => v7();

const uuid = z.uuid();
/** Ids from the URL. Anything that is not a UUID cannot name a row, so callers answer 404 for it. */
export const isId = (v: unknown): v is string => uuid.safeParse(v).success;
