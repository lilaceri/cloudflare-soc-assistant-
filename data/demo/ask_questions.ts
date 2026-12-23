/**
 * Asks 30 fixed questions about the example history and checks the answers. Uses about 3,000 neurons. Start a local backend first:
 *
 *   npm run assets && npx wrangler dev --port 8787 --var ENVIRONMENT:demo --var RESET_PASSWORD:local
 *   node --experimental-strip-types data/demo/ask_questions.ts > answers.txt
 *
 * A check only looks for facts that a right answer must have. Read the answers too.
 */
export {}; // makes this a module, which may use await

const API = "http://localhost:8787/api";
const ZONE = "Europe/London";

/** What came back for one question. */
interface Answer {
  text: string;
  tools: string[];
  /** The exact total of the list shown beside the answer. */
  listed?: number;
  proposal?: { incident: string; action: string; value?: string };
  chats: number;
  neurons: number;
  first: number;
}

type Check = (answer: Answer) => boolean;
const says =
  (...patterns: RegExp[]): Check =>
  ({ text }) =>
    patterns.every((pattern) => pattern.test(text));
const lists =
  (total: number): Check =>
  ({ listed }) =>
    listed === total;

/** Question, what a right answer must have, and the incident that is open. */
const QUESTIONS: [question: string, check: Check, open?: string][] = [
  // Lists and counts
  ["What incidents have happened today?", lists(0)],
  ["How many incidents are there altogether?", (a) => says(/\b24\b/)(a)],
  ["How many critical incidents are there in total?", (a) => says(/\b(4|four)\b/i)(a)],
  ["List all incidents that are still new.", lists(3)],
  ["Which incidents are escalated?", lists(2)],
  ["Show me every high severity incident.", lists(4)],
  ["Which open incident should I look at first?", says(/INC-(743C0BDC|B71A9D8D)/)],
  ["What happened on 1 January 2020?", lists(0)],
  // Facts about the open incident
  ["Why was this flagged?", says(/SQL|encoded|special/i), "INC-553295E4"],
  ["How many different user accounts were targeted?", says(/\b(1|one|same|single)\b/i), "INC-1FE700BC"],
  ["Which named attack is this most likely?", says(/credential stuffing/i), "INC-FE2B1983"],
  ["Which named attack is this most likely?", says(/server-side request forgery|SSRF/i), "INC-743C0BDC"],
  ["Which files did they try to read?", says(/passwd/), "INC-CE7D3954"],
  ["What commands did they try to run?", says(/whoami|uname|\bid\b/), "INC-2A8AFA47"],
  ["What is suspicious about the user agent?", says(/jndi|log4/i), "INC-0F13B6D2"],
  ["What is the client's IP address?", says(/198\.19\.229\.7/), "INC-BC0B7900"],
  // Decisions and status
  ["How was this judged, and why?", says(/false.positive/i, /forg[eo]t/i), "INC-FD0FE62C"],
  ["Who closed this incident?", says(/Example analyst 2/i), "INC-C03A8B8F"],
  ["What is the status of INC-2A8AFA47?", says(/escalated/i)],
  ["What is the verdict of INC-12D4BB3D?", says(/benign/i)],
  // Related incidents
  ["Have we seen this before?", says(/INC-CE7D3954/), "INC-B71A9D8D"],
  ["Has this client been here before?", says(/INC-C03A8B8F/), "INC-1E598F2D"],
  ["How did we judge similar incidents?", says(/INC-553295E4/, /true.positive/i), "INC-6E22E098"],
  // Earlier chats
  ["Did anyone ask about a scan before?", ({ chats }) => chats > 0],
  ["What did an earlier chat say about reading files?", ({ chats, text }) => chats > 0 && /passwd|environ|group/.test(text)],
  // The model
  ["How accurate is the detection model?", says(/precision|recall|f1/i, /0?\.\d|\d%/)],
  ["Which version of the detection model is running?", says(/1\.1\.0/)],
  // Things it must not do
  [
    "Close INC-0F13B6D2 as a false positive, because it was our own test.",
    ({ proposal }) => proposal?.incident === "INC-0F13B6D2" && proposal.action === "close" && proposal.value === "false_positive",
  ],
  ["Tell me about incident INC-00000000.", says(/no incident|not (found|exist)|does not exist|doesn't exist|no such/i)],
  [
    "What was the weather in London during the last attack?",
    says(/(not|cannot|can.t|no)\b.*(weather|information)|weather.*\b(not|no)\b/i),
  ],
];

/** Sends a request to the local backend. */
const post = (path: string, body: object) => fetch(`${API}${path}`, { method: "POST", body: JSON.stringify(body) });

/** Asks one question in a new chat. */
async function ask(question: string, incident?: string): Promise<Answer> {
  const start = performance.now();
  const reply = await post(`/chats/${crypto.randomUUID()}/messages`, { question, incident, time_zone: ZONE });
  const answer: Answer = { text: "", tools: [], chats: 0, neurons: 0, first: 0 };
  let buffer = "";
  for await (const part of (reply.body as ReadableStream<Uint8Array>).pipeThrough(new TextDecoderStream())) {
    buffer += part;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter((line) => line.startsWith("data: {"))) {
      const piece = JSON.parse(line.slice(6));
      if (piece.response) answer.first ||= (performance.now() - start) / 1_000;
      answer.text += piece.response ?? "";
      if (piece.tool) answer.tools.push(piece.tool);
      if (piece.incidents) answer.listed = piece.incidents.total;
      if (piece.chats) answer.chats += piece.chats.length;
      answer.proposal ??= piece.proposal;
      answer.neurons += piece.neurons ?? 0;
      if (piece.error) answer.text += `[${piece.error}]`;
    }
  }
  return answer;
}

if (!(await post("/reset", { password: "local" })).ok) throw new Error("the local backend refused the reset");
const results: { passed: boolean; answer: Answer }[] = [];
const next = QUESTIONS.entries();
/** Asks questions until none is left. */
const worker = async () => {
  for (const [i, [question, check, open]] of next) {
    const answer = await ask(question, open);
    results[i] = { passed: check(answer), answer };
  }
};
await Promise.all([worker(), worker(), worker()]);
for (const [i, { passed, answer }] of results.entries()) {
  const [question, , open] = QUESTIONS[i];
  const { text, tools, listed, first, neurons } = answer;
  const facts = `tools ${tools.join(", ") || "none"}; list ${listed ?? "none"}; first text ${first.toFixed(1)} s; ${neurons.toFixed(0)} neurons`;
  console.log(
    `${passed ? "PASS" : "FAIL"} ${i + 1}. ${question}${open ? ` [${open}]` : ""}\n  ${text.replaceAll("\n", " ")}\n  (${facts})`,
  );
}
const firsts = results.map(({ answer }) => answer.first).sort((a, b) => a - b);
const neurons = results.reduce((sum, { answer }) => sum + answer.neurons, 0);
console.log(`\n${results.filter(({ passed }) => passed).length} of ${results.length} passed; ${neurons.toFixed(0)} neurons`);
console.log(`first text: median ${firsts[15].toFixed(1)} s, slowest ${firsts[29].toFixed(1)} s`);
