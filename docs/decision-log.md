# Decision Log

| Date | Decision | Status | Reason |
|---|---|---|---|
| 2026-12-23 | Commit the scoring rubric before running any detector | Accepted | Stops the scoring being fitted to the results |
| 2026-12-23 | Leave country, network, `referer`, session ID, script user agents and static files out of the features | Accepted | They are artificial in this dataset |
| 2026-12-23 | Reserve CSIC 2010 for one final test of the request detector | Accepted | It holds attacks this project did not write |
| 2026-12-23 | Use XGBoost + LR as the main detector, in place of the Isolation Forest in the HLD | Superseded by the D+T decision below | Best F1 and fewest false alerts, but weak on unseen attack types. See the [evaluation](detector-evaluation.md) |
| 2026-12-23 | Use the diversified, two-phase XGBoost + LR model (D+T) as the detector, without re-weighting | Accepted by the owner | Highest F1 (0.854) and 56% run recall on unseen attack types. The rule set in advance selected T alone by a narrow margin; the owner chose D+T. Known cost: it flags every forgotten-password run. See the [ensemble evaluation](ensemble-evaluation.md) |
