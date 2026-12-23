/** The Neo4j graph: a copy of incidents and what connects them, which can always be rebuilt from the database. */
import type { Database } from "./queries.ts";

/** The login that Aura provides. Empty while no graph is set up. */
export interface GraphLogin {
  NEO4J_URI?: string;
  NEO4J_USERNAME?: string;
  NEO4J_PASSWORD?: string;
  NEO4J_DATABASE?: string;
}

/** Runs a fixed query with parameters and returns its rows. */
export type Cypher = (statement: string, parameters?: object) => Promise<Record<string, unknown>[]>;

/** What an incident has in common with another one. */
export interface Link {
  kind: string;
  name: string;
}

/** Another incident, and how it connects. */
export interface Related {
  id: string;
  links: Link[];
}

/** Related incidents, and where they were found. */
export interface Found {
  related: Related[];
  source: "graph" | "database";
}

const FOUND = 5;
const REQUESTS_READ = 60; // per incident
const NAMES_KEPT = 20; // paths, payloads or user agents per incident
const PATTERN_LENGTH = 100;

/** Each kind of node, and the property that identifies it. */
const KEYS = {
  Incident: "id",
  Decision: "id",
  Chat: "id",
  Client: "name",
  Path: "name",
  AttackType: "name",
  PayloadPattern: "name",
  UserAgent: "name",
  Analyst: "name",
};

/** Connects to Neo4j over HTTPS, or returns null if no login is stored. */
export function connect(login: GraphLogin, timeoutMs = 3_000, send: typeof fetch = fetch): Cypher | null {
  const { NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE } = login;
  if (!NEO4J_URI || !NEO4J_PASSWORD) return null;
  const url = `https://${new URL(NEO4J_URI).host}/db/${NEO4J_DATABASE}/query/v2`;
  const headers = {
    authorization: `Basic ${btoa(`${NEO4J_USERNAME}:${NEO4J_PASSWORD}`)}`,
    "content-type": "application/json",
    accept: "application/json",
  };
  return async (statement, parameters = {}) => {
    const body = JSON.stringify({ statement, parameters });
    const reply = await send(url, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const { data, errors } = await reply
      .json<{ data?: { fields: string[]; values: unknown[][] }; errors?: { message: string }[] }>()
      .catch(() => ({ data: undefined, errors: undefined }));
    if (errors?.length || !data) throw new Error(`Neo4j refused (${reply.status}): ${errors?.[0]?.message ?? "no result"}`);
    return data.values.map((row) => Object.fromEntries(row.map((value, i) => [data.fields[i], value])));
  };
}

/** Makes every node unique, so that copying twice or at the same time never doubles one. */
export async function createStructure(cypher: Cypher): Promise<void> {
  for (const [label, key] of Object.entries(KEYS)) {
    await cypher(`CREATE CONSTRAINT IF NOT EXISTS FOR (n:${label}) REQUIRE n.${key} IS UNIQUE`);
  }
}

const COPY = `
UNWIND $rows AS row
MERGE (i:Incident {id: row.id}) SET i.revision = row.revision
WITH i, row
CALL (i) { MATCH (i)-[old:MATCHES|TARGETED|USED]->() DELETE old }
MERGE (c:Client {name: row.client})
MERGE (c)-[:TRIGGERED]->(i)
FOREACH (name IN row.types | MERGE (n:AttackType {name: name}) MERGE (i)-[:MATCHES]->(n))
FOREACH (name IN row.paths | MERGE (n:Path {name: name}) MERGE (i)-[:TARGETED]->(n))
FOREACH (name IN row.payloads | MERGE (n:PayloadPattern {name: name}) MERGE (i)-[:USED]->(n))
FOREACH (name IN row.agents | MERGE (n:UserAgent {name: name}) MERGE (c)-[:USES]->(n))
FOREACH (id IN row.chats | MERGE (n:Chat {id: id}) MERGE (n)-[:DISCUSSED]->(i))
FOREACH (d IN row.decisions |
  MERGE (n:Decision {id: d.id}) SET n.action = d.action, n.result = d.result
  MERGE (i)-[:HAS_DECISION]->(n)
  MERGE (a:Analyst {name: d.analyst})
  MERGE (n)-[:MADE_BY]->(a))`;

/** Shortens a request value to a pattern that similar attacks share. Returns null for ordinary values. */
export function payloadPattern(value: string): string | null {
  const attack = /\.\.[/\\]|:\/\/|[;|`]\s*\w|\$\{|<\/?\w|["'].*[=(]|\bunion\b.+\bselect\b/i;
  return attack.test(value) ? value.toLowerCase().replace(/\d+/g, "{n}").slice(0, PATTERN_LENGTH) : null;
}

/** Returns the different attack patterns in a query or body. */
function patterns(text: string | null): string[] {
  return [...new URLSearchParams(text ?? "")].flat().flatMap((part) => payloadPattern(part) ?? []);
}

/** Returns the first different values, without empty ones. */
const distinct = (values: (string | null)[]) => [...new Set(values.filter((v) => v !== null && v !== ""))].slice(0, NAMES_KEPT);

/** Copies incidents and everything connected to them into the graph. Copying again changes nothing. */
export async function copyIncidents(cypher: Cypher, db: Database, ids: string[]): Promise<void> {
  const wanted = "IN (SELECT value FROM json_each(?))";
  const list = JSON.stringify(ids);
  const [incidents, requests, decisions, chats] = await db.batch([
    db.prepare(`SELECT id, revision, client_ip, attack_type, suggested_type FROM incidents WHERE id ${wanted}`).bind(list),
    // The database takes the requests apart, because a Worker has little computing time
    db
      .prepare(
        `SELECT * FROM (
           SELECT incident_id, r.value ->> 'path' AS path, r.value ->> 'query' AS query, r.value ->> 'body_excerpt' AS body,
             r.value ->> 'user_agent' AS agent, row_number() OVER (PARTITION BY incident_id ORDER BY e.created_at DESC, e.id, r.key) AS n
           FROM evidence e, json_each(e.content) r WHERE incident_id ${wanted}
         ) WHERE n <= ${REQUESTS_READ}`,
      )
      .bind(list),
    db
      .prepare(
        `SELECT incident_id, id, action, new_value AS result, analyst FROM decisions WHERE incident_id ${wanted} ORDER BY created_at`,
      )
      .bind(list),
    db.prepare(`SELECT incident_id, chat_id FROM chat_incidents WHERE incident_id ${wanted}`).bind(list),
  ]);
  /** Groups rows by the incident they belong to. */
  const group = <T>({ results }: D1Result) => Map.groupBy(results as (T & { incident_id: string })[], (row) => row.incident_id);
  const requestsOf = group<{ path: string; query: string | null; body: string | null; agent: string | null }>(requests);
  const decisionsOf = group<{ id: string; action: string; result: string; analyst: string }>(decisions);
  const chatsOf = group<{ chat_id: string }>(chats);
  const rows = (
    incidents.results as { id: string; revision: number; client_ip: string; attack_type: string; suggested_type: string | null }[]
  ).map(({ id, revision, client_ip, attack_type, suggested_type }) => {
    const seen = requestsOf.get(id) ?? [];
    return {
      id,
      revision,
      client: client_ip,
      types: distinct([attack_type.replaceAll("_", " "), suggested_type?.toLowerCase() ?? null]),
      paths: distinct(seen.map(({ path }) => path.replace(/\/\d+(?=\/|$)/g, "/{n}").slice(0, PATTERN_LENGTH))),
      payloads: distinct(seen.flatMap(({ query, body }) => [...patterns(query), ...patterns(body)])),
      agents: distinct(seen.map(({ agent }) => agent?.slice(0, PATTERN_LENGTH) ?? null)),
      decisions: (decisionsOf.get(id) ?? []).map(({ incident_id: _, ...decision }) => decision),
      chats: (chatsOf.get(id) ?? []).map(({ chat_id }) => chat_id),
    };
  });
  if (rows.length) await cypher(COPY, { rows });
}

/** Removes incidents that are no longer in the database, and everything that then connects to nothing. */
export async function removeIncidents(cypher: Cypher, ids: string[]): Promise<void> {
  await cypher(
    "MATCH (i:Incident) WHERE i.id IN $ids OPTIONAL MATCH (i)-[:HAS_DECISION]->(d) WITH collect(i) + collect(d) AS gone UNWIND gone AS n DETACH DELETE n",
    { ids },
  );
  await cypher("MATCH (n) WHERE NOT (n)--() AND NOT n:Incident AND NOT n:Check DELETE n");
}

/** Compares the graph with the database. Returns the incidents to copy again and those to remove. */
export async function findGaps(cypher: Cypher, db: Database): Promise<{ outdated: string[]; extra: string[] }> {
  const copied = new Map(
    (await cypher("MATCH (i:Incident) RETURN i.id AS id, i.revision AS revision")).map((r) => [r.id, r.revision]),
  );
  const { results } = await db.prepare("SELECT id, revision FROM incidents ORDER BY id").all<{ id: string; revision: number }>();
  const outdated = results.filter(({ id, revision }) => copied.get(id) !== revision).map(({ id }) => id);
  for (const { id } of results) copied.delete(id);
  return { outdated, extra: [...copied.keys()] as string[] };
}

// The rarer the thing that two incidents share, the more it says
const RELATED = `
MATCH (i:Incident {id: $id})-[:TRIGGERED|TARGETED|MATCHES|USED]-(n)-[:TRIGGERED|TARGETED|MATCHES|USED]-(o:Incident)
WITH DISTINCT o, n
WITH o, n, 1.0 / COUNT { (n)--(:Incident) } AS weight ORDER BY weight DESC
WITH o, sum(weight) AS strength, collect({kind: labels(n)[0], name: n.name}) AS links
RETURN o.id AS id, links[..5] AS links ORDER BY strength DESC, id LIMIT ${FOUND}`;

/** Finds the incidents most like this one. Without an answer from the graph, a simpler match in the database is used. */
export async function findRelated(cypher: Cypher | null, db: Database, id: string): Promise<Found> {
  try {
    const related = cypher && (await cypher(RELATED, { id }));
    if (related?.length) return { related: related as unknown as Related[], source: "graph" };
  } catch (error) {
    console.error("the graph did not answer:", error);
  }
  const { results } = await db
    .prepare(
      `SELECT o.id, iif(o.client_ip = i.client_ip, o.client_ip, NULL) AS client,
         iif(lower(o.suggested_type) = lower(i.suggested_type), o.suggested_type, NULL) AS suggested,
         iif(o.attack_type = i.attack_type, o.attack_type, NULL) AS type
       FROM incidents i JOIN incidents o ON o.id <> i.id AND (o.client_ip = i.client_ip OR o.attack_type = i.attack_type
         OR lower(o.suggested_type) = lower(i.suggested_type))
       WHERE i.id = ? ORDER BY client IS NULL, suggested IS NULL, o.detected_at DESC, o.id LIMIT ${FOUND}`,
    )
    .bind(id)
    .all<{ id: string; client: string | null; suggested: string | null; type: string | null }>();
  const related = results.map(({ id, client, suggested, type }) => ({
    id,
    links: [
      ...(client ? [{ kind: "Client", name: client }] : []),
      ...[suggested, type?.replaceAll("_", " ")].flatMap((name) => (name ? [{ kind: "AttackType", name }] : [])),
    ],
  }));
  return { related, source: "database" };
}
