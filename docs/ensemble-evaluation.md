# Evaluating a Diversified XGBoost + LR Ensemble

This tests whether three additions improve the current XGBoost + LR detector from the [detector evaluation](detector-evaluation.md). **Sections 1 to 4 were committed before anything was run.**

## 1. What is being tested

| Part | Current detector | Addition |
|---|---|---|
| **D: diversified bases** | One XGBoost model on all rows and features | Four XGBoost models trained in parallel. Each gets a different quarter of the non-attack rows, all attack rows, and its own view of the features: volume and timing, errors and logins, payload, or everything |
| **T: two-phase interaction** | LR weighs hundreds of leaf indicators | Phase 1: each base model produces one score. Phase 2: LR combines those scores and their pairwise products into a probability |
| **W: dynamic re-weighting** | Every row counts equally | Three rounds. After each, attack categories that were found less often get more weight, in both the trees and LR. Total attack weight stays the same |

All eight on/off combinations are tested, so each part's own effect can be measured. With all three off, the detector must give exactly the current scores.

**Is it new?** The parts are known techniques: LR on boosted-tree outputs, stacking, training on feature and row subsets, and boosting-style re-weighting. The combination may be useful here, but it should not be presented as novel without a literature review.

## 2. Expectations, stated in advance

- **D** may help with unseen attack types, because no single feature group can dominate.
- **T** should improve probabilities and remove tied scores. The current detector's ties stopped it using its alert budget.
- **W** probably will not help unseen types, because it can only emphasise categories in the training data. The hardest of those is `slow_scan`, which a 60 s window cannot see properly, so it may add false alerts.

## 3. Test design

1. **Training and thresholds** use the same data as before: the training set and validation half A to fit, half B for the threshold, at 10 normal clients an hour.
2. **Fresh test data.** The original test set has been used, so results come from five new test sets with seeds 101 to 105. Three model seeds each give 15 paired results per combination.
3. **Unseen attack types, measured twice:** on the eight types missing from validation, and by leaving out groups of three validation types from training and looking for them in half B.
4. **No tuning.** Every combination uses the current settings (depth 3, 50 trees per model), four views and three rounds. This isolates the parts, but may undersell a combination that needs different settings.
5. **Equal false alerts.** Because ties affect the threshold, recall is also compared with the threshold set on each fresh test set to allow at most 10 normal clients an hour. This is a diagnostic, not a deployable threshold.

| Measure | Why |
|---|---|
| Precision, recall and F1 of malicious events | Main focus of the original rubric |
| Run recall on seen and unseen attack types, and for each category | Shows whether hard categories improve |
| False positives: normal clients an hour, and runs of each benign scenario | The cost of any gain |
| Log loss and expected calibration error per window | Tests the claim that phase 2 calibrates probabilities |
| Fitting time, exported size and the original rubric total | Cost of the extra complexity |

## 4. Decision rule

Compare with the current detector, pairing results by test set and model seed. The interval for each difference comes from resampling the five test sets.

An addition is worth adopting only if:

1. unseen run recall rises by at least 5 points, **or** F1 rises by at least 0.02; **and**
2. the 95% interval for that gain is above zero; **and**
3. F1 does not fall by more than 0.01, and normal clients alerted stay at or below 10 an hour.

If several combinations pass, choose the one with the fewest parts, unless a larger one is better by the same margins. If none passes, keep the current detector.

---

# Results, 2026-12-23

Sections 1 to 4 are unchanged since before anything was run. To repeat the results, after setting up as in the [detector evaluation](detector-evaluation.md):

```bash
.venv/bin/python -m detector_eval.ensemble_run fit          # about 1 minute, 2.2 GB of memory
.venv/bin/python -m detector_eval.ensemble_run test 101     # then 102 to 105; about 45 s and 1.1 GB each
```

## 5. Outcome

**The full proposal (D+T+W) fails the decision rule: it is worse than the current detector on F1 and on unseen attacks. The cause is re-weighting. Without it, the other two parts help.**

Means over five new test sets and three model seeds:

| Combination | Precision | Recall | F1 | Run recall, seen types | Run recall, **unseen** types | Normal clients alerted per hour | Held-out benign runs flagged | Passes the rule? |
|---|---|---|---|---|---|---|---|---|
| Current | 0.87 | 0.80 | 0.835 | 99.5% | 46% | 3.1 | 46% | - |
| D | 0.87 | 0.82 | 0.844 | 99.7% | 51% | 1.3 | 54% | Only just: +5.0 points |
| **T** | 0.86 | 0.81 | 0.836 | 99.3% | **57%** | 3.6 | 43% | **Yes** |
| W | 0.86 | 0.78 | 0.821 | 98.5% | 44% | 3.4 | 44% | No |
| **D+T** | 0.87 | 0.84 | **0.854** | 99.9% | 56% | 2.8 | 60% | **Yes** |
| D+W | 0.88 | 0.78 | 0.825 | 98.0% | 45% | 1.6 | 42% | No |
| T+W | 0.87 | 0.76 | 0.810 | 94.7% | 41% | 1.4 | 42% | No |
| **D+T+W (full proposal)** | 0.90 | 0.74 | 0.812 | 95.6% | 43% | **0.7** | **29%** | **No** |

| Change from current | F1 (95% interval) | Unseen run recall, points (95% interval) |
|---|---|---|
| D | +0.009 (0.006 to 0.013) | +5.0 (3.9 to 6.2) |
| T | 0.000 (-0.010 to 0.010) | +10.9 (8.6 to 12.6) |
| D+T | +0.019 (0.017 to 0.021) | +9.5 (7.6 to 11.3) |
| D+T+W | -0.023 (-0.028 to -0.020) | -2.8 (-4.9 to -0.6) |

**What the rule selects:** T alone. It has the fewest parts and the largest gain on unseen attacks. D+T has a higher F1 than T by 0.018, just short of the 0.02 the rule requires for a larger combination.

## 6. Effect of each part

| Part | Helped | Hurt |
|---|---|---|
| **D: diversified bases** | Fewer false alerts on normal clients (3.1 to 1.3 an hour); small gains in F1 and unseen recall | About four times larger (44 KB against 11 KB); flagged forgotten passwords more often; one model seed's crawler alerts broke the "never alert on routine traffic" goal in some test sets |
| **T: two-phase interaction** | Unseen attacks, mostly `error_fuzzing` (36% to 84% of runs) and `serialised_object` (0% to 27%) | Worse probabilities when used alone |
| **W: dynamic re-weighting** | Fewer false alerts of both kinds | Averaged over combinations: recall down 5 points, unseen run recall down 9 points |

**Why re-weighting hurt.** Total attack weight is fixed, so emphasising one category takes weight from the rest. In the full proposal, `slow_scan` ended with a weight of 3.9 and every other category with 0.5 or less. Yet `slow_scan` was found no more often (26% of runs with the current detector, 16% with the full proposal), because a 60 s window rarely holds more than one of its requests. The hard category was hard because of the window, not because of too little emphasis.

**Does phase 2 calibrate better?**

| | Current | D | T | D+T | D+T+W |
|---|---|---|---|---|---|
| Log loss (lower is better) | 0.049 | 0.049 | 0.061 | **0.039** | 0.059 |
| Calibration error | 0.0076 | 0.0077 | 0.0077 | **0.0071** | 0.0091 |

Only together with diversified bases. With a single base model, phase 2 has only one score and its square to work with.

## 7. Attack categories

Share of runs found, for categories where any combination found less than 90%:

| Category | Current | D | T | D+T | D+T+W |
|---|---|---|---|---|---|
| `error_fuzzing` (unseen) | 36% | 66% | 84% | 93% | 56% |
| `vulnerable_component_probe` (unseen) | 50% | 57% | 58% | 36% | 41% |
| `stock_hoarding` (unseen) | 0% | 0% | 0% | 30% | 0% |
| `serialised_object` (unseen) | 0% | 0% | 27% | 4% | 0% |
| `command_injection` (unseen) | 100% | 100% | 100% | 100% | 68% |
| `forced_browsing` (unseen) | 84% | 87% | 87% | 84% | 85% |
| `prompt_injection` (unseen) | 0% | 0% | 0% | 0% | 0% |
| `http_flood` | 94% | 98% | 93% | 99% | 56% |
| `slow_scan` (known gap) | 26% | 14% | 27% | 13% | 16% |
| `distributed_stuffing` (known gap) | 0% | 0% | 0% | 0% | 0% |

**Second test of unseen types.** With groups of validation attack types left out of training, runs found in half B were: current 51 of 66, D 52, T 53, D+T 57, D+T+W 50, T+W 35. This agrees in direction, but the differences between the first three are too small to mean much.

## 8. False positives

| | Current | D | T | D+T | D+T+W |
|---|---|---|---|---|---|
| Benign-anomaly events flagged per test set | 421 | 465 | 444 | 463 | 333 |
| Normal events flagged per test set | 52 | 20 | 80 | 34 | 12 |
| `authorised_scan` runs | 100% | 100% | 100% | 100% | 100% |
| `broken_links` runs | 100% | 100% | 100% | 100% | 33% |
| `forgotten_password` runs | 31% | 68% | 5% | **100%** | 9% |
| `broken_client_retry` runs | 0% | 0% | 10% | 0% | 0% |
| `flash_sale` runs | 0% | 0% | 0% | 0% | 0% |

**D+T's gains have a cost:** it flags every forgotten-password run.

## 9. Expectations against results

| Expected | Result |
|---|---|
| D may help with unseen types | Confirmed, modestly |
| T improves probabilities | Only together with D |
| T removes tied scores | **Wrong.** See below |
| W will not help unseen types, and may add false alerts | Half right: it hurt unseen types, but reduced false alerts |

**Tied scores come from the data, not the model.** In half B, 28 normal clients have an identical window: a single request that received a 404 or 403. Every combination gives them the same score, so every threshold lands just above that group. This means the equal-false-alert check planned in section 3 gave the same thresholds and added no information.

## 10. Limits

- The intervals cover new test sets and model seeds. They do not cover different training data, because all models were trained on one training set.
- The new test sets come from the same generator, so they show repeatability, not performance on real traffic.
- Settings were not tuned. A different re-weighting scheme, for example one that lets total attack weight grow or leaves out `slow_scan`, was not tested.
- Fitting took between 0.2 and 5 seconds per model. Those timings come from single runs.
- The parts are established techniques. No literature review was done to support a claim of novelty.
