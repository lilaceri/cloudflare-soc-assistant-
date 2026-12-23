# Decision Log

| Date | Decision | Status | Reason |
|---|---|---|---|
| 2026-12-23 | Commit the scoring rubric before running any detector | Accepted | Stops the scoring being fitted to the results |
| 2026-12-23 | Leave country, network, `referer`, session ID, script user agents and static files out of the features | Accepted | They are artificial in this dataset |
| 2026-12-23 | Reserve CSIC 2010 for one final test of the request detector | Accepted | It holds attacks this project did not write |
| 2026-12-23 | Use XGBoost + LR as the main detector, in place of the Isolation Forest in the HLD | Superseded by the D+T decision below | Best F1 and fewest false alerts, but weak on unseen attack types. See the [evaluation](detector-evaluation.md) |
| 2026-12-23 | Use the diversified, two-phase XGBoost + LR model (D+T) as the detector, without re-weighting | Accepted by the owner | Highest F1 (0.854) and 56% run recall on unseen attack types. The rule set in advance selected T alone by a narrow margin; the owner chose D+T. Known cost: it flags every forgotten-password run. See the [ensemble evaluation](ensemble-evaluation.md) |
| 2026-12-23 | Run TypeScript directly with Node's type stripping, called from Python | Accepted | One copy of the feature code, with no build step or npm packages |
| 2026-12-23 | Keep the exported model out of Git | Accepted | Project rule: no weights in Git. One command rebuilds it, and its version includes a hash of its numbers |
| 2026-12-23 | Round the alert threshold up slightly | Accepted | 28 normal validation clients tie exactly at the budget limit, so a tiny rounding difference could make them all alert |
| 2026-12-23 | Host the UI on Cloudflare Pages, with a separate backend Worker | Accepted by the owner | The owner's choice. Cloudflare recommends Workers static assets for new projects |
| 2026-12-23 | Text chat only, without voice | Accepted by the owner | Voice adds latency and cost without helping evidence review |
| 2026-12-23 | Show each chat only to its owner, including chats linked to an incident | Accepted by the owner | The owner's choice, in place of the proposal to share incident chats with the team |
| 2026-12-23 | Keep raw traffic for 7 days and everything else for 6 months | Accepted by the owner | The owner's choice, in place of the proposed 1 year for chats, evidence and audit |
| 2026-12-23 | Keep the incident graph in Neo4j Aura, not in D1 tables | Accepted by the owner | It suits questions that follow many connections. S8.4 checks whether it is worth keeping |
| 2026-12-23 | Go ahead on free plans | Accepted by the owner | Llama 3.3, scoring in a DO and Neo4j access all passed (S1.1 to S1.3) |
| 2026-12-23 | Write the chat page in plain HTML, CSS and JavaScript like Cloudflare's `llm-chat-app-template`, and the other screens in React | Accepted by the owner | The owner's choice |
| 2026-12-23 | Link the Pages UI to the backend Worker with a service binding | Accepted by the owner | The Worker then needs no public address |
| 2026-12-23 | Run tests in GitHub Actions and deploy by hand | Accepted by the owner | No Cloudflare token needs to be stored on GitHub |
| 2026-12-23 | Lint and format TypeScript with Biome | Accepted by the owner | One package with little setup |
| 2026-12-23 | Sign in through Cloudflare Access with a Cloudflare or GitHub account, for 24 hours at a time | Postponed by the decision below | People are recognised by email address, so the backend treats both the same |
| 2026-12-23 | Postpone sign-in, and treat every visitor as one shared analyst | Accepted by the owner | Strong authentication is not a priority for the PoC. Known risk: anyone with the demo address can change its made-up data and use up the daily LLM allowance |
| 2026-12-23 | Incident statuses are new, in progress, escalated and closed; verdicts are true positive, false positive, benign and inconclusive; severities are low, medium, high and critical | Accepted by the owner | Assigning or reopening an incident moves it to in progress |
| 2026-12-23 | Build the core path first: the model detects incidents, then the analyst asks a chatbot about them | Accepted by the owner | Shows the main idea soonest. The order is in the [backlog](../BACKLOG.md) |
| 2026-12-23 | Pass simulated traffic straight to the rolling window, and add the Ingest Worker, its token and the Incident Workflow later | Accepted by the owner | The simplest path to a working demo |
| 2026-12-23 | Name attacks in four broad groups by fixed rules, and let Llama suggest a specific type | Accepted by the owner | The model says how suspicious traffic is, not what it is. The suggestion is shown as such and never affects severity |
| 2026-12-23 | Severity starts at high for suspicious input, medium for login abuse and high volume, and low for scanning or errors. A score of 12 or more raises it one level. It can rise until a person changes the incident | Accepted by the owner | Fixed, explainable rules, chosen from validation results |
| 2026-12-23 | Show the live incident list beside the chat on one page | Accepted by the owner | The two halves of the core demo together |
| 2026-12-23 | Keep the assistant inside the backend Worker, and give it a view of the database that only accepts single `SELECT` statements | Accepted | Follows the owner's choice of the simple path. The HLD's separate Query API can come later without changing the tools |
| 2026-12-23 | Log questions, tool calls and answers in each chat's own Durable Object | Accepted | The HLD keeps each chat there in full. The hash-linked audit log (S2.4) comes later, as the owner ordered |
| 2026-12-23 | Test the plain JavaScript chat panel with `happy-dom` | Accepted | It needs a page to run in. The package is a 20 MB development dependency and is not shipped |
| 2026-12-23 | Clear an incident's explanation when new alerts raise its score, and never save the template | Accepted | The saved text then always matches the stored reasons, and a short LLM failure does not stick |
| 2026-12-23 | Have Llama assess flagged traffic and recommend a named attack type, in place of named rules | Accepted by the owner | Known gap: prompt injection is not flagged by the model, so Llama never sees it |
| 2026-12-23 | Drop per-client summaries and score the whole 60 s window | Accepted by the owner | The live detector already works this way, at 5 to 8 ms of CPU a round |
| 2026-12-23 | Keep the demo public with no sign-in, so that anyone who finds the repository can play the analyst | Accepted by the owner | Known cost: visitors share one stream and one free daily LLM allowance, and any of them can use it up |
| 2026-12-23 | Pass traffic from the simulator to the window inside the backend, with no ingest token | Accepted by the owner | No outside source can send traffic, so there is nothing to authenticate |
| 2026-12-23 | Save incidents directly, without a Cloudflare Workflow | Accepted by the owner | Incidents already appear in seconds, and a failed save is retried with the next round |
| 2026-12-23 | Let every visitor see and continue every chat; only the browser that started a chat may archive it. Replaces owner-only chats | Accepted by the owner | The demo has no sign-in. The page must say that chats are public |
| 2026-12-23 | Name each visitor automatically, such as "Analyst 4F2A", from a random ID kept in their browser | Accepted by the owner | No personal details are stored. Names are not proof of identity |
| 2026-12-23 | Build the audit log inside the backend | Accepted by the owner | An internal function that only adds entries, with no address for visitors |
| 2026-12-23 | In an incident's timeline, show visitors only their own questions | Accepted by the owner | The owner's choice |
| 2026-12-23 | Only the owner can reset the demo, with a secret password | Accepted by the owner | Visitors cannot wipe each other's work |
| 2026-12-23 | Run the 30 quality questions in one go | Accepted by the owner | Leaves about 7,000 neurons for visitors that day |
| 2026-12-23 | Closing an incident needs a verdict | Accepted by the owner | Every closed incident then says how it was judged |
| 2026-12-23 | An incident can only be assigned to yourself | Accepted by the owner | There are no user accounts |
| 2026-12-23 | Any action on a new incident moves it to in progress | Accepted by the owner | It shows that someone is working on it, and automatic severity changes stop |
| 2026-12-23 | The reset deletes everything, including visitors' chats and the audit log | Accepted by the owner | Every demo starts the same way |
| 2026-12-23 | A closed incident can only be reopened or given a note, and keeps its verdict when reopened | Accepted | Prevents changes to finished work by accident |
| 2026-12-23 | After a proposal, end the answer with a fixed text instead of asking the LLM for one | Accepted | Llama sometimes claimed or rambled, and it saves about half the neurons |
| 2026-12-23 | Keep Neo4j, with its login stored only in the live backend | Accepted by the owner | The graph can therefore only be tried on the live demo; tests use a stand-in |
| 2026-12-23 | Rank related incidents by how rare the thing they share is | Accepted | Sharing one payload says more than sharing the home page |
| 2026-12-23 | Prepare only the related incidents in advance, and read the rest of the pack fresh from D1 | Accepted | The graph is the slow part. Statuses stay current without rebuilding |
| 2026-12-23 | Delete the second Worker, `cloudflare-soc-assistant`, that Cloudflare built from GitHub after every push | Accepted by the owner | It took over the graph sync Workflow. Deploy only with `npm run deploy` |
| 2026-12-23 | Build the example history from recorded traffic and the real detector, and name its analysts "Example analyst 1" to 3 | Accepted | Scores and evidence are real, and visitors can see that the decisions are examples |
| 2026-12-23 | Commit the texts that Llama wrote for the example history | Accepted | A reset then uses none of the daily allowance |
| 2026-12-23 | Show Llama the user agents of an incident, and tell it that they are easy to forge | Accepted | One attack hides in the user agent. Without the warning, Llama called a scan harmless because it claimed to be authorised |
