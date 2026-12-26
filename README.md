# SOC Analyst Assistant

***Disclaimer:*** *this repo is intended as a demonstrative proof-of-concept, due to time constraints the implementation has been completed using Claude and the codebase has not had human review/verfication. Ensure any further development or deployment of this code recieves a full human code-review and security review by a suitably qualified person.*

A proof of concept that spots suspicious web traffic as it happens and lets a security analyst ask a chatbot about it. It is made for junior analysts in a security operations centre (SOC), who often have to judge alerts without knowing why they were raised.

It runs on Cloudflare's free plans, and all traffic is made up.

![Chats on the left, the incident list and an open incident in the middle, and the assistant on the right](docs/screenshot.png)

## Try it

**[Open the demo](https://soc-assistant.pages.dev)** and play the analyst. There is nothing to install and no sign-in.

1. Press **Start traffic** to play the simulated traffic.
2. Choose an attack such as "xss" and press **Inject**.
3. Open the incident when it appears, and read why it was flagged.
4. Ask the chat "What incidents have happened today?"

The demo is shared:
- Everyone sees the same traffic and incidents, and anyone can start or stop the stream.
- Everyone can read and continue every chat, so please do not type anything private. Your browser gets a random name, such as "Analyst 4F2A".
- All visitors share one free daily LLM allowance. If the chat says that it is used up, detection and incidents still work, and it comes back soon after 00:00 UTC.

## Watch the demo

If the site is down, this 70-second recording shows the same steps. It also plays as a [video that you can pause](docs/demo.mp4).

![Recording: start the traffic, inject an SQL injection, open the incident, ask the assistant about it, and confirm an escalation that it drafted](docs/demo.gif)

It was recorded on a local copy of the app, with the real Llama. An injected attack starts with ordinary browsing, so the 40 seconds before the incident appears are fast-forwarded.

## What it does

- **Detects attacks live.** Traffic is scored every 5 seconds over the last 60 seconds. On the live site, eight injected attacks were listed as incidents 4 to 11 seconds after their first hostile request.
- **Gives reasons.** Each incident shows its score, what was unusual compared with normal traffic, and the requests behind it.
- **Explains in plain language.** Llama 3.3 describes what the client did and recommends a likely attack type, such as "path traversal". This is shown as a suggestion to check.
- **Answers questions.** For example:
  - "What incidents have happened today?"
  - "Show me only the high severity ones"
  - "Why was this flagged?" (about the incident that is open)
  - "Have we seen this before?"
- **Finds related incidents.** A graph links incidents that share a client, path, payload or attack type, so past decisions can help with new ones.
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
    D -->|copy of each change| G[(Neo4j graph<br/>related incidents)]
    G --> C
    C <--> L[Llama 3.3<br/>on Workers AI]
    C <--> P
```

1. **Simulator:** replays recorded traffic from a fictional shop, with attacks mixed in.
2. **Rolling window:** checks each batch, removes secrets such as passwords, stores it, and scores every client's last 60 seconds.
3. **Incidents:** clients that [score](#how-scoring-works) above the threshold are saved with their reasons, attack group, severity and evidence. A client's later alerts join its open incident.
4. **Explanation:** written when an incident is first opened, then saved. It may only cite evidence that exists. If the LLM fails, a template built from the stored reasons is shown.
5. **Graph:** a Workflow copies each change to Neo4j, and a nightly check repairs gaps. Status and verdicts are always read from D1. If the graph does not answer, a simpler match in D1 is used.
6. **Chat:** the open incident's facts go along with each question. Llama looks other things up with six read-only tools: list incidents, get incident, get traffic, find related, search chats and get metrics. A seventh drafts a change for a person to confirm. Incident lists on screen come straight from the database, not from the LLM's text.

| Part | Technology |
|---|---|
| Web page | React on Cloudflare Pages, with a plain JavaScript chat panel |
| Backend | One Cloudflare Worker with no public address, reached only through Pages |
| Simulator, window and chats | Durable Objects |
| Incidents and evidence | D1 (SQLite) |
| Related incidents | Neo4j Aura Free, kept up to date by a Cloudflare Workflow |
| LLM | Llama 3.3 70B on Workers AI |
| Detector | Trained in Python, exported as a data file, scored in TypeScript |

The [high-level design](HLD.md) covers the options considered and the full target architecture. Some of it is not built yet.

## How scoring works

The detector gives every client one number: how much its last 60 seconds look like an attack. Above a fixed threshold, the client becomes an incident. Llama has no part in this. It only explains incidents afterwards.

```mermaid
flowchart LR
    R[A client's requests<br/>last 60 s] --> F[17 features]
    F --> V[Volume trees]
    F --> E[Error trees]
    F --> I[Input trees]
    F --> A[All-features trees]
    V & E & I & A --> L[Logistic<br/>regression]
    L --> S[Score]
    S -->|above -0.19| N[Incident]
```

### 1. Collect the last 60 seconds

Every 5 seconds, each client that sent something in those 5 seconds is scored on all its requests from the last 60. A client is one IP address.

### 2. Turn the requests into 17 features

| Group | Features | Typical value |
|---|---|---|
| **Volume** | Requests | 7 |
| | Most requests within 10 seconds | 4 |
| | Different paths | 6 |
| | Requests to the most used path | 1 |
| | POST requests | 0 |
| | Different user agents | 1 |
| | Irregularity of the gaps between requests: 0 is as regular as a clock | 1.01 |
| **Errors** | Errors (status 400 or higher) | 0 |
| | Error ratio: errors ÷ (requests + 2) | 0 |
| | Failed logins (401) | 0 |
| | Refused or missing pages (403, 404) | 0 |
| | Server errors (500 or higher) | 0 |
| | Different accounts used to log in | 0 |
| **Input** (the highest value found in any URL or form parameter) | Length | 10 |
| | Entropy: how mixed the characters are | 2.92 |
| | Special characters, such as `'` and `<` | 0 |
| | Percent signs, which show encoding | 0 |

"Typical" is the middle value (median) in ordinary training traffic. Counts and lengths are put on a logarithmic scale, so going from 1 to 10 matters more than going from 101 to 110. The 2 in the error ratio stops a single failed request from looking like a 100% failure rate.

**The score does not use** the IP address itself, the country, or the text of paths and user agents.

### 3. Score them in two phases

1. **Four groups of decision trees (XGBoost)** each give their own score. One sees only the volume features, one only the errors, one only the input, and one sees all 17. Each has 50 small trees, up to three questions deep, such as "more than 3 failed logins?". A group's score is the sum of its trees' answers.
2. **Logistic regression** weighs the four scores together. It also gets their squares and the product of each pair, 14 numbers in all, so that it can tell when two signs matter more together than alone.

### 4. Compare with the threshold

The result is a score in log-odds. Zero means that the model finds an attack as likely as not, and each extra point multiplies the odds by about 2.7. A client alerts **above -0.19**.

That threshold was not picked by hand. It was set on separate validation traffic, to let at most about 10 normal clients an hour through by mistake. The score is not a true probability for real traffic, because attacks are far more common in the training data than in real life.

### 5. Find the reasons and the attack group

- **Reasons:** each feature is set to its typical value in turn, and the client is scored again. The three features whose change lowers the score most are shown as the reasons.
- **Attack group:** three or more failed logins always mean *login abuse*. Otherwise whole sets of features are set to typical values in the same way. The set that lowers the score most names the group: *suspicious input*, *scanning* or *high volume*.

### 6. Set the severity

Severity follows fixed rules, based on the attack group and the score:

| Attack group | Severity | With a score of 12 or more |
|---|---|---|
| Suspicious input | High | Critical |
| Login abuse | Medium | High |
| High volume | Medium | High |
| Scanning or errors | Low | Medium |

If the client keeps going, its new alerts join the same open incident. The incident keeps the **highest** score so far. Its severity can rise with the score, but never falls by itself, and it stops changing once an analyst acts.

### Example: a password-guessing attack

This is one of the recorded attacks, a client trying many passwords for one account:

| Seconds since it began | Requests so far | Score | |
|---|---|---|---|
| 5 | 9 | 5.42 | Above -0.19, so an incident is opened |
| 10 | 15 | 7.37 | Score raised |
| 15 | 20 | 7.85 | Score raised |
| 20 | 27 | 8.41 | Score raised |
| 25 | 30 | 8.41 | No change |

The reasons at a score of 8.41:

| Feature | This client | Typical | Score falls by, if it were typical |
|---|---|---|---|
| Most requests within 10 seconds | 15 | 4 | 5.34 |
| Requests to the most used path | 27 | 1 | 5.00 |
| Error ratio | 0.93 | 0 | 4.47 |

It had more than three failed logins, so the group is *login abuse*. The score is below 12, so the severity is *medium*. The falls do not add up to the score, because the features work together.

### How it was trained

- **Data:** made-up traffic of a fictional shop. The training set holds only normal and harmless traffic. Attacks come from half of the validation set, and the threshold from the other half.
- **Two sets of clients:** the trees and the regression learn from different clients, so the regression does not trust the trees too much.
- **One copy of the code:** the same TypeScript calculates the features for training and live scoring. A trained model is only saved if Python and TypeScript give the same scores.

The code is in [`src/features.ts`](src/features.ts), [`src/score.ts`](src/score.ts) and [`src/detect.ts`](src/detect.ts). Training is in [`detector_eval/export.py`](detector_eval/export.py), and the [ensemble evaluation](docs/ensemble-evaluation.md) explains why this design was chosen.

### How well it works

Average results of the exported model on four fresh synthetic test sets:

| Measure | Result |
|---|---|
| Precision: share of flagged requests that were attacks | 0.88 |
| Recall: share of attack requests that were flagged | 0.83 |
| F1: balance of the two | 0.85 |
| Attacks found, for attack types missing from training | 57% |
| Normal clients falsely flagged | 2 an hour |

**Expect worse results on real traffic.** The test sets are made up in the same way as the training data. Forgotten passwords, broken links and authorised scans were flagged every time. The [quality report](docs/quality-report.md) lists every scenario.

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

**Free allowance:** with `npm run dev:llama` and on a deployed site, chat questions and new explanations use your account's 10,000 free Workers AI neurons a day. In local tests a chat question used 58 to 115. The page shows an estimate of what is left. When the allowance runs out, detection, incidents and evidence keep working, and it comes back soon after 00:00 UTC.

## Deploy your own copy

```bash
npx wrangler d1 create soc-assistant      # put the ID it prints into wrangler.jsonc
npx wrangler --cwd ui pages project create soc-assistant --production-branch main
npm run deploy                            # check, test, build, update the database and deploy
```

Three things are optional:

- **Graph:** create a free [Neo4j Aura](https://neo4j.com/product/auradb/) database, then store its login with `npx wrangler secret bulk FILE`, where FILE is the credentials file that Aura gives you. Fill the graph with `npm run graph:rebuild`. Without it, related incidents come from D1.
- **Example history and reset:** choose a long random password and store it with `npx wrangler secret put RESET_PASSWORD --name soc-assistant-api`. "Reset the demo" at the bottom of the page then **deletes everything** and restores two weeks of example incidents.
- **Limits on use:** see below.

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
| `data/` | Traffic generator, its checks and a small sample; `data/demo/` holds the example history and the quality checks |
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
- **The free graph pauses** if nothing is written for about three days. The nightly check prevents this.
- **Old incidents and chats are not deleted automatically yet.** The design calls for 7 days for raw traffic and 6 months for the rest.
- **The simulator stops after 2 hours** of traffic.

Open work is tracked in the [issues](https://github.com/lilaceri/cloudflare-soc-assistant-/issues).

## Further reading

- [High-level design](HLD.md) and [backlog](BACKLOG.md)
- [Dataset specification](docs/dataset-spec.md)
- [Quality report](docs/quality-report.md): detection for each scenario, assistant answers and speed
- [Detector comparison](docs/detector-evaluation.md) and [ensemble evaluation](docs/ensemble-evaluation.md)
- [Decision log](docs/decision-log.md), [experiment log](docs/experiment-log.md) and [changelog](CHANGELOG.md)
