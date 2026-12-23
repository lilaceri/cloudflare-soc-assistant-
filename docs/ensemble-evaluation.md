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
