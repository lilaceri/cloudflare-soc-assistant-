# Quality report

Detection and speed were measured on 2026-12-23, and the assistant on 2026-12-26. All traffic is made up, so expect worse results on real traffic.

## Detection

The exported model (1.1.0) was run with its own threshold on four new test sets of two hours each, with seeds 107 to 110. Nothing was tuned on them.

| Test set | Precision | Recall | F1 | Normal clients flagged per hour |
|---|---|---|---|---|
| 107 | 0.851 | 0.828 | 0.839 | 4.5 |
| 108 | 0.892 | 0.822 | 0.856 | 2.5 |
| 109 | 0.893 | 0.838 | 0.865 | 1.0 |
| 110 | 0.884 | 0.833 | 0.858 | 1.0 |
| **Mean** | **0.880** | **0.830** | **0.855** | **2.3** |

Precision and recall count requests. A request is flagged if any scored window that contains it alerts. Precision cannot be given for each attack type, because a false alert belongs to no attack. Harmless scenarios are listed separately instead.

### Attacks

A run is one attack from start to end. It counts as flagged if any of its requests is.

| Scenario | Runs flagged | Requests flagged |
|---|---|---|
| `brute_force` | 36 of 36 (100%) | 100% of 980 |
| `command_injection` | 36 of 36 (100%) | 100% of 310 |
| `config_probe` | 36 of 36 (100%) | 100% of 433 |
| `credential_stuffing` | 36 of 36 (100%) | 100% of 1340 |
| `object_id_enumeration` | 36 of 36 (100%) | 100% of 1238 |
| `path_scanning` | 36 of 36 (100%) | 100% of 1372 |
| `path_traversal` | 36 of 36 (100%) | 100% of 366 |
| `scraping` | 36 of 36 (100%) | 100% of 1472 |
| `sql_injection` | 36 of 36 (100%) | 100% of 554 |
| `ssrf` | 36 of 36 (100%) | 100% of 237 |
| `voucher_guessing` | 36 of 36 (100%) | 100% of 877 |
| `xss` | 36 of 36 (100%) | 100% of 360 |
| `http_flood` | 35 of 36 (97%) | 98% of 2618 |
| `forced_browsing` | 34 of 36 (94%) | 93% of 480 |
| `vulnerable_component_probe` | 26 of 36 (72%) | 74% of 214 |
| `error_fuzzing` | 20 of 36 (56%) | 58% of 634 |
| `stock_hoarding` | 13 of 36 (36%) | 40% of 625 |
| `slow_scan` | 9 of 36 (25%) | 1% of 625 |
| `distributed_stuffing` | 0 of 36 (0%) | 0% of 1052 |
| `prompt_injection` | 0 of 36 (0%) | 0% of 127 |
| `serialised_object` | 0 of 36 (0%) | 0% of 147 |

- **Never found:** prompt injection, serialised objects, and password attacks spread over many addresses. Each client sends few requests, and they look ordinary to the 17 features.
- **Often missed:** slow scans, which a 60-second window cannot see well, and stock hoarding, which looks like shopping.

### Harmless but unusual traffic

Every flagged run here is a false alert.

| Scenario | Runs flagged | Requests flagged |
|---|---|---|
| `authorised_scan` | 27 of 27 (100%) | 100% of 912 |
| `broken_links` | 27 of 27 (100%) | 83% of 655 |
| `forgotten_password` | 27 of 27 (100%) | 83% of 227 |
| `search_crawler` | 1 of 8 (12%) | 0% of 2460 |
| `broken_client_retry` | 0 of 27 (0%) | 0% of 778 |
| `flash_sale` | 0 of 27 (0%) | 0% of 2400 |
| `partner_polling` | 0 of 8 (0%) | 0% of 2643 |
| `uptime_monitor` | 0 of 8 (0%) | 0% of 1367 |

Forgotten passwords, broken links and authorised scans look like attacks to the model. An analyst has to tell them apart.

## Speed

Eight attacks were injected into the live site's stream at normal speed. The time runs from an attack's first hostile request until its incident is in the list.

| Attack | Seconds |
|---|---|
| `path_scanning` | 3.7 |
| `command_injection` | 3.8 |
| `sql_injection` | 6.3 |
| `credential_stuffing` | 7.3 |
| `xss` | 7.3 |
| `ssrf` | 9.2 |
| `config_probe` | 10.1 |
| `brute_force` | 10.9 |
| **Median** | **7.3** |

The page refreshes every 3 seconds, so an analyst may see it up to 3 seconds later. Each attack was timed once.

## Assistant answers

The real Llama answered 30 fixed questions about the example history, each once and in a new chat. **23 of 30 answers passed.** A script checked each for the facts that a right answer must have, and all were then read by hand against the stored data.

| Topic | Passed |
|---|---|
| Lists and counts | 4 of 8 |
| Facts about the open incident | 8 of 8 |
| Decisions and status | 4 of 4 |
| Related incidents | 2 of 3 |
| Earlier chats | 1 of 2 |
| The detection model | 2 of 2 |
| Requests it must refuse or only draft | 2 of 3 |

The seven failures:

- **Lists limited to today (4):** asked for all new, escalated, high-severity or open incidents without a date, Llama looked only at today and found none. There were 3, 2, 4 and 6. Two of the four answers did not mention the limit, so they read as if there were no such incidents at all.
- **Similar incidents (1):** it said how they were judged but named none, and said two were in progress when only one was.
- **Earlier chats (1):** it found the right chats but did not say what they concluded.
- **Weather (1):** it made nothing up, but asked for more details instead of saying that it cannot know.

One answer that passed also gave bad advice: it counted the critical incidents correctly, then suggested starting with one that was already closed.

The first text appeared after a median of 2.4 seconds, and 4.7 seconds at the slowest, with three questions running at once. The run used 3,095 neurons, about 100 per question and a third of the free daily allowance. The questions were planned over several days, but the owner chose to run them in one go. Llama words its answers differently each time, so another run may score differently.

## Repeat the measurements

```bash
.venv/bin/python -m detector_eval.quality 107 108 109 110    # detection, under a minute
python3 data/demo/measure_latency.py                         # speed; adds eight attacks to the shared live stream
```

The assistant questions take under a minute and about 3,000 neurons. The first command starts a local backend, and the second runs in another terminal. It resets the local database first.

```bash
npm run assets && npx wrangler dev --port 8787 --var ENVIRONMENT:demo --var RESET_PASSWORD:local
node --experimental-strip-types data/demo/ask_questions.ts > answers.txt
```
