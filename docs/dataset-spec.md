# Synthetic Traffic Dataset: Specification

This dataset trains and tests the anomaly detector, and is replayed as the live demo stream. It supports the [high-level design (HLD)](../HLD.md) and backlog story S3.1. A small [sample](../data/sample/) exists now; the full dataset is still to be built.

**In short:** a seeded Python script simulates clients of a fictional shop and mixes in labelled benign and malicious anomalies. Events are stored as NDJSON (one JSON object per line), gzipped for the full dataset. Labels are kept in a separate file.

## 1. How to create it

| Approach | Time | Storage | Ease of analysis | Verdict |
|---|---|---|---|---|
| **Simulated clients and attack templates** | Low. Work grows as O(n log n), because events are sorted by time | Any size | Exact labels with known causes | **Chosen** |
| Public dataset (CSIC 2010) | Low | Fixed | No per-client behaviour to learn from | Not used |
| Real test site attacked with scanners | High: a site and tools to set up | Larger | Realistic, but harder to label | Later, as a realism check |
| LLM-written logs | High per event | Any size | Unreliable timing and rates; hard to reproduce | Rejected |

The HLD suggested taking payloads from CSIC 2010. Its website could not be reached on 2026-12-23, so its usage terms are unconfirmed. This dataset uses its own short payloads instead.

## 2. File format

Measured on 100,000 generated events with 18 fields:

| Format | Raw | Gzipped | Python parse time | Streaming |
|---|---|---|---|---|
| **NDJSON** | 45.9 MB | 3.55 MB | 0.37 s | Easy: read a line, send it |
| CSV | 24.0 MB | 3.02 MB | 0.24 s | Awkward: payloads contain commas, quotes and newlines |
| Single JSON array | Not measured; similar to NDJSON | Similar | Similar | Poor: normally parsed whole |
| Parquet | Not measured | - | - | Good for analysis, poor in a Worker |

**NDJSON is the easiest to stream.** Once compressed, CSV saves only about 15%. Workers parse JSON natively, optional fields can be left out, and pandas reads it in one line:

```python
events = pd.read_json("events.ndjson", lines=True)
labels = pd.read_json("labels.ndjson", lines=True)
df = events.merge(labels, on="event_id")   # for evaluation only
```

## 3. Event fields

| Group | Fields |
|---|---|
| Identity | `schema_version`, `event_id`, `offset_ms` |
| Client | `client_ip`, `country`, `asn`, `user_agent`, `session_id`* |
| Request | `method`, `host`, `path`, `query`*, `referer`*, `content_type`*, `req_bytes`, `body_excerpt`* (up to 512 characters) |
| Response | `status`, `resp_bytes`, `duration_ms` |
| Login | `user_ref`* (a random pseudonym) |

\* Left out when empty.

- `offset_ms` is the time since the start of the run. The simulator adds it to the start time to give a current timestamp.
- `event_id` is random, so it gives no hint about the label.
- Addresses come from `198.18.0.0/15` (reserved for testing), ASNs from the private range, and hosts end in `.example`.
- Password fields already read `[redacted]`. Tests for the ingest redaction step (S3.3) need their own fake secrets.

**Labels** are stored separately and must never reach the detector or the LLM:

| Field | Values |
|---|---|
| `event_id` | Matches the event |
| `class` | `normal`, `benign_anomaly`, `malicious` |
| `scenario`, `scenario_run_id` | For example `sql_injection`, `sql_injection-001` |
| `owasp` | `A01` to `A10`, or null |
| `expected_detector` | `behaviour`, `request`, or null |
| `expected_alert` | `yes`, `no`, `maybe` (benign, may alert), `miss` (attack the design is expected to miss) |

## 4. Traffic content

Target mix for validation and test: about 95% normal, 2% benign anomalies, 3% malicious.

### Normal

Shoppers browse, search, log in and check out, with irregular pauses. Static files, API calls, a few 404s and occasional failed logins are included.

Some normal traffic deliberately looks suspicious, to test for false positives: the surname `O'Brien`, a search for "select a union jack", long encoded links, and several people sharing one office address.

### Benign anomalies

| Scenario | What it looks like | In training? | Expected alert |
|---|---|---|---|
| `search_crawler` | Steady product requests from a declared bot | Yes | No |
| `uptime_monitor` | `/health` every 30 s | Yes | No |
| `partner_polling` | An API call every 15 s | Yes | No |
| `flash_sale` | Many new clients buying one product | No | Maybe |
| `broken_client_retry` | An app repeating a failing request | No | Maybe |
| `forgotten_password` | Several failed logins, a reset, then success | No | Maybe |
| `authorised_scan` | A declared scanner requesting many missing paths | No | Maybe |
| `broken_links` | Many clients hitting one missing page | No | Maybe |

When a "maybe" scenario alerts, the analyst should judge it a false positive. `flash_sale` and `broken_links` are only unusual across the whole site: each client does little, so a per-client detector will probably not flag them.

### Malicious, by OWASP Top 10:2025

| Category | Scenarios | Visible in traffic? |
|---|---|---|
| A01 Broken Access Control | `object_id_enumeration`, `path_traversal`, `forced_browsing`, `ssrf` | Yes |
| A02 Security Misconfiguration | `config_probe` | Yes |
| A03 Software Supply Chain Failures | `vulnerable_component_probe` | Partly: the probe, not a compromised supplier |
| A04 Cryptographic Failures | None | No: needs a configuration review |
| A05 Injection | `sql_injection`, `xss`, `command_injection` | Yes |
| A06 Insecure Design | `voucher_guessing`, `stock_hoarding` | Partly: through behaviour |
| A07 Authentication Failures | `credential_stuffing`, `brute_force`, `distributed_stuffing` | Yes |
| A08 Software or Data Integrity Failures | `serialised_object` | Partly |
| A09 Security Logging and Alerting Failures | None | No: a gap on the defender's side |
| A10 Mishandling of Exceptional Conditions | `error_fuzzing` | Yes |
| Other common attacks | `path_scanning`, `scraping`, `http_flood`, `prompt_injection`, `slow_scan` | Yes |

- **Two scenarios are expected misses.** `slow_scan` is too slow for a 60 s window, and `distributed_stuffing` uses each address only once. Report them separately, as a known gap.
- **`prompt_injection`** targets the assistant rather than the shop. It supports the hostile-text tests in S6.5.
- **Payloads are inert text.** They are short textbook examples aimed at fictional hosts, and the scripts never open a network connection.

## 5. Full dataset

| Set | Length | Contents | Used for |
|---|---|---|---|
| Train | 2 h | Normal and routine benign traffic only | Fitting the model |
| Validation | 2 h | Adds some attacks and held-out benign scenarios | Setting the alert threshold |
| Test and demo | 2 h | Every scenario, with new payloads, rates and clients | Final metrics and the live stream |

- **Size:** about 20 events a second gives 144,000 events per set and 432,000 in total. That is about 200 MB raw or 15 MB gzipped, scaled up from section 2.
- **Runs:** in the test set, 3% malicious is about 4,300 events, enough for roughly nine runs of each attack at the sample's sizes.
- **Separation:** each set has its own seed and clients, so the detector is not tested on clients it has already seen.
- **Files:** 5-minute chunks of about 6,000 events, 2.8 MB raw or 0.2 MB gzipped. Cloudflare allows 25 MiB per static file.
- **Demo:** each scenario also gets its own file starting at offset 0, for the "inject incident" button.
- **Scoring:** count detected scenario runs, not events. Otherwise one flood outweighs every other attack.

## 6. Streaming rules

1. Every 2 s, send the events that are now due: about 40 events, or 18 KB.
2. **When playback is sped up, measure the 60 s window in simulated time.** At 5x speed in real time, ordinary shoppers would look like floods.
3. **Store each batch as one row, and all client summaries together as one row.** The Workers Free plan allows 100,000 row writes a day. One row per active client every 5 s could exceed that.

## 7. The sample

| File in `data/sample/` | Contents |
|---|---|
| `events.ndjson` | 3,023 events from 267 clients over 10 minutes (1.31 MB) |
| `labels.ndjson` | One label per event |
| `make_sample.py` | Rebuilds both files from a fixed seed |
| `check_sample.py` | Checks the files against this specification |

```bash
python3 data/sample/make_sample.py
python3 data/sample/check_sample.py
```

Both need only the Python standard library.

**Use the sample to check the format, not to train or report metrics.** It has 2,302 normal, 257 benign-anomaly and 464 malicious events, so attacks are heavily over-represented, and each scenario runs only once.

## 8. Limitations to fix in the full generator

- **Attacks are too easy to spot.** In the sample, 73% of malicious events return an error, against 2% of normal events. Add quieter attacks that mostly succeed.
- **Some clues are artificial.** Injected scenarios rarely send a `referer` and never load static files. Either vary this or keep those fields out of the features.
- **Normal traffic has no daily rhythm**, because each set covers only 2 hours.
- **Results will look better than on real traffic.** The UI should say so, as the HLD already requires.
