# Changelog

## 2026-12-26

- Added a demo recording to the readme, as an animated image and a video, for when the site is down.
- Finished the quality report: the real Llama answered 23 of 30 fixed questions correctly. Most failures were lists wrongly limited to today (S10.2).

## 2026-12-24

- Fixed the estimate of the free LLM allowance: after a refusal it stayed at zero for the whole day, even once Llama answered again. Cloudflare goes on refusing for a while after 00:00 UTC, and the messages now say so.

## 2026-12-23

- The readme explains step by step how the model scores a client, with a worked example. Added a quality report with results for each scenario and the detection speed (S10.2).
- Fixed incidents that seemed not to open: with a long list, the details appeared far below it. The list now scrolls by itself, and opened details are brought into view.
- Added an example history of two weeks: 24 incidents that the detector really found in recorded traffic, with decisions by "Example analysts" and texts that Llama wrote once (S10.1).
- Added the reset, for the owner only: it deletes everything and restores the example history, also in the graph. It needs the secret `RESET_PASSWORD` (S10.1).
- Llama now sees the user agents behind an incident, knows more attack names, and is told that a user agent proves nothing. A tool call that it writes into its answer is run instead of shown.
- Added the Neo4j graph: a copy of incidents and what connects them. A Workflow copies each change, a nightly check repairs gaps, and `npm run graph:rebuild` rebuilds it (S8.1).
- The assistant can find related incidents, say how they connect and how they were judged. If the graph gives no answer, a simpler match in D1 is used and the answer says so (S8.2).
- When an incident is open, its reasons, evidence, decisions and related incidents go along with each question (S8.3).
- Analysts can assign, judge, re-rate, annotate, escalate, close and reopen incidents. Each change needs a reason, and is refused if the incident changed since it was opened (S9.1).
- The assistant can draft such a change on a card, which a person confirms or rejects. Drafts and outcomes are logged (S9.2).
- Each incident shows its history, with a check that no entry was altered (S9.3).
- The page shows an estimate of the free LLM allowance that is left today (S6.6).
- `npm run dev` now uses recorded LLM replies, so it costs nothing and needs no Cloudflare login. `npm run dev:llama` uses the real one (S6.6).
- Fixed a way for hostile traffic to forge facts for the LLM with line breaks. Explanations with links or HTML are refused. Added ten injection attempts as tests (S6.5).
- Chats are now shared: every visitor can list, search, read and continue them, and only the browser that started a chat can archive it. Chats from before this change are no longer reachable, because they were private (S7.1, S7.2, S7.3).
- Reopened chats show each incident's current status, and incidents list the chats about them (S7.1, S7.3).
- The assistant can search earlier chats (S7.2).
- Added a tamper-evident audit log of detections, questions, answers and evidence views (S2.4, S5.3).
- Visitors get an automatic name for their browser, such as "Analyst 4F2A" (S9.1).
- Settled that the simulator stays the only traffic source, and that incidents are saved directly without a Workflow (S3.3, S5.1).
- Made the demo public by design: the readme links to it, and it needs no sign-in.
- Added a readme with setup steps, results and known limits.
- Llama now assesses an incident's traffic and recommends one named attack type, in explanations and in chat. This replaces the planned named rules (S4.4).
- Removed per-client summaries from the plans: the detector scores the whole 60 s window (S4.1).
- Added explanations: Llama explains an incident when it is first opened and may suggest a specific attack type. Cited evidence is checked, and a template is used if the LLM fails (S6.4).
- The chat now lists a busy day in full, up to 5,000 incidents (S6.3).
- Added the chat panel beside the incidents. Lists in answers come from the database and open incidents, and an interrupted answer is fetched again (S6.1, S6.3).
- Added saved chats: one Durable Object per person and chat, which streams answers, logs questions, tool calls and answers, and finishes an answer if the connection drops (S6.1).
- Added the assistant's read-only tools (list incidents, get incident, get traffic, get metrics) and the answering loop, which allows at most three rounds of tool calls. The tools use a view of the database that refuses any change (S6.2).
- Added the incidents page: a live, filterable list, incident details, and controls to start, speed up and stop the traffic or inject an attack (S3.2, S5.2, S5.3).
- Added the traffic simulator and the rolling window that scores traffic every 5 s. A failed scoring round is retried and reported as delayed (S3.2, S4.1, S4.4).
- Added alerts with reasons, attack group and severity, saved as incidents with their evidence (S4.4, S5.1). The exported model is now version 1.1.0: the same detector, plus the normal value of each feature.
- Added traffic checks and secret removal at ingest. Payloads are measured first, so scores do not change (S3.3).
- Added test data for local development. `npm run deploy` now updates the demo database first (S2.3).
- Added database indexes and text search over chat messages (S2.3).
- Added the database tables for incidents, evidence, decisions, chats, messages, audit and model versions (S2.3).
- Added a Cloudflare Access sign-in check, switched off for now: every visitor is one shared analyst (S2.2).
- Added Biome, type checks, a GitHub Actions test run on every push, and `npm run deploy` (S2.1).
- Added local and demo environments. The UI reaches the backend over a private service binding (S2.1).
- Added the backend Worker and UI skeleton (S2.1). All TypeScript tests now run in Vitest, the backend ones inside Cloudflare's runtime.
- Chose Neo4j Aura for the incident graph, and decided to go ahead on free plans (S1.4).
- Settled voice (none), chat visibility (owner only) and data retention (7 days for traffic, 6 months for the rest) (S1.4).
- Chose Pages for the UI (S1.4).
- Confirmed that a Worker can read and write Neo4j Aura Free over HTTPS, in about 25 ms per query (S1.3).
- Confirmed that a Durable Object scores a full window at the planned rate in 5 to 8 ms of CPU on the free plan (S1.2).
- Confirmed that Llama 3.3 works with tools on the free plan, at 316 neurons for a typical question (S1.1).
- Added Wrangler, Cloudflare's command-line tool, as a development dependency.
- Added `detector_eval.export`, which trains the chosen detector, sets its alert threshold, measures it on a fresh test set and saves it to `models/detector.json` (S4.3).
- Added a TypeScript scorer and a test that it gives the same scores as Python.
- Moved the feature code to TypeScript (`src/features.ts`), so training and live scoring share it. The Python tools now call it and need Node 22.6 or later. Feature values are unchanged.
- Updated backlog stories S1.2, S3.1, S4.3 and S4.4, and issues #2, #14 and #15, to match the chosen detector.
- Chose the diversified, two-phase XGBoost + LR model as the detector and updated the HLD.
- Added an evaluation of three additions to XGBoost + LR: diversified bases, two-phase interaction and dynamic re-weighting ([results](docs/ensemble-evaluation.md)).
- Reduced the memory the detector comparisons need, by not keeping raw events. Results are unchanged.
- Corrected the explanation of tied scores in the detector evaluation.
- Added `detector_eval`, a tested comparison of one-class SVM, Isolation Forest and XGBoost + LR.
- Added the [evaluation rubric and results](docs/detector-evaluation.md), and the decision and experiment logs.
- Reserved CSIC 2010 as a held-out payload test (`data/prepare_csic.py`).
- Added the full synthetic dataset generator and its checker.
- Added the dataset specification and sample.
- Added the high-level design and delivery backlog.
