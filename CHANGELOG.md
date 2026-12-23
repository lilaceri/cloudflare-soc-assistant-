# Changelog

## 2026-12-23

- Chose the diversified, two-phase XGBoost + LR model as the detector and updated the HLD.
- Added an evaluation of three additions to XGBoost + LR: diversified bases, two-phase interaction and dynamic re-weighting ([results](docs/ensemble-evaluation.md)).
- Reduced the memory the detector comparisons need, by not keeping raw events. Results are unchanged.
- Corrected the explanation of tied scores in the detector evaluation.
- Added `detector_eval`, a tested comparison of one-class SVM, Isolation Forest and XGBoost + LR.
- Added the [evaluation rubric and results](docs/detector-evaluation.md), and the decision and experiment logs.
- Reserved CSIC 2010 as a held-out payload test (`data/prepare_csic.py`).
- Added the full synthetic dataset generator and its checker.
- Added the dataset specification and sample.
- Added the high-level design and delivery backlog.
