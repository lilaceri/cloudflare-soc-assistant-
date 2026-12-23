# Synthetic Traffic Dataset: Specification

This dataset trains and tests the anomaly detector, and is replayed as the live demo stream. It supports the [high-level design (HLD)](../HLD.md) and backlog story S3.1. The [generator](../data/generate.py) builds the full dataset in a few seconds, and a small [sample](../data/sample/) shows the format.

**In short:** a seeded Python script simulates clients of a fictional shop and mixes in labelled benign and malicious anomalies. Events are stored as NDJSON (one JSON object per line), gzipped for the full dataset. Labels are kept in a separate file.

## 1. How to create it

| Approach | Time | Storage | Ease of analysis | Verdict |
|---|---|---|---|---|
| **Simulated clients and attack templates** | Low. Work grows as O(n log n), because events are sorted by time | Any size | Exact labels with known causes | **Chosen** |
| Public dataset (CSIC 2010) | Low | Fixed | No per-client behaviour to learn from | Held-out payload test only (section 8) |
| Real test site attacked with scanners | High: a site and tools to set up | Larger | Realistic, but harder to label | Later, as a realism check |
| LLM-written logs | High per event | Any size | Unreliable timing and rates; hard to reproduce | Rejected |

The HLD suggested taking payloads from CSIC 2010. Its website could not be reached when tried on 2026-12-23, so its usage terms are unconfirmed. This dataset uses its own short payloads instead, and a separately downloaded copy of CSIC is reserved as an external test.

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

**Labels** are stored separately and must never reach the live detector or the LLM. They are used offline for training and evaluation:

| Field | Values |
|---|---|
| `event_id` | Matches the event |
| `class` | `normal`, `benign_anomaly`, `malicious` |
| `scenario`, `scenario_run_id` | For example `sql_injection`, `sql_injection-001` |
| `owasp` | `A01` to `A10`, or null |
| `expected_detector` | `behaviour`, `request`, or null |
| `expected_alert` | `yes`, `no`, `maybe` (benign, may alert), `miss` (attack the design is expected to miss) |
| `variant` | Full dataset only. `loud` (fast, mostly fails), `quiet` (about three times slower, mostly succeeds), or null |
| `cover` | Full dataset only. `true` for ordinary page views an attacker makes before attacking |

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

```bash
python3 data/generate.py      # writes data/full/
python3 data/check_full.py    # rebuilds it, compares, and checks it against this specification
```

Both need only the Python standard library. The data is not stored in Git, because the same seed always rebuilds it. `data/full/manifest.json` is stored, with a checksum for every file, so a rebuild can be confirmed.

| Set | Contents | Normal | Benign anomaly | Malicious | Used for |
|---|---|---|---|---|---|
| Train | Normal and routine benign only | 142,566 | 1,434 | 0 | Fitting the model |
| Validation | Adds 12 attack types and 3 held-out benign types | 136,681 | 2,892 | 4,427 | Setting the alert threshold |
| Test and demo | Every scenario | 136,638 | 2,924 | 4,438 | Final metrics and the live stream |

- **Size:** each set is 2 hours and 144,000 events, from about 11,000 clients. The three streams total 187 MB raw or 20 MB gzipped, plus 6 MB of gzipped labels.
- **Runs:** each attack runs 9 times in the test set and 12 in validation, split between loud and quiet. The two expected misses have only quiet runs.
- **Separation:** no client or event appears in two sets, and validation and test use different payloads. Nine attack types appear only in the test set, to show how the detector copes with attacks it was not tuned on.
- **Scoring:** count detected scenario runs, not events. Otherwise one flood outweighs every other attack.

| Path in `data/full/` | Contents |
|---|---|
| `stream/<set>/events-000.ndjson.gz` to `events-023` | 5-minute chunks, each up to 0.4 MB. Cloudflare allows 25 MiB per static file |
| `scenarios/<scenario>.ndjson.gz` | One run of each scenario, from offset 0, for the "inject incident" button |
| `labels/<set>.ndjson.gz` | Labels. **Do not deploy this folder with the app** |

### Avoiding shortcuts

A detector should learn behaviour, not quirks of the generator. So some attackers browse normally first, and some send a `referer` and session ID. Some normal clients are scripts, mobile apps, or shoppers who block cookies or never send a `referer`. The checker confirms that no combination of `referer`, session ID and script user agent is mostly malicious.

### Can the attacks be detected?

Two quick experiments used 60 s windows, evaluated every 20 s. They test the data and are not the project's detector.

| Method | Result on the test set |
|---|---|
| A limit on each of 9 client features, taken from training traffic | Caught all 51 loud runs and 44 of 48 quiet runs of the `behaviour` attacks. About 7 normal clients an hour went over a limit |
| Pattern rules for payloads | Caught all 72 runs of the `request` attacks, with no hits on normal traffic. The rules were written knowing the payloads, so this is a best case |
| A basic Isolation Forest on 10 client features | Reliably caught only `brute_force` and `credential_stuffing`, even when allowed about 25 false alerts an hour |

- Both expected misses were missed by all three methods.
- The routine benign scenarios never alerted.
- **An Isolation Forest alone is not enough.** It missed loud floods and scans that simple limits catch. Story S4.3 should compare it with per-feature limits, or combine them.

## 6. Streaming rules

1. Every 2 s, send the events that are now due: about 40 events, or 17 KB, with peaks of around 90 events.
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

## 8. External held-out test: CSIC 2010

CSIC 2010 is reserved for one final check of the **request detector**, on attacks this project did not write. It must not be used for training, choosing features, writing rules or the live stream.

```bash
python3 data/prepare_csic.py   # needs data/csic_database.csv
```

The source file and the output in `data/csic/` are ignored by Git, because the usage terms are unconfirmed.

| What a detector needs | In CSIC? |
|---|---|
| Method, path, query, body | Yes |
| Payload length, entropy, special characters, encoding | Yes, calculated from the query and body |
| Client address, time, session behaviour | No. Session IDs are unique to each row and there are no timestamps |
| Status, response size, duration | No |
| Useful user agent | No: every row has the same one |
| Attack type or OWASP category | No: only normal or anomalous |

So it suits the request detector, and cannot test the behaviour detector at all.

| File in `data/csic/` | Normal | Anomalous | Purpose |
|---|---|---|---|
| `calibration.ndjson.gz` | 4,868 | 0 | Setting the threshold for this site |
| `test.ndjson.gz` | 4,776 | 15,964 | The held-out test, with labels in `labels.ndjson.gz` |

The 61,065 source rows contain only 25,608 different requests, so repeats are merged.

**Rules for using it**

1. **Set the threshold again on the calibration file.** CSIC is a different shop with longer forms. Simple payload limits taken from our training data flagged 42% of its normal requests; limits from the calibration file flagged 1.2%.
2. **Measure features on each parameter value, not the whole payload.** This transfers better: limits from our training data then flagged 8% of normal requests.
3. **Do not use the HTTP method as a feature here.** `PUT` appears only on anomalous requests.
4. **Report it separately, and do not expect high recall.** Some rows are labelled anomalous without an obvious attack, such as a misspelt parameter name. Simple recalibrated limits caught only 17% to 23%.
5. **Run it once, at the end.** Tuning against the result would stop it being held out.

## 9. Limitations

- **Results will look better than on real traffic.** The UI should say so, as the HLD already requires.
- **Payload rules look perfect here because the payloads are textbook examples.** Real attackers disguise theirs.
- **Normal traffic has no daily rhythm**, because each set covers only 2 hours.
- **Countries and networks carry no signal.** They are assigned at random, so do not use them as features.
- **The sample still has the shortcuts described in section 5.** Its attacks never send a `referer`, and 73% of its malicious events are errors, against 51% in the test set.
