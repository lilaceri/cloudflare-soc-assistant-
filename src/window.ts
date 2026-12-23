/** The Window Durable Object: holds the last 60 s of traffic and scores it every 5 s. */

import { DurableObject } from "cloudflare:workers";
import { findAlerts } from "./detect.ts";
import { saveAlerts } from "./incidents.ts";
import type { Env } from "./index.ts";
import { cleanBatch, type StoredEvent } from "./ingest.ts";
import type { Model } from "./score.ts";
import type { WindowStatus } from "./shared.ts";
import { startSync } from "./sync.ts";

/** Traffic from the simulator, up to a point on its clock. */
export interface Batch {
  /** The simulation run. A new run clears the window. */
  run: string;
  /** The simulator's clock in milliseconds. The batch holds all traffic since the previous batch. */
  clock: number;
  events: unknown[];
}

const WINDOW_MS = 60_000;
const ROUND_MS = 5_000;

type State = { run: string; clock: number; scored: number; delayed: number; seen: number };

export class Window extends DurableObject<Env> {
  private readonly sql = this.ctx.storage.sql;
  private model?: Model;
  private round: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // One row per batch, not per event, to stay within the free allowance of row writes
    this.sql.exec("CREATE TABLE IF NOT EXISTS batches (clock INTEGER PRIMARY KEY, events TEXT NOT NULL)");
    // seen is the clock at the last scoring round
    this.sql.exec("CREATE TABLE IF NOT EXISTS state (run TEXT, clock INTEGER, scored INTEGER, delayed INTEGER, seen INTEGER)");
  }

  /** Stores a batch before returning. Traffic that was already received is ignored, so sending again is safe. */
  async ingest(batch: Batch): Promise<void> {
    const events = cleanBatch(batch.events);
    this.ctx.storage.transactionSync(() => {
      if (this.state()?.run !== batch.run) {
        this.sql.exec("DELETE FROM batches");
        this.sql.exec("DELETE FROM state");
        this.sql.exec("INSERT INTO state VALUES (?, -1, 0, 0, -1)", batch.run);
      }
      const { clock } = this.state() as State;
      if (batch.clock <= clock) return;
      const fresh = events.filter((event) => event.offset_ms > clock);
      this.sql.exec("INSERT INTO batches VALUES (?, ?)", batch.clock, JSON.stringify(fresh));
      this.sql.exec("UPDATE state SET clock = ?", batch.clock);
    });
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + ROUND_MS);
  }

  /** Forgets all traffic, after any scoring round that is still saving. */
  async clear(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.round;
    await this.ctx.storage.deleteAlarm(); // that round may have planned another
    this.sql.exec("DELETE FROM batches");
    this.sql.exec("DELETE FROM state");
  }

  /** Runs one scoring round. */
  async alarm(): Promise<void> {
    this.round = this.scoreRound();
    await this.round;
  }

  /** Scores the windows that ended since the last round, and saves what the model flags. */
  private async scoreRound(): Promise<void> {
    const state = this.state();
    if (!state) return;
    const { run, clock, scored } = state;
    const ended = clock === state.seen; // no traffic since the last round, so finish the current 5 s too
    const until = (Math.floor(clock / ROUND_MS) + (ended ? 1 : 0)) * ROUND_MS;
    let delayed = false;
    try {
      const rows = this.sql.exec<{ events: string }>("SELECT events FROM batches ORDER BY clock").toArray();
      const events = rows.flatMap((row) => JSON.parse(row.events) as StoredEvent[]);
      const model = await this.loadModel();
      const changed = await saveAlerts(this.env.DB, model, run, findAlerts(model, events, scored, until), events, Date.now());
      this.ctx.waitUntil(startSync(this.env, changed));
    } catch (error) {
      console.error("scoring failed, will retry:", error);
      delayed = true;
    }
    // Another batch, or a new run, may have arrived while saving
    this.sql.exec("UPDATE state SET delayed = ?, seen = ? WHERE run = ?", Number(delayed), clock, run);
    if (!delayed && this.state()?.run === run) {
      this.sql.exec("UPDATE state SET scored = ?", until);
      this.sql.exec("DELETE FROM batches WHERE clock < ?", until + ROUND_MS - WINDOW_MS);
    }
    if (!ended || delayed) await this.ctx.storage.setAlarm(Date.now() + ROUND_MS);
  }

  /** Returns how far detection has got. */
  async status(): Promise<WindowStatus> {
    const { run, clock, scored, delayed } = this.state() ?? { run: "", clock: 0, scored: 0, delayed: 0 };
    return { run, clock, scored, delayed: Boolean(delayed) };
  }

  /** Returns the saved state, or undefined before the first batch. */
  private state(): State | undefined {
    return this.sql.exec<State>("SELECT * FROM state").toArray()[0];
  }

  /** Reads the exported model once. */
  private async loadModel(): Promise<Model> {
    if (!this.model) {
      const response = await this.env.ASSETS.fetch("https://assets/detector.json");
      if (!response.ok) throw new Error("detector.json is missing; run npm run assets");
      this.model = await response.json<Model>();
    }
    return this.model;
  }
}
