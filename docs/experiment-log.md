# Experiment Log

Raw outputs are not stored in Git. Each entry says how to repeat it.

## E3. Diversified XGBoost + LR ensemble, 2026-12-23

- **Question:** do diversified bases (D), two-phase interaction (T) and dynamic re-weighting (W) improve XGBoost + LR?
- **Data:** training and validation as in E2; five new test sets, seeds 101 to 105. **Model seeds:** 0 to 2.
- **Command:** `.venv/bin/python -m detector_eval.ensemble_run fit`, then `test 101` to `test 105`
- **Settings:** depth 3, 50 trees per base, four bases, three re-weighting rounds. Not tuned.
- **Result:** F1 of 0.835 (current), 0.836 (T), 0.854 (D+T) and 0.812 (D+T+W); unseen-type run recall of 46%, 57%, 56% and 43%.
- **Failed runs:** one deadlocked, one timed out, one used up the computer's memory, and one was stopped by a memory cap. None produced results.
- **Details:** [ensemble evaluation](ensemble-evaluation.md)

## E2. Detector comparison, 2026-12-23

- **Question:** which of one-class SVM, Isolation Forest and XGBoost + LR best detects malicious events with few false alerts?
- **Data:** synthetic dataset, seed 20261223. **Seeds:** 0 to 4. A rerun gave identical results.
- **Command:** `.venv/bin/python -m detector_eval`
- **Chosen settings:** SVM `nu=0.001, gamma=0.1`; Isolation Forest `max_samples=2048, max_features=1.0`; XGBoost + LR `depth=3, trees=50`.
- **Result:** F1 of 0.76, 0.67 and 0.83; unseen-type run recall of 73%, 56% and 48%.
- **Test set use:** scored once under the rubric, then used for a side check at equal false-alert rates. Treat it as seen from now on: tune on validation only.
- **Details:** [detector evaluation](detector-evaluation.md)

## E1. Can the dataset's attacks be detected? 2026-12-23

- **Question:** are the synthetic attacks neither trivial nor impossible to find?
- **Result:** simple limits found all loud and most quiet behaviour attacks; a basic Isolation Forest found only two types.
- **Repeatable?** No. It used throwaway scripts that were not kept. E2 replaces it.
- **Details:** section 5 of the [dataset specification](dataset-spec.md)
