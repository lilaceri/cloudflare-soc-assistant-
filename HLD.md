# SOC Analyst Assistant: High-Level Design

**Status:** design approved 2026-12-23. The decisions in section 9 were settled the same day, and the free-plan checks gave a go. Delivery work is in the [backlog](BACKLOG.md).

## 1. Context

Junior SOC analysts have to triage flagged web traffic without always knowing why it was flagged. This system detects anomalies in the background and lets the analyst investigate through a chat assistant. The analyst can also open the raw traffic and the detection metrics, and every incident stays auditable.

| Decided | Value |
|---|---|
| Scale | Demonstrable proof of concept (PoC) that can grow into a product |
| Data | Simulated live stream of dummy traffic with known incidents in it |
| Detection | Within seconds, over a rolling window |
| Assistant memory | Persistent: analysts can reopen past chats and incidents |
| LLM permissions | Read-only; every action is confirmed by a person |
| PoC cost | $0, using free plans only |
| Data science runtime | PoC: train in Python on a laptop, score inside Cloudflare. Product: Python in Cloudflare Containers |
| LLM retrieval | Neo4j graph database, using RAG with a small CAG layer (section 5) |
| Platform | Workers, Workflows, Durable Objects (DO), Llama 3.3 on Workers AI, Pages; Neo4j Aura is the one service outside Cloudflare |

**Design rule: the model detects, the LLM explains, the analyst decides.** The LLM never scores traffic, sets severity or changes an incident.

## 2. Architecture options

| | Shape | Main strength | Main weakness |
|---|---|---|---|
| **A. Single agent** | One Worker and one DO do ingest, TypeScript scoring and chat | Fewest parts | No Python; detection and chat share one failure point |
| **B. Batch pipeline** | Files in R2 → Workflow → Container → D1; separate chat | Simple, easy to replay | Detection takes minutes |
| **C. Windowed stream + agent** | A DO holds the rolling window, a scoring component scores it, a Workflow enriches incidents, an agent DO handles chat | Seconds-level detection with Python; parts scale separately | More parts than A or B |
| **D. Streaming platform** | Queues, a data lake, a container fleet, vector search, per-tenant isolation | Highest ceiling | Far too much for a PoC |

Scores are the author's judgement, from 1 (poor) to 5 (good). For complexity, 5 means simplest.

| Criterion (weight) | A | B | **C** | D |
|---|---|---|---|---|
| Scalability (25%) | 2 | 4 | **4** | 5 |
| Latency (20%) | 5 | 2 | **4** | 3 |
| Cost (20%) | 5 | 5 | **4** | 2 |
| Complexity (20%) | 5 | 4 | **3** | 1 |
| Maintainability (15%) | 2 | 4 | **5** | 3 |
| **Weighted total** | 3.8 | 3.8 | **3.95** | 2.9 |
| Live Python scoring? | No | Yes | **Yes, in the product; offline only in the free PoC** | Yes |
| Detects in seconds? | Yes | No | **Yes** | Yes |

**Agreed: option C.** The totals for A, B and C are too close to decide it. The last two rows do: C is the simplest option that meets both requirements. The free PoC gives up live Python scoring for now, but C still keeps detection and chat separate and lets Python return later without a redesign. A, B and D remain here as a record of what was considered.

### Making the PoC free

Only one part of the previous design needed a paid plan: Cloudflare Containers, at $5 a month.

| Way to score for free | Benefit | Drawback | Verdict |
|---|---|---|---|
| **Train in Python on a laptop, export the model, score in the Window DO** | Runs fully on Cloudflare; no cold starts | Limited to models that export simply; retraining is manual | **Chosen** |
| Run the Python container on a laptop, connected by a tunnel | Full Python, no redesign | The demo depends on that laptop and its network | Fallback |
| Python Workers | Python on Cloudflare | Free Workers get 10 ms of CPU per request, and scikit-learn support is unconfirmed | Rejected |
| Free container host elsewhere | Full Python | Another supplier, and slow starts are common on free hosting | Rejected |

**All changes and their trade-offs**

| Change for the PoC | What you give up |
|---|---|
| Scoring moves from a Python container into the Window DO | Live Python, on-demand retraining in the app, and heavier models |
| Evidence is stored in D1 instead of R2 | Large evidence files (capped at about 200 KB per incident) and tamper-resistant locked exports. R2 has a free allowance but charges beyond it |
| LLM explanations are written when an analyst first opens an incident, then saved | A few seconds' wait on first open |
| LLM use is held to 10,000 free neurons a day | Roughly 25 questions plus 12 new explanations a day. After that, LLM calls fail until 00:00 UTC |
| The simulator sends every 2 s and stops itself after 2 hours | Continuous 24/7 streaming |
| Neo4j Aura Free | Backups you can rely on, and uptime: it pauses when idle |

**The LLM allowance is the tightest limit.** To protect it:
- Seeded incidents come with explanations already written, and chat titles use the first question.
- Incident lists, metrics and evidence come from the database, so they keep working when the allowance runs out. New explanations then use a template.
- The UI shows the remaining allowance. Development uses recorded LLM replies.
- Avoid heavy testing on the day of a demo.

**It cannot run up a bill if you stay on the Workers Free plan.** Over-limit requests fail instead of being charged. Cloudflare Access is free for up to 50 users, but users report that it asks for a payment card at sign-up.

## 3. High-level design

```
 Traffic simulator (DO)                     Junior analyst (browser)
        | HTTPS batches                              | Cloudflare Access login
        v                                            v
 +---------------+                          +------------------+
 | Ingest Worker |                          | Pages UI         |
 | auth, redact  |                          | chat + evidence  |--> Action API --> D1
 +-------+-------+                          +--------+---------+
         v                                           | service binding, WebSocket
 +---------------+   new events +           +--------v---------+     +------------+
 | Window DO     |   past buckets           | SOC Agent DO     |<--->| Workers AI |
 | 60 s window,  |----------->+-----------+ | chat memory,     |     | Llama 3.3  |
 | 5 s hop       |<-----------| Scoring   | | read-only tools  |     +-----^------+
 +-------+-------+   scores   | module    | +---^---------+----+           |
         | anomaly            | (in DO)   |     | notify  | read, audit    |
         v                    +-----------+     |         v                |
 +---------------------------------+            |   +--------------------+ |
 | Incident Workflow               |------------+   | D1: incidents,     | |
 | save > relate > explain > notify|--------------->| decisions, audit   | |
 +-------+-------------------------+                +--------------------+ |
         |        | explain                                                |
         |        +--------------------------------------------------------+
         v
 +-------------------------------------------+
 | Evidence store: D1 in PoC, R2 in product  |
 +-------------------------------------------+
```

In the free PoC, the Workflow's "explain" step waits until an analyst first opens the incident.

Retrieval and graph updates, left out above for readability:

```
 SOC Agent DO ---> Query API ---+--> Neo4j Aura: relationships between incidents
                  (read-only)   +--> D1: lists, current status, decisions, chats
                                +--> Evidence store: exact traffic

 Incident Workflow --+
 Action API ---------+--> D1 (saved first) --> Graph Sync Workflow --> Neo4j Aura
```

The Action API is the only route for changing an incident. It is called by the analyst's confirmation in the UI, never by the agent.

### Components

| Component | Responsibility | Why this choice |
|---|---|---|
| **Traffic Simulator DO** | Plays dummy traffic into ingest as a live stream, with start, stop and speed controls | Runs on Cloudflare, so a demo needs no laptop script |
| **Pages UI** | Chat, chat history sidebar, incident queue, evidence and metrics panel, action confirmation | Requested input option |
| **Ingest Worker** | Authenticates the sender, validates, redacts secrets, forwards batches | Stateless |
| **Window DO** | Holds recent traffic, triggers scoring every 5 s, groups repeat alerts | One ordered owner for window state; alarms run at least once |
| **Scoring module** (inside the Window DO) | Calculates features and scores them with the exported model | Free, with no cold start. DOs allow 30 s of CPU, against 10 ms for a free Worker. It sits behind an interface, so a Python container can replace it |
| **Training kit** (laptop, Python) | Trains, evaluates and exports the model | Full scikit-learn at no cost |
| **Incident Workflow** | Saves, enriches, explains and announces an incident | Retries each step independently |
| **Query API** | The agent's only route to incident data; exposes read operations only | Makes read-only a structural limit, not a prompt instruction |
| **Action API** | Applies confirmed changes and writes the audit entry | Checks the analyst's identity on every change |
| **SOC Agent DO** (Agents SDK) | One object per chat; an analyst can have many | Built-in chat persistence and WebSockets |
| **D1** | System of record for incidents, decisions, audit and the searchable chat history | Can be queried across incidents |
| **Neo4j Aura** | Graph of incidents and what connects them, for LLM retrieval | Managed service. Container disks on Cloudflare are wiped on restart, so hosting it there is unsuitable |
| **Graph Sync Workflow** | Copies each saved change from D1 to Neo4j | Retries safely; a nightly check repairs any gaps |
| **R2** (product only) | Evidence, model files, audit exports | Cheap storage; bucket locks prevent overwrite and deletion |

### Main flows

**Detection**
1. The simulator sends a batch every 2 s. The Window DO stores each batch before acknowledging it.
2. Every 5 s the scoring module reads the whole 60 s window and scores each client in it.
3. An anomaly joins an open incident for the same client, or starts a new Workflow. A fixed ID built from client and window makes retries safe.
4. The Workflow saves the incident and its evidence first, so **the analyst sees it straight away with its stored reasons**. The LLM explanation is written and saved when an analyst first opens it. If the LLM fails or the allowance is used up, a template summary is used.
5. The Workflow then updates the graph, finds related incidents and prepares the incident pack described in section 5.

**Reviewing the day: "what incidents have happened today?"**
1. The agent calls `list_incidents` for today. Code, not the LLM, works out "today" in the analyst's time zone and counts the results.
2. The UI shows the complete list from the database: time, client, attack type, severity, status. The LLM adds a short summary and suggests what to look at first.
3. The analyst opens any incident to see its explanation, traffic, metrics, their own past chats and decision history, or asks follow-ups such as "show me the high-severity ones" or "which are still open?"

Because the list comes straight from the database, it stays complete and correct even if the LLM's summary contains a mistake.

**Investigating one incident**
1. The analyst asks something like "why was this flagged?" or "have we seen this client before?"
2. The agent answers using read-only tools: list incidents, get incident, get traffic excerpt, get metrics, find related incidents and decisions (from the graph), search past chats.
3. The answer cites evidence IDs, which open the original records in the side panel.

**Taking an action (human-in-the-loop)**
1. The analyst uses a button, or asks in chat, e.g. "close this as a false positive".
2. For a chat request, the LLM can only draft a proposal. The UI shows a card with the exact change and an editable reason.
3. Nothing changes until the analyst selects **Confirm**. The Action API then applies the change and logs who confirmed it, and whether the LLM drafted it.

Actions in the PoC are: set verdict, change severity, assign, add note, escalate, close and reopen. Escalation only changes the status. Blocking traffic is out of scope.

The detection pipeline creates incidents and adds repeat alerts to open ones automatically. Everything after that needs a person.

## 4. Data science

- **Detector:** a diversified XGBoost + LR model, chosen on 2026-12-23. It works on 17 features of each client's last 60 s, covering both behaviour and payloads, and replaces the separate behaviour and request models planned earlier.
  - **Phase 1:** four small XGBoost models each give a score. Each trains on a different share of the non-attack traffic and its own view of the features: volume and timing, errors and logins, payload, or all of them.
  - **Phase 2:** logistic regression combines the four scores and their pairwise products into one probability.
- **Named attack types** come from Llama, not from rules (decided 2026-12-23). It assesses the traffic of a flagged incident and recommends one, shown as a suggestion. Known gap: the model does not detect prompt injection, so such traffic is not flagged and Llama never sees it.
- **Threshold:** set on validation data from a budget of 10 normal clients alerted an hour.
- **Measured on synthetic data**: precision 0.87, recall 0.84 and F1 0.85 for malicious events, with about 3 normal clients falsely alerted an hour. See the [ensemble evaluation](docs/ensemble-evaluation.md).
- **Known weaknesses:** it finds 56% of attack runs of types it was not trained on. It flags every forgotten-password, authorised-scan and broken-link case in the tests, so analysts will see these as false positives.
- **Reasons:** each alert stores its top features against the normal baseline, e.g. "error ratio 0.82, normal 0.03". The LLM explains these stored facts and does not invent its own.
- **Metrics shown:** score, threshold, top features, model version, and precision, recall and false-positive rate from the last evaluation.
- **Training:** done in Python on a laptop, using normal traffic and labelled synthetic attacks. The model is exported as a data file of 64 KB and deployed by a person as a new version.
- **Keeping training and live scoring identical:** the feature code exists once, in TypeScript, and also prepares the training data. An automated test checks that exported and Python models give the same scores.

### Simulated demo stream

- **Content:** mostly normal traffic from many dummy clients, with incidents mixed in: path scanning, credential stuffing, SQL injection, path traversal and aggressive scraping. Attack payloads are written for this project. The public CSIC 2010 dataset is kept only as a held-out payload test. It could not be the main dataset: published work notes that it covers one site and one source computer, so it has no per-client behaviour to learn.
- **Repeatable:** a Python script generates the traffic once from a fixed seed. The files are deployed with the app, and the simulator restamps them with the current time as it plays them.
- **Honest:** simulated traffic takes the same route as real traffic would. The labels saying which events are attacks are stored separately. They are used offline for training and evaluation, and are never sent to the live detector or the LLM.
- **Two modes:** a steady background stream (up to 2 hours per run), and an "inject incident" button that triggers a chosen scenario on cue.
- **Seeded history:** about two weeks of earlier incidents, chats and decisions are preloaded and marked as demo data, so "have we seen this before?" works from the first minute.
- **Reset:** one control restores the starting state, including the graph. It exists only in the demo environment, because it clears the audit log.

Results on dummy data will look better than real-world performance, and the UI should say so.

**Known gap:** a 60 s window misses slow attacks. A longer window is the first extension.

## 5. Retrieval, memory and audit

### Retrieval: graph RAG with a small CAG layer

RAG fetches relevant facts for each question. CAG (cache-augmented generation) loads them into the model's context beforehand. **The design uses RAG as the main method and CAG for the open incident only.** CAG alone will not work here, because it needs all the knowledge to fit in context and Llama 3.3 on Workers AI has only 24,000 tokens.

| Layer | What it does | Example question |
|---|---|---|
| **CAG: incident pack** | When an incident opens, a prepared summary of up to ~6,000 tokens is loaded: reasons, key evidence, related incidents, past decisions. It is rebuilt when the incident changes | "Why was this flagged?" |
| **Graph RAG: Neo4j** | Follows connections and returns a small set of linked facts with their IDs | "Which other clients used this payload, and how did we judge them?" |
| **Direct lookup: D1** | Returns exact lists, counts and current status | "What incidents have happened today?" |

**Graph contents**

```
(Client)-[:TRIGGERED]->(Incident)-[:TARGETED]->(Path)
(Incident)-[:MATCHES]->(AttackType)      (Incident)-[:USED]->(PayloadPattern)
(Incident)-[:HAS_DECISION]->(Decision)-[:MADE_BY]->(Analyst)
(Client)-[:USES]->(UserAgent)            (Chat)-[:DISCUSSED]->(Incident)
```

- **D1 stays the system of record.** Neo4j is a copy that can be rebuilt from D1 at any time, so the audit trail does not depend on it.
- **Raw requests stay out of the graph.** They remain in the evidence store, linked by evidence ID, which keeps the graph small.
- **The LLM never writes graph queries.** It picks a tool, and the Query API runs a fixed, tested query. This is faster, and injected text cannot change the query.
- **Status is always read from D1**, so a delay in updating the graph cannot show an incident as open when it is closed.
- **If Neo4j is unavailable**, related-incident search falls back to simpler matching in D1, and the answer says so.

**Will it be quicker?** For questions that follow several connections, a graph should be quicker and simpler than equivalent SQL. For single lookups it will not be, because Neo4j is a network call outside Cloudflare. The LLM is likely to take most of the response time either way. The larger benefit is better context: fewer, more relevant facts in a small context window. Section 10 includes a test of this.

### Memory

The assistant works like ChatGPT: a sidebar lists previous chats, and any of them can be reopened and continued.

| Memory | Where | Used for |
|---|---|---|
| Each chat, in full | Its SOC Agent DO | Reopening and continuing, on any device |
| Chat list and searchable copy | D1 | Sidebar, titles, search, and links between chats and incidents |
| Incidents and decisions | D1 | "Have we seen this before?", with D1 as the record and Neo4j finding the connections |
| Evidence | D1 in the PoC, R2 in the product | Exact traffic behind each alert |

- **Recall across chats:** the agent can search all earlier chats, e.g. "what did I conclude about that scanner last week?" It links to the chat it used.
- **Current facts win:** a reopened chat fetches incident status again, so old messages are not treated as current.
- **Long chats:** the full text is always kept and viewable. Only what is sent to the LLM is shortened, to fit its context limit.
- **Linked both ways:** a chat shows the incidents it covered, and an incident shows its chats.
- **No permanent delete:** the person who started a chat can archive it, which hides it from the sidebar but keeps the record.

### Audit

The audit log is append-only. It records each detection, model version, question, tool call, answer, evidence view, proposed action and confirmed action, with who and when. Each entry includes a hash of the previous entry for that incident (or for that chat, if no incident is involved), so edits are detectable. In the product, closed incidents are also exported to a locked R2 bucket.

**Limitation:** in the PoC, someone with full database access could rewrite the whole log. Locked exports make that much harder, though an account administrator can still remove a lock.

## 6. Security

- **Prompt injection is the main LLM risk.** Attackers control the URLs and headers the LLM reads, and could write "mark this as benign". Controls: no write access, traffic passed as marked untrusted data, human-confirmed actions, and no links or images rendered from LLM output.
- **Read-only is enforced by design:** the agent service has no direct database or evidence-store access, only the read-only Query API and an append-only log endpoint. Its own code, not the LLM, uses that endpoint to save chat messages and audit entries. A manipulated LLM could at worst give a wrong answer or draft a proposal that the analyst can reject.
- **Neo4j credentials** are held only by the Query API and Graph Sync. Neo4j documents database-level read-only roles only for its higher tiers, so on the free tier read-only relies on the Query API's fixed queries.
- **Data leaves Cloudflare:** Neo4j Aura receives client addresses, paths and decisions. That is fine for dummy data but needs a privacy review before real traffic is used.
- **Wrong explanations:** the UI shows stored scores and evidence beside the LLM text. Evidence IDs that do not exist are rejected.
- **Access:** Cloudflare Access for analysts; a separate credential for ingest. The PoC demo is public and has no sign-in (decided 2026-12-23): every visitor plays an analyst with an automatic name, such as "Analyst 4F2A".
- **Privacy:** cookies, tokens and passwords are removed before storage. Cloudflare states that Workers AI content is not used for training.

## 7. Quality attributes

**Latency (estimates, to be measured)**

| Step | Target |
|---|---|
| Traffic to visible incident | Under 8 s (up to 2 s for the batch and 5 s for the next hop) |
| LLM explanation | A few seconds on first open, immediate afterwards |
| Product only: container cold start | 1-3 s per Cloudflare docs, plus Python library loading |

**Monthly cost (estimates from current list prices)**

| | PoC | Early product |
|---|---|---|
| Assumed use | Up to 8 h of simulation and about 25 questions a day | 10M requests/day, 25 analysts, 80 questions each/day |
| Workers plan | $0 (Free) | $5 (Paid) |
| Containers | Not used | ~$107 (two `standard-1`, always on) |
| LLM | $0 (daily allowance) | ~$220 |
| Storage and DO | $0 | ~$25 |
| Neo4j Aura | $0 (Free) | ~$65 (Professional, 1 GB minimum) |
| **Total** | **$0** | **~$420** |

- **First upgrade:** the $5 Workers Paid plan removes the LLM cut-off, at about $0.0035 a question, and allows Containers. Light PoC use would come to about $5-7 a month in total.
- That question cost assumes two LLM calls with 8,000 input and 500 output tokens. LLM use dominates cost at scale.
- Events are stored as batches. One database row per event would add about $250 a month at product scale.

**Scaling path**

| Trigger | Change |
|---|---|
| Over ~500 events/s in one window (estimate) | Split Window DOs by client, and add a combined view for distributed attacks |
| Demo needs more than ~25 questions a day, or live Python | Move to Workers Paid, then swap the scoring module for the Python container |
| Evidence outgrows D1, or audit needs locked exports | Move evidence to R2 and turn on bucket locks |
| Scoring takes over 2 s | Add containers in a fixed pool; Cloudflare has no built-in autoscaling yet |
| D1 nears its limit (500 MB on the free plan, 10 GB on paid), or a second customer joins | One D1 database and one separate graph per tenant |
| Graph links and text search miss similar incidents | Add embeddings and Neo4j's vector index |
| Graph passes the free limit of 200,000 nodes or 400,000 relationships | Move to Aura Professional |
| Real traffic sources | Add Logpush or SIEM adapters at ingest |

**Complexity and maintainability:** there are two languages (TypeScript and Python) with one versioned scoring contract between them. All code lives in one repository. Neo4j adds a second supplier, a second query language and a sync process to maintain, which is the main maintenance cost of using a graph. The model, prompts and UI can each change independently.

## 8. Risks

| Risk | Response |
|---|---|
| Llama 3.3 has a 24,000-token context | Cap tool output, summarise old turns, never send full logs |
| Analysts confirm LLM proposals without checking | Show the evidence on the confirmation card and require a reason |
| Llama picks the wrong tool | Six narrow tools, at most three rounds, a fixed question test set |
| Llama 3.3 repeats a tool call it already has the answer to, as it did in three of five test runs | At most three rounds of tool calls |
| LLM allowance runs out mid-demo | Show what is left, keep lists and evidence working, use saved explanations |
| Free Workers and Workflow steps get 10 ms of CPU | Keep them thin and do heavy work in DOs. Scoring a full window in a DO took 5 to 8 ms at the planned rate (E6 in the [experiment log](docs/experiment-log.md)) |
| LLM output may not match the requested format | Validate, retry once, then use the template |
| Neo4j Aura Free pauses after about 3 days without writes, and is deleted after 30 days paused | A daily scheduled write keeps it active; it can be rebuilt from D1 |
| Graph and D1 disagree | D1 wins; the nightly check repairs the graph |
| The detector misses new kinds of attack, because it learns from labelled examples | Report results on unseen attack types separately, and retrain as new labelled examples arrive |
| Too many alerts | Set the threshold from an agreed alerts-per-hour budget, and group repeats |
| Scoring is down | Keep stored events in the DO, rescore on recovery, show "detection delayed" |

## 9. Decisions settled before building

1. **UI hosting: Pages (decided 2026-12-23).** Pages cannot host DOs or bind to Workflows, so the backend is a separate Worker.
2. **Text chat only (decided 2026-12-23).** Realtime voice is left out because it adds latency and cost without helping evidence review.
3. **Chat visibility: everyone (decided 2026-12-23, in place of owner only).** The demo has no sign-in, so every visitor can read and continue every chat. Only the browser that started a chat can archive it.
4. **Graph store: Neo4j Aura (decided 2026-12-23).** It is the one supplier outside Cloudflare. A Worker in London got answers in about 25 ms (E7 in the [experiment log](docs/experiment-log.md)). The planned comparison with linked tables in D1 (S8.4) was dropped by the owner.
5. **Data retention (decided 2026-12-23).** Raw traffic is kept for 7 days. Everything else, including chats, evidence and audit, is kept for 6 months.

## 10. How to validate the design

If you later build it, prove the riskiest parts first:

1. **Free-plan check (passed 2026-12-23):** Llama 3.3 called a tool from a Workers Free account. A question of the assumed size uses 316 neurons. See E5 in the [experiment log](docs/experiment-log.md).
2. **Thin slice:** one injected incident goes from simulator to visible incident in under 8 s.
3. **Detection:** report precision, recall and false positives per labelled scenario on held-out data.
4. **LLM:** about 30 fixed questions checked against stored facts, plus injection attempts hidden in URLs and headers.
5. **Resilience:** force the Window DO to restart mid-stream and confirm that no events are lost and no incidents are duplicated.
6. **Daily review:** "what incidents have happened today?" returns exactly the incidents in the database, including on a day with none and a day with more than fit in one answer.
7. **Memory:** close the browser, reopen a chat from an earlier day, continue it, and find it by search.
8. **Human-in-the-loop:** ask the LLM to close an incident, directly and through text hidden in traffic. Nothing changes without a confirmation.
9. **Audit:** rebuild one incident's full history from the log alone, then alter an entry and confirm that it is detected.
10. **Retrieval:** run about 20 multi-step questions through both Neo4j and D1, comparing speed and whether the right facts came back. Keep Neo4j only if it is measurably better.
11. **Graph recovery:** delete the graph, rebuild it from D1, and confirm that the answers match.
12. **Usability:** a junior analyst triages five incidents and explains each verdict.

## Sources

Cloudflare docs, checked 2026-12-23: [Llama 3.3](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/), [Workers AI limits](https://developers.cloudflare.com/workers-ai/platform/limits/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [Workers AI data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/), [JSON mode](https://developers.cloudflare.com/workers-ai/features/json-mode/), [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/), [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Containers pricing](https://developers.cloudflare.com/containers/pricing/), [Containers FAQ](https://developers.cloudflare.com/containers/faq/), [DO alarms](https://developers.cloudflare.com/durable-objects/api/alarms/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/), [Agents SDK](https://developers.cloudflare.com/agents/api-reference/agents-api/), [Pages bindings](https://developers.cloudflare.com/pages/functions/bindings/), [Workers best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/).
Neo4j: [pricing](https://neo4j.com/pricing/), [Aura limits](https://neo4j.com/docs/aura/products-tiers-and-limits/), [free tier rules](https://support.neo4j.com/s/article/16094506528787-Support-resources-and-FAQ-for-Aura-Free-Tier), [HTTPS Query API](https://neo4j.com/docs/aura/connecting-applications/query-api/), [access roles](https://support.neo4j.com/s/article/5787249790739-Role-Based-Access-Control-RBAC-in-Neo4j-Aura). CAG: [Chan et al.](https://arxiv.org/abs/2412.15605).
Dataset: [CSIC 2010](https://www.tic.itefi.csic.es/dataset/) and [its limitations](https://arxiv.org/pdf/2002.04059).
