/** Estimates how much of the free daily LLM allowance is left. */

/** Neurons that Workers AI gives away each UTC day. */
export const FREE_NEURONS = 10_000;

/** Added to the day's count when Cloudflare refuses. No real count comes near it, so it can be taken off again. */
const REFUSED = 1_000_000;

/** Returns the UTC day, on which the allowance resets. */
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * Adds to today's count. If the LLM used any neurons, an earlier refusal no longer holds: around midnight UTC, Cloudflare
 * goes on refusing for a while after the day has changed.
 */
export async function addNeurons(db: D1Database, neurons: number, now = Date.now()): Promise<void> {
  await db
    .prepare(`INSERT INTO allowance VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET neurons = excluded.neurons +
       CASE WHEN excluded.neurons > 0 AND neurons >= ${REFUSED} THEN neurons - ${REFUSED} ELSE neurons END`)
    .bind(dayOf(now), neurons)
    .run();
}

/** Returns the estimated neurons left today. Other use of the same Cloudflare account is not known here. */
export async function neuronsLeft(db: D1Database, now = Date.now()): Promise<number> {
  const used = await db.prepare("SELECT neurons FROM allowance WHERE day = ?").bind(dayOf(now)).first<number>("neurons");
  return Math.max(0, FREE_NEURONS - (used ?? 0));
}

/** Whether an error from Workers AI means that the allowance is used up. If so, nothing is left until the LLM answers again. */
export async function noteIfUsedUp(db: D1Database, error: unknown, now = Date.now()): Promise<boolean> {
  const usedUp = /4006|neurons/i.test(String(error));
  if (usedUp) {
    await db
      .prepare(
        `INSERT INTO allowance VALUES (?, ${REFUSED}) ON CONFLICT (day) DO UPDATE SET neurons = neurons + ${REFUSED}
         WHERE neurons < ${REFUSED}`,
      )
      .bind(dayOf(now))
      .run();
  }
  return usedUp;
}
