import { eq } from 'drizzle-orm';
import type { Db } from '../db';
import { users } from '../db/schema';
import { newId } from '../ids';
import type { CurrentUser } from './context';

export const DEV_USER = { email: 'dev@local', name: 'Developer' } as const;

/** Creates the single development user on first start and returns it. */
export async function ensureDevUser(db: Db): Promise<CurrentUser> {
  await db
    .insert(users)
    .values({ id: newId(), ...DEV_USER })
    .onConflictDoNothing({ target: users.email });
  const [row] = await db.select().from(users).where(eq(users.email, DEV_USER.email));
  if (!row) throw new Error('could not create the development user');
  return { id: row.id, email: row.email, name: row.name };
}
