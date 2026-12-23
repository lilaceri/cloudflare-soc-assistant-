/** Types shared by the backend and the page. */

/** One feature that raised the score, in natural units. */
export interface Reason {
  feature: string;
  value: number;
  normal: number;
  /** How much the score would fall if this feature were normal. */
  effect: number;
}

/** One line of the incident list. */
export interface IncidentSummary {
  id: string;
  client_ip: string;
  attack_type: string;
  suggested_type: string | null;
  severity: string;
  status: string;
  verdict: string | null;
  score: number;
  detected_at: number;
}

/** Everything stored about one incident, except its traffic. */
export interface Incident extends IncidentSummary {
  assignee: string | null;
  threshold: number;
  model_version: string;
  /** The model's last evaluation, measured on synthetic data. */
  evaluation: Record<string, number>;
  reasons: Reason[];
  explanation: string | null;
  revision: number;
  updated_at: number;
}

/** Requests saved as evidence. */
export interface Evidence {
  id: string;
  created_at: number;
  requests: Record<string, unknown>[];
}

/** How far detection has got. */
export interface WindowStatus {
  run: string;
  /** The simulator's clock at the last batch, and at the last scoring round. */
  clock: number;
  scored: number;
  /** Whether the last scoring round failed. It is retried with the next one. */
  delayed: boolean;
}

/** What the simulator is doing. */
export interface SimulatorStatus {
  running: boolean;
  run: string;
  /** Milliseconds of traffic played so far. */
  clock: number;
  speed: number;
  /** Scenarios injected in this run. */
  injected: string[];
}

/** A list of incidents. The total and the counts by severity are exact, even if the list was cut off. */
export interface IncidentPage {
  total: number;
  counts: Record<string, number>;
  incidents: IncidentSummary[];
}

/** A tool that the assistant used, and what it asked for. */
export interface ToolUse {
  tool: string;
  /** The LLM's arguments, as JSON text. */
  input: string;
}

/** One saved chat message. */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  created_at: number;
  /** Incident lists from the database that came with the answer. */
  lists: IncidentPage[];
  tools: ToolUse[];
  /** Who asked, for questions. */
  author?: string;
  /** Earlier chats that the answer points to. */
  chats: ChatSummary[];
  /** Changes that the LLM drafted. */
  proposals: Proposal[];
}

/** A chat, and whether an answer is still being written. */
export interface ChatHistory {
  messages: ChatMessage[];
  answering: boolean;
}

/** Why an incident was flagged. */
export interface Explanation {
  explanation: string;
  /** The LLM's guess at the specific attack type. It never affects the severity. */
  suggested_type: string | null;
  /** IDs of the evidence that the explanation rests on. */
  cited: string[];
  written_by: "llm" | "template";
}

/** One line of the chat list. */
export interface ChatSummary {
  id: string;
  title: string;
  /** Who started it. */
  owner: string;
  updated_at: number;
  /** Whether the reader started it, and so may archive it. */
  mine: boolean;
  /** Text around the words that were searched for. */
  excerpt?: string;
}

export const ACTIONS = ["assign", "verdict", "severity", "note", "escalate", "close", "reopen"] as const;
export const VERDICTS = ["true_positive", "false_positive", "benign", "inconclusive"] as const;

/** Something that an analyst does to an incident. */
export interface ActionRequest {
  action: (typeof ACTIONS)[number];
  /** The new verdict or severity. When closing, the verdict if there is none yet. */
  value?: string;
  /** Why, or the text of a note. */
  reason: string;
  /** The incident's revision when the analyst saw it. */
  revision: number;
  /** The LLM's proposal that this confirms. */
  proposal?: string;
}

/** A change drafted by the LLM, which waits for a person. */
export interface Proposal extends ActionRequest {
  id: string;
  incident: string;
  /** What would change, such as `new` to `closed`. */
  from: string;
  to: string;
  /** IDs of the incident's evidence. */
  evidence: string[];
  outcome?: "confirmed" | "rejected";
}

/** One line of an incident's history. */
export interface TimelineEntry {
  event: string;
  actor: string;
  detail: Record<string, unknown>;
  created_at: number;
}
