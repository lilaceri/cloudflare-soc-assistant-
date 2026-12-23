# Decision Log

| Date | Decision | Status | Reason |
|---|---|---|---|
| 2026-12-23 | Commit the scoring rubric before running any detector | Accepted | Stops the scoring being fitted to the results |
| 2026-12-23 | Leave country, network, `referer`, session ID, script user agents and static files out of the features | Accepted | They are artificial in this dataset |
| 2026-12-23 | Reserve CSIC 2010 for one final test of the request detector | Accepted | It holds attacks this project did not write |
| 2026-12-23 | Use XGBoost + LR as the main detector, in place of the Isolation Forest in the HLD | **Proposed, needs the owner's decision** | Best F1 and fewest false alerts, but weak on unseen attack types. See the [evaluation](detector-evaluation.md) |
| 2026-12-23 | Whether to change XGBoost + LR after the [ensemble evaluation](ensemble-evaluation.md) | **Open, for the owner** | By the rule set in advance, the full proposal fails, and two-phase interaction alone passes with the fewest parts |
