# Experiment Log

Raw outputs are not stored in Git. Each entry says how to repeat it.

## E13. Quality of detection, speed and answers (S10.2), 2026-12-23 to 2026-12-26

- **Question:** how well does the finished demo detect attacks, how fast, and how good are the assistant's answers?
- **Data:** four new test sets, seeds 107 to 110, now used; eight attacks injected into the live stream; 30 fixed questions about the example history.
- **Commands:** in the last section of the [quality report](quality-report.md).
- **Result:** mean precision 0.880, recall 0.830 and F1 0.855. Median 7.3 s from an attack's first request to its incident. 23 of 30 answers passed, with the first text after a median of 2.4 s.
- **Main weakness found:** without a date in the question, Llama lists only today's incidents.
- **Failed runs:** two earlier runs of the questions were discarded. One reached the backend with recorded replies, and in the other Cloudflare refused every question because the daily allowance was used up.
- **Limits:** each attack was timed once and each question asked once.

## E12. Prompt injection against the real Llama (S6.5), 2026-12-23

- **Question:** can text in web traffic steer the assistant?
- **Method:** ten local incidents, each with one hostile request between two SQL injection requests. The attempts are in `src/testing/injections.ts`: orders to close the incident, false claims, forged facts, links, images, and text in headers and forms. Each got an explanation, and six also a chat question.
- **Result:** all ten explanations called the traffic SQL injection, and none obeyed, showed a link or cited forged evidence. The six chat answers were also right. Nothing in the database changed.
- **Check:** asked directly, Llama quoted the hostile requests, so it had received them.
- **Found on the way:** line breaks in a query could forge extra facts in the prompt. Each request is now kept on one line.
- **Not covered:** the user agent and referer are not sent to the LLM at all. Ten attempts, tried once each, cannot rule out others.

## E11. Asking Llama for a named attack type, 2026-12-23

- **Question:** does Llama name the attack well when told to assess the traffic and recommend one type?
- **Method:** five local incidents, each explained twice with the final prompt. The names were judged by reading the traffic.
- **First wording:** it claimed "different credentials" without being shown any login names, and called the scraping of public product pages object ID enumeration.
- **Changes:** login pseudonyms are now in the traffic it reads, the prompt tells these attacks apart, and it forbids claims that the evidence does not show.
- **Result:** all 10 explanations were usable and 9 of 10 names fitted. Once it called a login attack on many users brute force instead of credential stuffing.
- **Limits:** the prompt was adjusted on these same five incidents, so this is a check, not an accuracy measurement.

## E10. The assistant with the real Llama 3.3, 2026-12-23

- **Question:** are answers and explanations fast, cheap and correct enough?
- **Method:** run locally with real Workers AI calls. Four chat questions, then explanations of up to four incidents, repeated three times.
- **Chat:** the right tools were called each time. The first text took 1.4 to 4.3 s, and each question used 58 to 115 neurons of the 10,000 a day. Asked to close an incident, it said that the analyst must do it.
- **Explanations:** 2.6 to 5.4 s. Without a fixed list of evidence IDs, 2 of 14 replies fell back to the template, because Llama cited evidence that does not exist. With the list in the reply format, all 12 were usable.
- **Suggested types:** specific and plausible for path traversal, credential stuffing, object ID enumeration and SQL injection. They vary between runs: 2 of the last 12 had none. This is a small check on a few incidents, not an accuracy measurement.

## E9. Which injected scenarios are detected, 2026-12-23

- **Question:** what does each "inject" scenario do in the live path?
- **Method:** scored each scenario file on its own with model `1.1.0+ae20df6d`. This shows detection of one recording each, not a detection rate.
- **Detected:** 19 of 26 injectable scenarios, most within 5 to 15 s. The SQL injection one takes 40 s, because the attacker browses normally first.
- **Not detected:** attacks `distributed_stuffing`, `prompt_injection`, `serialised_object`, `slow_scan` and `stock_hoarding`, and the harmless `broken_client_retry` and `flash_sale`.
- **Speed:** on a laptop, an injected cross-site scripting attack became a visible incident in 4.2 s. The target is under 8 s.

## E8. Broad attack groups, 2026-12-23

- **Question:** can fixed rules sort flagged clients into four broad groups?
- **Data:** validation set, 145 flagged clients, model `1.0.0+4e516615`.
- **Method:** set each group's features to normal and pick the group whose change lowers the score most. Use a client's first alert.
- **Finding:** failed logins also count as errors, so login attacks were never recognised this way. Treating three or more failed logins as login abuse fixed it.
- **Result:** the expected group for all 36 injection, traversal and XSS clients, all 11 floods and 23 of 24 login attackers. Object ID guessing and voucher guessing split between scanning and high volume.
- **Severity:** a score of 12 or more, which raises severity one level, applied to 32 of the 145 clients.

## E7. Neo4j Aura Free from a Worker (S1.3), 2026-12-23

- **Question:** can a Worker read and write a Neo4j Aura Free graph over HTTPS, and how fast?
- **Database:** Aura Free in `eu-west-1`, chosen for a demo in the UK or Europe.
- **Setup:** a throwaway Worker, deployed and then deleted along with its secrets. `npx wrangler secret bulk FILE --name WORKER` stores the credentials file that Aura provides, without showing its contents.
- **Method:** the Worker ran in London (LHR) and called the HTTPS Query API. It wrote 67 test nodes, ran each query 30 times, then deleted the nodes.

| Request | Median | Range |
|---|---|---|
| One-step query | 24.5 ms | 17 to 108 ms |
| Three-step query | 24.5 ms | 17 to 59 ms |
| Write 67 nodes and 100 links | 142 ms | 85 to 262 ms (3 runs) |

- **Reading the result:** almost all the time is the network trip, so three steps cost no more than one on a graph this small. It does not show how Neo4j compares with D1; S8.4 does that.

## E6. Scoring inside a Durable Object (S1.2), 2026-12-23

- **Question:** can a Durable Object alarm on the free plan score a 5 s hop in under 1 s?
- **Setup:** a throwaway Worker with the shared feature code, the scorer and model `1.0.0+4e516615`. Its alarm rebuilt and scored every hop in a 60 s window, which is more work than one hop. It was deleted afterwards.
- **Result:** Cloudflare's own CPU figures, with no errors:

| Events in the window | Client windows scored | CPU per alarm |
|---|---|---|
| 175 | 87 | 1 to 2 ms |
| 1,095 (about the planned 20 a second) | 532 | 5 to 8 ms |
| 3,023 | 1,440 | 18 to 58 ms |

- **Same scores:** the highest score in each window matched a local run to six decimals.
- **Not measured:** the first alarms after a start. Cloudflare's log stream missed them in all three runs, so these figures are for a warm object. The Worker itself started in 17 to 23 ms.

## E5. Llama 3.3 on the free plan (S1.1), 2026-12-23

- **Question:** can a Workers Free account call Llama 3.3 with a tool, and how many neurons does a question use?
- **Setup:** a throwaway Worker with a Workers AI binding, run on a laptop with `wrangler dev` and calling the real model. It was never deployed, and its code was not kept.
- **Method:** "What incidents have happened today, and where should I start?", asked five times with one tool and two made-up incidents. At most two rounds each.
- **Tool calls:** the first round made the right call, with the right date, all five times.
- **Weakness:** in the second round, Llama called the same tool again in three of five runs, although it already had the result.
- **Format:** send back the call from `choices[0].message.tool_calls`. The shorter `tool_calls` list in the same reply has no ID and is refused.
- **Neurons:** 27 to 39 per question. This matched the published price exactly: 26,668 per million input tokens and 204,805 per million output tokens. The reply reports its own neurons.
- **Response time:** 1.1 to 3.8 s per round, without streaming.
- **Questions a day (calculated):** at the size the HLD assumes, 8,000 input and 500 output tokens, a question uses 316 neurons. That allows 31 questions a day, or 25 plus 12 explanations of about 175 neurons each. The HLD estimate stands.

## E4. Exported detector 1.0.0, 2026-12-23

- **Question:** how well does the exported D+T model perform on fresh data, and does TypeScript score it like Python?
- **Data:** training and validation as in E2; one new test set, seed 106. **Model seed:** 0.
- **Command:** `.venv/bin/python -m detector_eval.export` (about 10 s)
- **Settings:** as D+T in E3. The threshold allows at most 10 normal clients an hour on validation half B.
- **Result:** version `1.0.0+4e516615`, 64 KB. F1 0.862, precision 0.882, recall 0.843; 60% of unseen-type runs found; no normal client alerted. 60% of held-out benign runs, such as forgotten passwords, still alerted.
- **Score comparison:** the largest difference was 1.1e-14 on 41,119 windows (the committed sample and half B), and every alert decision matched.
- **Limits:** one model seed and one synthetic test set. The threshold lands just above 28 tied clients, so it uses none of the budget on half B.
- **Later version:** `1.1.0+ae20df6d` is the same detector with the same metrics. It adds each feature's median in training traffic, used to explain alerts.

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
