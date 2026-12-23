# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

Only the design documents and the synthetic traffic dataset exist. The Cloudflare application (Workers, Durable Objects, UI, model training) is designed but not written, so there is no build, lint or deploy command yet.

- `HLD.md`: architecture, decisions and constraints. Section 9 lists decisions that are still open.
- `BACKLOG.md`: the original plan. Stories (`S3.1` etc.) are also GitHub issues with the same title prefix. The two do not sync; progress is tracked in the issues.
- `docs/dataset-spec.md`: event schema, labels, scenarios, streaming rules and known limitations.

## Commands

Python 3 standard library only; run from the repository root.

```bash
python3 data/generate.py               # build the full dataset into data/full/ (a few seconds)
python3 data/check_full.py             # check it, including a rebuild from the same seed
python3 data/sample/make_sample.py     # rebuild the small committed sample
python3 data/sample/check_sample.py    # check the sample
```

The two `check_*.py` scripts are the test suite. They print PASS/FAIL lines and exit non-zero on failure. There is no option to run a single check. `check_full.py` needs `generate.py` to have been run first.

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

## Architecture rules from the HLD

The planned flow is: Simulator DO → Ingest Worker → Window DO (60 s window, scored every 5 s) → Incident Workflow → D1 → chat through one SOC Agent DO per conversation, using Llama 3.3 on Workers AI.

- **The model detects, the LLM explains, the analyst decides.** The LLM never scores traffic, sets severity or changes an incident.
- **Read-only is structural.** The agent reaches incident data only through the read-only Query API, plus an append-only log endpoint. Changes go only through the Action API, after a person confirms in the UI.
- **D1 is the system of record.** Neo4j is a copy that can be rebuilt from D1. The LLM never writes graph queries, and incident status is always read from D1.
- **Lists and counts come from the database, not from LLM text.**
- **Traffic is untrusted input to the LLM**, because attackers control URLs and headers.
- **Labels never reach the detector or the LLM.** Do not deploy `data/full/labels/`.
- **Feature code exists once, in TypeScript**, and also prepares the Python training data. Models are trained in Python on a laptop, exported as a data file and scored inside the Window DO.
- **The PoC must cost $0.** Free-plan limits shape the design: 10 ms CPU per Worker request (so heavy work goes in DOs), 100,000 DO row writes a day (so store each batch as one row, not one row per event), and 10,000 Workers AI neurons a day.
- When the simulator is sped up, measure the 60 s window in simulated time.

A quick experiment recorded in the dataset spec found that an Isolation Forest alone misses loud floods and scans that per-feature limits catch. Read it before starting on detection (S4.3, S4.4).

## Claude rules

- Automatically commit changes to git using explicit and detailed commit messages
- update prompts.txt file with each promot 
- for any code implementations follow TDD and write relevant tests first: Strict RED → GREEN → REFACTOR test-driven development, including its "Python data science tests" and "Forbidden actions" rules. Run each new test by node ID and confirm it fails for the expected reason first.
Mandatory type hints and Google-style docstrings for all functions and classes; test helpers get a doctest.
Abstraction discipline, security rules, and no credentials, datasets, weights or run outputs in Git.
Documentation records in the same change: changelog, decision log, experiment log, and user docs.
