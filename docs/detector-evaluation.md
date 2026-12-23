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
