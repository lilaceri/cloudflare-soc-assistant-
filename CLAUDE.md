# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

The design documents, the synthetic traffic dataset, an offline comparison of detectors, the shared feature code, a scorer and a model export exist. The Cloudflare application is being built story by story.

- `HLD.md`: architecture, decisions and constraints. Section 9 lists the decisions made before building.
- `BACKLOG.md`: the original plan. Stories (`S3.1` etc.) are also GitHub issues with the same title prefix. The two do not sync; progress is tracked in the issues. Follow its priority order: detecting incidents and asking the chatbot about them come first.
- `docs/dataset-spec.md`: event schema, labels, scenarios, streaming rules and known limitations.

## Commands

Run everything from the repository root. The dataset scripts need only the Python 3 standard library.

```bash
python3 data/generate.py               # build the full dataset into data/full/ (a few seconds)
python3 data/check_full.py             # check it, including a rebuild from the same seed
python3 data/sample/make_sample.py     # rebuild the small committed sample
python3 data/sample/check_sample.py    # check the sample
```

The detector comparison has its own environment and a pytest suite. It calls the TypeScript code, so it needs Node 22.6 or later, but none of the npm packages:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-eval.txt
.venv/bin/python -m pytest --doctest-modules tests detector_eval                     # all tests and doctests
.venv/bin/python -m pytest tests/test_metrics.py::test_group_max                     # one test
.venv/bin/python -m mypy --strict --ignore-missing-imports detector_eval             # types
ruff check --line-length 130 detector_eval tests                                     # lint; ruff is not in the requirements file
.venv/bin/python -m detector_eval                                                    # run it; needs data/full/
.venv/bin/python -m detector_eval.ensemble_run fit                                   # ensemble evaluation, step 1
.venv/bin/python -m detector_eval.ensemble_run test 101                              # step 2, for seeds 101 to 105
.venv/bin/python -m detector_eval.export                                             # train and export models/detector.json; needs data/full/
```

`docs/quality-report.md` lists the commands that measure the finished demo (detection per scenario, speed, assistant answers).

The Cloudflare application needs its npm packages (`npm ci`). To change packages, use `npx npm@11 install`, because npm 10 crashes on Vitest's dependencies.

```bash
npm test                        # all TypeScript tests
npx vitest run -t "NAME"        # one TypeScript test
npm run build                   # build the UI into ui/dist/
npm run check                   # Biome and type checks; npx biome check --write . fixes formatting
npx wrangler d1 migrations apply soc-assistant --local   # update the local database; npm run deploy updates the demo
npx wrangler d1 execute soc-assistant --local --file src/testing/test-data.sql   # load made-up records locally
npm run deploy                  # check, test, build and deploy to the demo environment
npm run dev                     # local environment with recorded LLM replies: UI on localhost:8788, backend on localhost:8787
npm run dev:llama               # the same with the real Llama, which uses the free allowance
```

The two `check_*.py` scripts test the dataset. They print PASS/FAIL lines and exit non-zero on failure. There is no option to run a single check. `check_full.py` needs `generate.py` to have been run first.

## Dataset code

- `data/generate.py` imports `SCENARIOS`, user agents, search terms and other constants from `data/sample/make_sample.py`. Changing those changes both datasets.
- `SCENARIOS` is the single source for each scenario's class, OWASP category and expected alert. In `generate.py`, each scenario is a `Traffic` method with the same name, looked up with `getattr`. A new scenario needs an entry in `SCENARIOS`, a method in `generate.py`, traffic in `make_sample.py` and a mention in the spec.
- Output must be reproducible. Take all randomness from the seeded generator, and expect any added or reordered random call to change the data. After a change, rebuild and commit the affected files: `data/full/manifest.json`, or the sample's `events.ndjson` and `labels.ndjson`. Update the counts quoted in the spec too.
- `data/full/` is ignored by Git except for `manifest.json`, which holds checksums of the uncompressed content.
- Avoid shortcuts that reveal attackers without looking at behaviour. `check_full.py` tests combinations of `referer`, session ID and script user agent.
- Training contains only normal and routine benign traffic. Sets must not share clients, and validation and test must not share payloads.
- Use only reserved addresses (`198.18.0.0/15`), private ASNs and `.example` hosts.
- `data/csic_database.csv` (CSIC 2010) is reserved as a final held-out test for the request detector. Do not train on it, tune on it or write rules from it; see section 8 of the spec. `python3 data/prepare_csic.py` converts it into `data/csic/`.
- The CSIC file and `data/csic/` have unconfirmed usage terms and are ignored by Git. Do not commit them, because the repository is public.

## Shared code and export

- `src/features.ts` (windows and features) and `src/score.ts` are the only copies of that code, for training and for the future Window DO. Python reaches them through `src/cli.ts`. `FEATURES` is listed in both languages; `build_windows` raises an error if the lists differ.
- `detector_eval/export.py` saves the model only if TypeScript and Python scores match. XGBoost adds in single precision, so `score.ts` must keep its `Math.fround` calls.
- `models/` is ignored by Git. Raise `VERSION` in `export.py` when the format, features or training method change.

## Cloudflare application

- `src/index.ts` is the backend Worker (`soc-assistant-api`). `ui/` is the Pages project (`soc-assistant`): React screens in `ui/src/`, and `ui/functions/api/` for the link to the backend.
- `ui/src/chat.ts` is the chat panel, mounted by `App.tsx`. It follows Cloudflare's `llm-chat-app-template`: plain HTML and JavaScript with streamed replies. Set text with `textContent`, not the template's `innerHTML`, because traffic text is untrusted.
- The backend has no public address. `ENVIRONMENT` is `demo` in `wrangler.jsonc`, and `npm run dev` sets it to `local`.
- **Detection path:** `simulator.ts` (sends traffic every 2 s) → `window.ts` (cleans it with `ingest.ts`, stores it, scores every 5 s) → `detect.ts` (reasons, group, severity) → `incidents.ts` (D1). All times inside it are on the simulator's clock, so speed does not change the features.
- Secrets are removed at ingest after the payload is measured, so stored events carry `payload`.
- `assets/` is ignored by Git. `npm run assets` fills it from `models/` and `data/full/`, so run `generate.py` and `detector_eval.export` first. Never copy labels into it.
- **Assistant:** `chat.ts` (one Durable Object per chat, public to all visitors; `history.ts` keeps the searchable copy in D1) → `assistant.ts` (the loop with Llama) → `tools.ts` (what it may look up) → `queries.ts`. It gets `readOnly(DB)`, which refuses anything but a single `SELECT`. Tests use `src/testing/ai.ts`, never the real LLM.
- **Graph:** `sync.ts` (the `graph-sync` Workflow, started after each change and nightly) → `graph.ts` (fixed Cypher over Aura's HTTPS API). `pack.ts` puts the open incident's facts and related incidents in front of each question. The login exists only as secrets of the live backend, so locally `connect()` returns null and D1 matching is used. `npm run graph:rebuild` rebuilds the live graph.
- **Example history:** `data/demo/examples.ts` (the plan) → `history.ts` (runs the detector) → `assets/history.json`, written by `npm run assets`. `written.json` holds Llama's texts by incident ID, and IDs depend on the order of the examples; `write_texts.ts` writes them again for about 3,000 neurons. `demo.ts` restores it all from the Simulator object.
- `actions.ts` holds every change that a person can make. Only `takeAction` changes an incident on someone's behalf, and only the page calls it. The LLM's `propose_action` tool stops at `draftAction`.
- `audit.ts` is the append-only log. Save an entry with every change to an incident, and never update or delete entries.
- `llm.ts` chooses between Llama and recorded replies (`LLM` setting). Count neurons with `allowance.ts` after every LLM call.
- Pass traffic to the LLM only through `trafficText`, which marks it as untrusted and keeps each request on one line. `testing/injections.ts` holds the attack attempts.
- `explain.ts` writes explanations. Keep its check that every cited evidence ID exists; Llama does sometimes invent one.
- `SIGN_IN` is `off` in `wrangler.jsonc`, so each browser is a visitor named from its random `x-visitor` ID. `Person.key` tells visitors apart and must never be sent to the page. Take the person from `identify()`, so that Access can be switched on later.
- `migrations/` holds the D1 schema. Never edit a migration that has been pushed; add a new one. Every backend test file starts with all migrations applied to an empty database.
- `ui/package.json` must stay: without it, Wrangler uses the root config for Pages.
- Keep `wrangler` at the exact version that `@cloudflare/vitest-pool-workers` depends on. A second copy costs about 300 MB, and compatibility dates must not be newer than its runtime.

## Detector comparison

- `docs/detector-evaluation.md` holds the rubric (sections 1 to 5, fixed before any run) and the results. Do not change the rubric to suit a result.
- In `detector_eval/`, each client window becomes one row of `FEATURES`. Every detector returns one score per window, each event takes the highest score of the windows containing it, and all thresholds and metrics work on those event scores.
- The original test set and those with seeds 101 to 110 have been used. Tune on validation only, and use new seeds for a fresh test.
- `docs/ensemble-evaluation.md` tests additions to XGBoost + LR (`ensemble.py`), with its own plan fixed in advance.
- Loading one data set takes about 1 GB of memory. Run at most two or three at once; running five has exhausted a 16 GB laptop.
- Never run XGBoost in a process that later forks workers, because they can deadlock.

## Architecture rules from the HLD

The planned flow is: Simulator DO → Ingest Worker → Window DO (60 s window, scored every 5 s) → Incident Workflow → D1 → chat through one SOC Agent DO per conversation, using Llama 3.3 on Workers AI.

- **The model detects, the LLM explains, the analyst decides.** The LLM never scores traffic, sets severity or changes an incident.
- **Read-only is structural.** The agent reaches incident data only through the read-only Query API, plus an append-only log endpoint. Changes go only through the Action API, after a person confirms in the UI.
- **D1 is the system of record.** Neo4j is a copy that can be rebuilt from D1. The LLM never writes graph queries, and incident status is always read from D1.
- **Lists and counts come from the database, not from LLM text.**
- **Traffic is untrusted input to the LLM**, because attackers control URLs and headers.
- **Labels never reach the live detector or the LLM.** They are used offline for training and evaluation. Do not deploy `data/full/labels/`.
- **Feature code exists once, in TypeScript**, and also prepares the Python training data. Models are trained in Python on a laptop, exported as a data file and scored inside the Window DO.
- **The PoC must cost $0.** Free-plan limits shape the design: 10 ms CPU per Worker request (so heavy work goes in DOs), 100,000 DO row writes a day (so store each batch as one row, not one row per event), and 10,000 Workers AI neurons a day.
- When the simulator is sped up, measure the 60 s window in simulated time.

The chosen detector is the diversified, two-phase XGBoost + LR model: `EnsembleXgbLr` with `Parts(diversify=True, two_phase=True)`, called D+T in `docs/ensemble-evaluation.md`. It replaces the Isolation Forest and the separate request model.

## Claude rules

- Automatically commit changes to git using explicit and detailed commit messages
- update prompts.txt file with each promot 
- for any code implementations follow TDD and write relevant tests first: Strict RED → GREEN → REFACTOR test-driven development, including its "Python data science tests" and "Forbidden actions" rules. Run each new test by node ID and confirm it fails for the expected reason first.
Mandatory type hints and Google-style docstrings for all functions and classes; test helpers get a doctest.
Abstraction discipline, security rules, and no credentials, datasets, weights or run outputs in Git.
Documentation records in the same change: changelog, decision log, experiment log, and user docs.
- do not recommend stuff unless asked
- always try to do stuff in the most simple concise way that uses minimal resources and compute 
- close off github issues as you complete them once code is pushed 
