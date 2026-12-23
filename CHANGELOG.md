# Changelog

## 2026-12-23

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
