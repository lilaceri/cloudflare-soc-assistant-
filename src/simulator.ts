/** The Simulator Durable Object: plays recorded traffic into the window as a live stream. */

import { DurableObject } from "cloudflare:workers";
import { type History, restore } from "./demo.ts";
import type { Env } from "./index.ts";
import type { SentEvent } from "./ingest.ts";
import type { SimulatorStatus } from "./shared.ts";

/** Scenarios that can be injected: attacks, then unusual but harmless traffic. */
export const SCENARIOS = [
  "brute_force",
  "command_injection",
  "config_probe",
  "credential_stuffing",
  "distributed_stuffing",
  "error_fuzzing",
  "forced_browsing",
  "http_flood",
  "object_id_enumeration",
  "path_scanning",
  "path_traversal",
  "prompt_injection",
  "scraping",
  "serialised_object",
  "slow_scan",
  "sql_injection",
  "ssrf",
  "stock_hoarding",
  "voucher_guessing",
  "vulnerable_component_probe",
  "xss",
  "authorised_scan",
  "broken_client_retry",
  "broken_links",
  "flash_sale",
  "forgotten_password",
];
const TICK_MS = 2_000;
const CHUNK_MS = 300_000; // each recorded file holds five minutes
const LONGEST_RUN_MS = 7_200_000;
const LONGEST_GAP_MS = 10_000;

interface State {
  running: boolean;
  run: string;
  clock: number;
  speed: number;
  /** Real time at the last batch. */
  last: number;
  /** Injected scenarios, and when on the clock they start. The next tick sets the start. */
  injections: { scenario: string; at?: number }[];
}

export class Simulator extends DurableObject<Env> {
  private readonly kv = this.ctx.storage.kv;
  /** The files read last, so that each is not unpacked every two seconds. */
  private files = new Map<string, SentEvent[] | null>();

  /** Starts a new run from the beginning of the recording. */
  async start(speed: number): Promise<SimulatorStatus> {
    checkSpeed(speed);
    const run = crypto.randomUUID().slice(0, 8);
    this.kv.put<State>("state", { running: true, run, clock: 0, speed, last: Date.now(), injections: [] });
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
    return this.status();
  }

  /** Stops the stream. */
  async stop(): Promise<SimulatorStatus> {
    this.update({ running: false });
    await this.ctx.storage.deleteAlarm();
    return this.status();
  }

  /** Stops the stream and sets the demo back to its starting state. It runs here because a Worker has too little computing time. */
  async resetDemo(): Promise<void> {
    const response = await this.env.ASSETS.fetch("https://assets/history.json");
    if (!response.ok) throw new Error("history.json is missing; run npm run assets");
    const history = await response.json<History>();
    await this.stop();
    this.kv.delete("state");
    await this.env.WINDOW.get(this.env.WINDOW.idFromName("live")).clear();
    await restore(this.env.DB, this.env.CHAT, history, Date.now());
  }

  /** Changes how many times faster than real time the stream plays. */
  async setSpeed(speed: number): Promise<SimulatorStatus> {
    checkSpeed(speed);
    this.update({ speed });
    return this.status();
  }

  /** Mixes one attack scenario into the running stream, starting now. */
  async inject(scenario: string): Promise<SimulatorStatus> {
    const state = this.state();
    if (!state?.running) throw new Error("the simulator is not running");
    if (!SCENARIOS.includes(scenario)) throw new Error("unknown scenario");
    this.update({ injections: [...state.injections, { scenario }] });
    return this.status();
  }

  /** Sends the traffic that is due. */
  async alarm(): Promise<void> {
    const state = this.state();
    if (!state?.running) return;
    const { run, clock } = state;
    const injections = state.injections.map((injection) => ({ at: clock + 1, ...injection }));
    this.update({ injections });
    const now = Date.now();
    const until = Math.min(clock + Math.min(now - state.last, LONGEST_GAP_MS) * state.speed, LONGEST_RUN_MS);
    try {
      const { events, ended } = await this.due(clock || -1, until, injections); // -1 includes an event at 0
      await this.env.WINDOW.get(this.env.WINDOW.idFromName("live")).ingest({ run, clock: until, events });
      if (this.state()?.run !== run) return; // restarted in the meantime
      this.update({ clock: until, last: now });
      if (ended) this.update({ running: false });
    } catch (error) {
      console.error("traffic not delivered, will send it again:", error);
    }
    if (this.state()?.running) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  /** Returns what the simulator is doing. */
  async status(): Promise<SimulatorStatus> {
    const { running, run, clock, speed, injections } = this.state() ?? {
      running: false,
      run: "",
      clock: 0,
      speed: 1,
      injections: [],
    };
    return { running, run, clock, speed, injected: injections.map((injection) => injection.scenario) };
  }

  /** Returns the saved state, or undefined before the first run. */
  private state(): State | undefined {
    return this.kv.get<State>("state");
  }

  /** Changes part of the saved state, if there has been a run. */
  private update(changes: Partial<State>): void {
    const state = this.state();
    if (state) this.kv.put<State>("state", { ...state, ...changes });
  }

  /** Returns the events after `from` up to `until`, in order, and whether the recording has ended. */
  private async due(
    from: number,
    until: number,
    injections: State["injections"],
  ): Promise<{ events: SentEvent[]; ended: boolean }> {
    const isDue = (event: SentEvent) => event.offset_ms > from && event.offset_ms <= until;
    const events: SentEvent[] = [];
    const files = new Map<string, SentEvent[] | null>();
    let ended = until >= LONGEST_RUN_MS;
    for (let chunk = Math.floor(Math.max(from, 0) / CHUNK_MS); chunk <= Math.floor(until / CHUNK_MS); chunk++) {
      const name = `stream/events-${String(chunk).padStart(3, "0")}`;
      const recorded = await this.read(name);
      files.set(name, recorded);
      if (recorded) events.push(...recorded.filter(isDue));
      else ended = true;
    }
    for (const { scenario, at = 0 } of injections) {
      const recorded = await this.read(`scenarios/${scenario}`);
      files.set(`scenarios/${scenario}`, recorded);
      events.push(...(recorded ?? []).map((event) => ({ ...event, offset_ms: event.offset_ms + at })).filter(isDue));
    }
    this.files = files;
    return { events: events.sort((a, b) => a.offset_ms - b.offset_ms), ended };
  }

  /** Reads a recorded file, or returns null if there is none. */
  private async read(name: string): Promise<SentEvent[] | null> {
    const cached = this.files.get(name);
    if (cached !== undefined) return cached;
    const response = await this.env.ASSETS.fetch(`https://assets/${name}.ndjson.gz`);
    if (response.status === 404) return null;
    if (!response.ok || !response.body) throw new Error(`could not read ${name}`);
    const text = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).text();
    return text
      .split("\n")
      .filter((line) => line)
      .map((line) => JSON.parse(line) as SentEvent);
  }
}

/** Throws unless a speed is from 1 to 10 times real time. */
function checkSpeed(speed: number): void {
  if (!(speed >= 1 && speed <= 10)) throw new Error("speed must be from 1 to 10");
}
