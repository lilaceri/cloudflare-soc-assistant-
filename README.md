# SOC Analyst Assistant

A proof of concept that spots suspicious web traffic as it happens and lets a security analyst ask a chatbot about it. It is made for junior analysts in a security operations centre (SOC), who often have to judge alerts without knowing why they were raised.

It runs on Cloudflare's free plans, and all traffic is made up.

![Live incidents on the left and the chat on the right](docs/screenshot.png)

## Try it

**[Open the demo](https://soc-assistant.pages.dev)** and play the analyst. There is nothing to install and no sign-in.

1. Press **Start traffic** to play the simulated traffic.
2. Choose an attack such as "xss" and press **Inject**.
3. Open the incident when it appears, and read why it was flagged.
4. Ask the chat "What incidents have happened today?"

The demo is shared:
- Everyone sees the same traffic and incidents, and anyone can start or stop the stream.
- Everyone can read and continue every chat, so please do not type anything private. Your browser gets a random name, such as "Analyst 4F2A".
- All visitors share one free daily LLM allowance. If the chat says that it is used up, detection and incidents still work, and it resets at 00:00 UTC.

## What it does

- **Detects attacks live.** Traffic is scored every 5 seconds over the last 60 seconds. In a local test, an injected attack appeared as an incident in 4.2 seconds.
- **Gives reasons.** Each incident shows its score, what was unusual compared with normal traffic, and the requests behind it.
- **Explains in plain language.** Llama 3.3 describes what the client did and recommends a likely attack type, such as "path traversal". This is shown as a suggestion to check.
- **Answers questions.** For example:
  - "What incidents have happened today?"
  - "Show me only the high severity ones"
  - "Why was this flagged?" (about the incident that is open)
- **Keeps every chat.** Chats are listed beside the incidents. Anyone can search, read and continue them, and the assistant can look up what was said before.
- **Records decisions.** Assign an incident to yourself, set a verdict, change its severity, add a note, escalate, close or reopen it. Every change needs a reason. You can also ask in the chat: the assistant drafts the change on a card, and nothing happens until you confirm it.
- **Keeps a history.** Each incident lists who did what and when, and a button checks that no entry was altered.
- **Lets you stage an attack.** You can start, speed up and stop the simulated traffic, and inject any of 26 scenarios.

## How it works

```mermaid
flowchart LR
    S[Simulator] -->|every 2 s| W[Rolling window<br/>last 60 s]
    M[Detector<br/>XGBoost + LR] --> W
    W -->|alerts, every 5 s| D[(D1 database<br/>incidents, evidence)]
    D --> P[Web page]
    D -->|read-only tools| C[Chat]
    C <--> L[Llama 3.3<br/>on Workers AI]
    C <--> P
```

1. **Simulator:** replays recorded traffic from a fictional shop, with attacks mixed in.
2. **Rolling window:** checks each batch, removes secrets such as passwords, stores it, and scores every client's last 60 seconds.
3. **Incidents:** clients that score above the threshold are saved with their reasons, attack group, severity and evidence. A client's later alerts join its open incident.
4. **Explanation:** written when an incident is first opened, then saved. It may only cite evidence that exists. If the LLM fails, a template built from the stored reasons is shown.
5. **Chat:** Llama looks facts up with five read-only tools: list incidents, get incident, get traffic, search chats and get metrics. A sixth drafts a change for a person to confirm. Incident lists on screen come straight from the database, not from the LLM's text.

| Part | Technology |
|---|---|
| Web page | React on Cloudflare Pages, with a plain JavaScript chat panel |
| Backend | One Cloudflare Worker with no public address, reached only through Pages |
| Simulator, window and chats | Durable Objects |
| Incidents and evidence | D1 (SQLite) |
| LLM | Llama 3.3 70B on Workers AI |
| Detector | Trained in Python, exported as a data file, scored in TypeScript |

The [high-level design](HLD.md) covers the options considered and the full target architecture. Some of it is not built yet.

## The detector

The detector combines gradient-boosted trees (XGBoost) with logistic regression (LR). It uses 17 features of each client's last 60 seconds, such as request rate, error ratio, failed logins and special characters. The same TypeScript code calculates them for training and for live scoring.

Results of the exported model on a fresh synthetic test set:

| Measure | Result |
|---|---|
| Precision: share of flagged events that were attacks | 0.88 |
| Recall: share of attack events that were flagged | 0.84 |
| F1: balance of the two | 0.86 |
| Attack runs found, for attack types missing from training | 60% |
| Normal clients falsely flagged | 0 |

**Expect worse results on real traffic.** These figures come from one synthetic test set. Unusual but harmless behaviour, such as a forgotten password, is still often flagged.

Severity follows fixed rules:

| Attack group | Severity | With a score of 12 or more |
|---|---|---|
| Suspicious input | High | Critical |
| Login abuse | Medium | High |
| High volume | Medium | High |
| Scanning or errors | Low | Medium |

## Run it locally

You need:
- Node 22.6 or later, and Python 3 (tested with 3.10)
- a free Cloudflare account, only if you want real answers from Llama. Otherwise recorded replies are used
- about 1 GB of disk space

```bash
# 1. Install the packages
npm ci
python3 -m venv .venv && .venv/bin/pip install -r requirements-eval.txt

# 2. Build the traffic and train the detector (well under a minute)
python3 data/generate.py
.venv/bin/python -m detector_eval.export

# 3. Start with recorded LLM replies: free, and no Cloudflare account needed
npm run dev

# Or start with the real Llama
npx wrangler login
npm run dev:llama
```

Open http://localhost:8788 and follow the steps under [Try it](#try-it).

**Free allowance:** with `npm run dev:llama` and on a deployed site, chat questions and new explanations use your account's 10,000 free Workers AI neurons a day. In local tests a chat question used 58 to 115. The page shows an estimate of what is left. When the allowance runs out, detection, incidents and evidence keep working, and it resets at 00:00 UTC.

## Deploy your own copy

```bash
npx wrangler d1 create soc-assistant      # put the ID it prints into wrangler.jsonc
npx wrangler --cwd ui pages project create soc-assistant --production-branch main
npm run deploy                            # check, test, build, update the database and deploy
```

If the project name `soc-assistant` is taken, your site gets a slightly different address.

**Anyone who has the address can use the site.** The demo has no sign-in (`SIGN_IN` is `off` in `wrangler.jsonc`), so anyone can use up your daily allowance. Put Cloudflare Access in front of it to limit who gets in.

## Tests

```bash
npm test                 # backend, inside Cloudflare's runtime, and web page
npm run check            # formatting, lint and types
.venv/bin/python -m pytest --doctest-modules tests detector_eval   # detector
python3 data/check_full.py                                         # dataset
```

Tests never call the real LLM, so they are free and need no Cloudflare account. GitHub Actions runs the TypeScript and Python tests on every push. [CLAUDE.md](CLAUDE.md) lists more commands, including those for the detector evaluations.

## Project layout

| Path | Contents |
|---|---|
| `src/` | Backend: simulator, window, scoring, incidents, chat and explanations |
| `ui/` | Web page, and the link from Pages to the backend |
| `migrations/` | Database tables |
| `data/` | Traffic generator, its checks and a small sample |
| `detector_eval/` | Training, comparison and export of detectors |
| `tests/` | Python tests; TypeScript tests sit beside the code |
| `docs/` | Dataset, evaluations, decisions and experiments |

The full dataset, the trained model and other generated files are not in Git. The commands above rebuild them.

## Security

- **The assistant can only read and draft.** Its view of the database refuses anything except a single `SELECT`.
- **Traffic is treated as hostile.** Attackers control URLs and form text, so the LLM is told to treat them as data. The page shows all text as plain text, so links, images and HTML never work. Ten injection attempts against the real Llama had no effect, though a small test like this cannot prove that none ever will.
- **Secrets are removed** before traffic is stored.
- **History is tamper-evident.** Detections, questions, answers and evidence views go into a log whose entries are linked by hashes. A check finds altered or missing entries, except the newest ones. Someone with full database access could still rewrite the whole log.
- **Training labels stay offline.** They never reach the live detector or the LLM.
- **Nothing points at real systems.** The dataset uses reserved addresses and `.example` hosts.

## Known limits

- **Slow or spread-out attacks are missed.** The window covers 60 seconds and one client at a time. Prompt injection, serialised objects and stock hoarding are not detected either. With one recording of each scenario, 19 of the 26 were flagged.
- **The LLM can be wrong.** Its suggested attack type can change between runs of the same incident.
- **Names are not proof of identity.** Without sign-in, clearing the browser's data gives a visitor a new name.
- **Old incidents and chats are not deleted automatically yet.** The design calls for 7 days for raw traffic and 6 months for the rest.
- **The simulator stops after 2 hours** of traffic.

Planned work, including a graph of related incidents, is tracked in the [issues](https://github.com/lilaceri/cloudflare-soc-assistant-/issues).

## Further reading

- [High-level design](HLD.md) and [backlog](BACKLOG.md)
- [Dataset specification](docs/dataset-spec.md)
- [Detector comparison](docs/detector-evaluation.md) and [ensemble evaluation](docs/ensemble-evaluation.md)
- [Decision log](docs/decision-log.md), [experiment log](docs/experiment-log.md) and [changelog](CHANGELOG.md)
