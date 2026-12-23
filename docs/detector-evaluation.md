# Comparing Anomaly Detectors: Evaluation Rubric

This rubric compares three ways to detect malicious traffic for story S4.3. **It was written and committed before any of the models were run**, so the scoring could not be adjusted to suit a result.

## 1. Candidates

| Model | How it learns | Sees attacks in training? | Main question |
|---|---|---|---|
| **One-class SVM** (RBF kernel, many features at once) | Draws a boundary around normal traffic | No | Is a smooth boundary tight enough? |
| **Isolation Forest** | Isolates unusual points with random splits | No | Is it better with stronger features than in the earlier quick test? |
| **XGBoost + LR** | Boosted trees turn features into leaf indicators, then logistic regression weighs them | **Yes** | Does it still work on attack types it was never shown? |
| Per-feature limits (reference only, not scored) | One limit per feature, from normal traffic | No | Does a complex model beat something simple? |

**The comparison is not like for like.** XGBoost + LR needs labelled attacks, which a real deployment may not have. Results on unseen attack types are therefore reported and scored separately.

## 2. Rules for a fair test

1. **Same input.** Every model gets the same features for each client's last 60 s, recalculated every 5 s when that client sends something new.
2. **No shortcuts.** Country, network, `referer`, session ID, script user agents and static-file loading are not features, because in this dataset they are artificial.
3. **Data use:**

   | Data | One-class SVM and Isolation Forest | XGBoost + LR |
   |---|---|---|
   | Training set | Fit | Fit, as non-malicious examples |
   | Validation, half A | Not used | Fit: trees and LR on different clients |
   | Validation, half B | Choose settings and threshold | Choose settings and threshold |
   | Test set | Final scores only | Final scores only |

   Halves are split by client and scenario run, so no attack run is in both.
4. **Same tuning effort.** Four settings per model, chosen by recall on half B at the alert budget.
5. **Same alert budget.** The main threshold allows about 10 normal clients an hour to alert on half B. A second threshold, the one with the best F1 on half B, is also reported.
6. **Five random seeds.** Scores use the mean; the spread is reported.
7. **CSIC 2010 stays untouched.** It is reserved for the final model.

## 3. How results are counted

- **Event flagged:** the event was inside an alerting 60 s window for its client.
- **True positive:** a flagged malicious event. **False positive:** a flagged normal or benign-anomaly event. **False negative:** a malicious event never flagged.
- **Cover events** (ordinary page views an attacker makes first) are left out, because they are neither attack nor normal use.
- **Run detected:** at least one of the run's attack events was flagged. Runs matter because one flood has more events than ten injection attempts.
- **Known gaps** (`slow_scan`, `distributed_stuffing`) count in the headline figures. Figures without them are also shown.
- **Uncertainty:** 95% intervals come from resampling whole clients, because events from one client are not independent.

### Required breakdowns

| Breakdown | Reported |
|---|---|
| Malicious | Precision, recall and F1; run recall by scenario, by loud or quiet, and by seen or unseen attack type |
| False positives: benign anomalies | Events and runs flagged for each of the 8 scenarios, split into routine and held out |
| False positives: normal behaviour | Clients and events flagged for each kind of normal client: shopper, shopper with failed logins, shared or returning address, mobile app, customer script |
| Causes | The features furthest from normal in falsely flagged normal clients |

## 4. Scoring

Each criterion scores 0 to 5, at the alert-budget threshold. Points are weight × score ÷ 5, giving a total out of 100.

| Criterion | Weight | 5 | 4 | 3 | 2 | 1 |
|---|---|---|---|---|---|---|
| Malicious event F1 | 20 | ≥ 0.90 | ≥ 0.80 | ≥ 0.65 | ≥ 0.50 | ≥ 0.30 |
| Malicious event precision | 10 | ≥ 0.95 | ≥ 0.85 | ≥ 0.70 | ≥ 0.50 | ≥ 0.30 |
| Malicious event recall | 10 | ≥ 0.90 | ≥ 0.75 | ≥ 0.60 | ≥ 0.45 | ≥ 0.30 |
| Run recall on unseen attack types | 15 | ≥ 0.90 | ≥ 0.75 | ≥ 0.60 | ≥ 0.45 | ≥ 0.30 |
| Normal clients falsely alerted per hour | 15 | ≤ 5 | ≤ 10 | ≤ 15 | ≤ 25 | ≤ 40 |
| Held-out benign runs flagged | 10 | ≤ 20% | ≤ 40% | ≤ 60% | ≤ 80% | < 100% |
| Explainability | 10 | Exact contribution of each feature | - | Approximate, from the model's structure | - | Only by testing changed inputs |
| Exported model size | 10 | ≤ 100 KB | ≤ 500 KB | ≤ 1 MB | ≤ 5 MB | ≤ 20 MB |

- Anything worse than the last column scores 0.
- "Unseen" means the attack types that are not in the validation set, without `distributed_stuffing`.
- If any routine benign scenario alerts, the benign criterion scores at most 2, because crawlers and monitors would alert every day.
- Precision, recall and F1 carry 40% of the weight. They overlap, so F1 is not extra evidence.

**Choosing a winner:** the highest total wins only if it leads by more than 5 points. Otherwise prefer the model that needs no labelled attacks, then the smaller one. If the reference limits match the winner's F1, say so plainly.

## 5. Limits of this evaluation

- The data is synthetic and one generator made every set, so real results will be worse.
- Precision depends on how common attacks are. Here about 3% of events are malicious; real traffic usually has far fewer, which lowers precision.
- The test set was looked at once before, in the quick experiments in the [dataset spec](dataset-spec.md). They influenced the choice of features, so this is not a perfectly blind test.
- The features here are a Python experiment. The HLD requires the final feature code to be written once, in TypeScript.

---

# Results, 2026-12-23

Sections 1 to 5 are unchanged since before the models were run. To repeat the results:

```bash
python3 data/generate.py
python3 -m venv .venv && .venv/bin/pip install -r requirements-eval.txt
.venv/bin/python -m detector_eval     # about 25 s; writes results/detectors.json
```

## 6. Outcome

**XGBoost + LR wins the rubric, but its weak point is attacks it was not trained on.** One-class SVM is the best of the two models that need no labelled attacks.

| At the alert-budget threshold | One-class SVM | Isolation Forest | XGBoost + LR | Reference: feature limits |
|---|---|---|---|---|
| Precision | 0.69 | 0.65 | **0.87** | 0.69 |
| Recall | **0.84** | 0.70 | 0.80 | 0.74 |
| F1 | 0.76 | 0.67 | **0.83** | 0.72 |
| F1, 95% interval (seed 0) | 0.71-0.82 | 0.61-0.74 | 0.80-0.88 | 0.65-0.78 |
| F1 without the two known gaps | 0.79 | 0.70 | **0.88** | 0.75 |
| Run recall, attack types in validation (99 runs) | 94% | 79% | **100%** | 79% |
| Run recall, **unseen** attack types (72 runs) | **73%** | 56% | 48% | 44% |
| Normal clients falsely alerted per hour | 20.7 | 21.8 | **2.8** | 10.0 |
| **Rubric total out of 100** | **50.8** | **45.6** | **74.8** | not scored |

Figures are means over five seeds. F1 varied by 0.01 or less between seeds.

| Points | Weight | One-class SVM | Isolation Forest | XGBoost + LR |
|---|---|---|---|---|
| F1 | 20 | 12.0 | 12.0 | 16.0 |
| Precision | 10 | 4.4 | 4.0 | 8.0 |
| Recall | 10 | 8.0 | 6.0 | 8.0 |
| Unseen attack types | 15 | 9.0 | 6.0 | 5.4 |
| Normal false alerts | 15 | 5.4 | 6.0 | 15.0 |
| Held-out benign runs | 10 | 0.0 | 1.6 | 6.4 |
| Explainability | 10 | 2.0 | 6.0 | 6.0 |
| Exported size | 10 | 10.0 (20 KB) | 4.0 (2.3 MB) | 10.0 (11 KB) |

Sizes assume 4 bytes per stored number.

## 7. False positives

### All falsely flagged events

| Source | One-class SVM | Isolation Forest | XGBoost + LR |
|---|---|---|---|
| Benign anomalies | 855 | 807 | 442 |
| Normal behaviour | 649 | 702 | 43 |
| **Total** | **1,504** | **1,509** | **485** |

### Benign anomalies: runs flagged

| Scenario | One-class SVM | Isolation Forest | XGBoost + LR | Shown to XGBoost + LR in training? |
|---|---|---|---|---|
| Crawler, uptime monitor, partner polling (routine) | 0 of 6 | 0 of 6 | 0 of 6 | Yes, all models |
| `broken_client_retry` | 8 of 8 | 8 of 8 | **0 of 8** | Yes |
| `flash_sale` | 8 of 8 | 5 of 8 | **0 of 8** | Yes |
| `forgotten_password` | 8 of 8 | 7.8 of 8 | **2.8 of 8** | Yes |
| `authorised_scan` | 8 of 8 | 8 of 8 | 8 of 8 | No |
| `broken_links` | 8 of 8 | 8 of 8 | 8 of 8 | No |

**XGBoost + LR only avoids the benign anomalies it was shown.** On the two it never saw, it is as wrong as the others. For flash sales, the one-class SVM flags about 17% of the events, not the whole surge.

### Normal behaviour: clients flagged in two hours

| Kind of client | Clients | One-class SVM | Isolation Forest | XGBoost + LR |
|---|---|---|---|---|
| Shopper | 8,075 | 11.6 (0.1%) | 9.2 (0.1%) | 4.0 (0.05%) |
| Shopper with failed login | 450 | 11.4 (2.5%) | 18.6 (4.1%) | 0.6 (0.1%) |
| Shared or returning address | 287 | 15.8 (5.5%) | 13.0 (4.5%) | 1.0 (0.3%) |
| Mobile app | 1,428 | 1.2 (0.1%) | 0.8 (0.1%) | 0 |
| Customer script | 250 | 1.4 (0.6%) | 2.0 (0.8%) | 0 |

**Shared addresses and failed logins cause most false alerts** in the one-class SVM and Isolation Forest. An office puts several people's activity in one window. The features furthest from normal in those clients were mostly error counts and error ratio: harmless 404s, 500s and mistyped passwords.

## 8. Which attacks are missed

Runs detected, loud and quiet together, for scenarios where a model missed at least a quarter:

| Scenario | One-class SVM | Isolation Forest | XGBoost + LR |
|---|---|---|---|
| `stock_hoarding` (unseen) | 9 of 9 | 0 of 9 | 0 of 9 |
| `error_fuzzing` (unseen) | 9 of 9 | 9 of 9 | 2.8 of 9 |
| `serialised_object` (unseen) | 4 of 9 | 4 of 9 | 0 of 9 |
| `prompt_injection` (unseen) | 1.2 of 9 | 0 of 9 | 0 of 9 |
| `ssrf` (unseen) | 6.2 of 9 | 5 of 9 | 9 of 9 |
| `vulnerable_component_probe` (unseen) | 9 of 9 | 9 of 9 | 5.8 of 9 |
| `command_injection` (unseen) | 7 of 9 | 6 of 9 | 8.8 of 9 |
| `scraping` | 7.2 of 9 | 0 of 9 | 9 of 9 |
| `path_traversal` | 8 of 9 | 4.8 of 9 | 9 of 9 |
| `xss` | 8 of 9 | 5.6 of 9 | 9 of 9 |
| `slow_scan` (known gap) | 0.4 of 9 | 1.6 of 9 | 2.4 of 9 |
| `distributed_stuffing` (known gap) | 0 of 9 | 0 of 9 | 0 of 9 |

No model reliably finds prompt injection. It reads like ordinary text, so it needs named rules.

## 9. How far to trust this

- **The alert budgets were not met equally.** All thresholds aimed for 10 normal clients an hour. XGBoost + LR could only let through 2 or about 30 clients on half B, so it ended up stricter than allowed. *Corrected later:* the tie comes from the data. 28 normal clients have an identical window, a single request that got a 404 or 403, and this model ranks that window near the top. The other two overshot, because 10 clients is a small basis for a threshold.
- **The ranking survives a correction.** As a side check, thresholds were set on the test set itself so that the models had similar false alerts (three seeds, not part of the score):

  | False alerts per hour | One-class SVM F1 / unseen recall | Isolation Forest | XGBoost + LR |
  |---|---|---|---|
  | About 3 | 0.72 / 52% | 0.68 / 42% | 0.83 / 48% |
  | 10 | 0.76 / 64% | 0.69 / 50% | 0.84 / 49% (at 2.8, its closest) |

- **The best-F1 threshold is a poor choice for XGBoost + LR.** F1 barely changes (0.84), but false alerts rise from 2.8 to 39 normal clients an hour.
- **XGBoost + LR had an advantage a real deployment may lack:** labelled attacks from the same generator that made the test set. Expect a larger drop on real traffic than for the other two.
- **Isolation Forest is much better than in the first quick test,** because of better features, but it does not beat simple feature limits clearly: 0.67 against 0.72 F1, with overlapping intervals.
- The best Isolation Forest and SVM settings lay at the edge of the ranges tried, so wider tuning might improve them.

## 10. Recommendation

1. **Use XGBoost + LR as the main detector for the PoC**, where labelled synthetic attacks are available.
2. **Test adding the one-class SVM as a second, "unfamiliar behaviour" signal.** It found stock hoarding and error fuzzing, which XGBoost + LR missed. The combination has not been measured. Tune it on validation data only.
3. **Keep named rules for payloads and prompt injection**, as the HLD already plans.
4. **Do not use Isolation Forest alone.** The HLD currently names it as the behaviour detector.
5. **Add more benign examples to the labelled data**, especially scans and broken links, since the model learns to ignore only what it has seen.
6. **Set thresholds from more normal traffic** than one validation half.
