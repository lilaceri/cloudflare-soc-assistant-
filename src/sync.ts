/** Keeps the graph in step with the database, in the background and with retries. */
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { type Cypher, connect, copyIncidents, createStructure, findGaps, removeIncidents } from "./graph.ts";
import type { Env } from "./index.ts";
import type { Database } from "./queries.ts";

/** What to copy. Without incidents, the whole graph is checked and repaired. */
export interface SyncRequest {
  incidents?: string[];
  /** Empties the graph first. */
  rebuild?: boolean;
}

/** The part of a Workflow step that is used here. */
export type Step = Pick<WorkflowStep, "do">;

const BATCH = 50;
const TIMEOUT_MS = 30_000;

/** Copies the requested incidents, or checks and repairs everything. */
export async function syncGraph(step: Step, cypher: Cypher, db: Database, request: SyncRequest): Promise<void> {
  let ids = request.incidents;
  if (!ids) {
    if (request.rebuild) await step.do("empty the graph", async () => void (await cypher("MATCH (n) DETACH DELETE n")));
    ids = await step.do("compare with the database", async () => {
      await createStructure(cypher);
      const { outdated, extra } = await findGaps(cypher, db);
      if (extra.length) await removeIncidents(cypher, extra);
      return outdated;
    });
  }
  for (let start = 0; start < ids.length; start += BATCH) {
    const batch = ids.slice(start, start + BATCH);
    await step.do(`copy from ${start + 1}`, () => copyIncidents(cypher, db, batch));
  }
  if (!request.incidents) {
    // Aura pauses a free database that nobody writes to for three days
    await step.do("note the check", async () => void (await cypher("MERGE (c:Check) SET c.checked_at = datetime()")));
  }
}

/** The Workflow that runs syncGraph. Cloudflare retries each failed step. */
export class GraphSync extends WorkflowEntrypoint<Env, SyncRequest> {
  /** Runs one sync, or nothing if no graph is set up. */
  async run(event: WorkflowEvent<SyncRequest>, step: WorkflowStep): Promise<void> {
    const cypher = connect(this.env, TIMEOUT_MS);
    if (cypher) await syncGraph(step, cypher, this.env.DB, event.payload ?? {});
  }
}

/** Starts copying changed incidents. A problem here never stops the change itself: the nightly check repairs it. */
export async function startSync(env: Pick<Env, "GRAPH_SYNC" | "NEO4J_URI">, incidents: string[]): Promise<void> {
  if (!env.NEO4J_URI || !incidents.length) return;
  try {
    await env.GRAPH_SYNC.create({ params: { incidents } });
  } catch (error) {
    console.error("graph sync not started:", error);
  }
}
