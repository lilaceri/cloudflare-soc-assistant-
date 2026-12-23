/** Estimates how much of the free daily LLM allowance is left. */

/** Neurons that Workers AI gives away each UTC day. */
export const FREE_NEURONS = 10_000;

/** Returns the UTC day, on which the allowance resets. */
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Adds to today's count. */
export async function addNeurons(db: D1Database, neurons: number, now = Date.now()): Promise<void> {
  await db
    .prepare("INSERT INTO allowance VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET neurons = neurons + excluded.neurons")
    .bind(dayOf(now), neurons)
    .run();
}

/** Returns the estimated neurons left today. Other use of the same Cloudflare account is not known here. */
export async function neuronsLeft(db: D1Database, now = Date.now()): Promise<number> {
  const used = await db.prepare("SELECT neurons FROM allowance WHERE day = ?").bind(dayOf(now)).first<number>("neurons");
  return Math.max(0, FREE_NEURONS - (used ?? 0));
}

/** Whether an error from Workers AI means that the allowance is used up. If so, nothing is left until tomorrow. */
export async function noteIfUsedUp(db: D1Database, error: unknown, now = Date.now()): Promise<boolean> {
  const usedUp = /4006|neurons/i.test(String(error));
  if (usedUp) await addNeurons(db, FREE_NEURONS, now);
  return usedUp;
}
