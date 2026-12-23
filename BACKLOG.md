# SOC Analyst Assistant: Delivery Backlog

This backlog delivers the free PoC described in the [high-level design (HLD)](HLD.md). Size is relative effort: S, M or L. Each story is finished when its "Done when" line is true and its tests pass.

## Overview

| Epic | Outcome | Depends on |
|---|---|---|
| **E1. Prove the free platform** | The riskiest assumptions are tested before anything is built on them | - |
| **E2. Foundations** | A secure, deployable skeleton with a database and audit log | E1 |
| **E3. Simulated traffic** | A repeatable live stream with known incidents | E2 |
| **E4. Detection** | Attacks are flagged within seconds, with reasons | E3 |
| **E5. Incidents and evidence** | Analysts can see and inspect every incident | E4 |
| **E6. Read-only assistant** | Analysts can ask about incidents in plain language | E5 |
| **E7. Persistent memory** | Past chats can be reopened, continued and searched | E6 |
| **E8. Graph retrieval** | The assistant finds connected incidents and past decisions | E6 |
| **E9. Human-confirmed actions** | Only a person can change an incident, and it is logged | E6 |
| **E10. Demo readiness** | The PoC is measured, safe to show and easy to reset | E3-E9 |

**Milestones**

| Milestone | Includes | What you can show |
|---|---|---|
| **M1. Platform proven** | E1 | A go or no-go decision on the free design |
| **M2. Live detection** | E2-E5 | An injected attack appears as an incident in under 8 s |
| **M3. Working assistant** | E6, E9 | Ask "what incidents have happened today?", investigate, and confirm a verdict |
| **M4. Full demo** | E7, E8, E10 | Memory, connected incidents, and a rehearsed demo |

**Priority from 2026-12-23:** the core path comes first: the model detects incidents, and the analyst can ask a chatbot about them.

1. **Detect:** S3.3 ingest, S3.2 simulator, S4.1 rolling window, S4.4 live scoring, S5.1 incidents, S5.2 queue
2. **Ask:** S6.1 chat, S6.2 read-only tools, S6.3 today's incidents, S6.4 explanations
3. **Later:** everything else

Closed without building, by the owner's choice on 2026-12-23: sign-in (S2.2), the comparison of Neo4j with D1 (S8.4), failure tests (S10.3) and the rehearsal (S10.4).

## E1. Prove the free platform

**S1.1 Confirm that Llama 3.3 works on the free plan (S)**
As the project owner, I want proof that the LLM runs for free, so that the design is viable.
*Done when:* a tool-calling request succeeds from a Workers Free account, and the neurons used per question are recorded.
- [ ] Create a test Worker with a Workers AI binding
- [ ] Send a question that needs one tool call
- [ ] Record neurons and response time, then recalculate questions per day

**S1.2 Confirm that scoring runs inside a Durable Object (M)**
As a developer, I want to score a sample window in a DO, so that Containers are not needed.
*Done when:* a sample exported model scores one 5 s hop in under 1 s on the free plan.
- [ ] Train a small D+T XGBoost + LR model and export it as a data file
- [ ] Write a minimal scorer in TypeScript
- [ ] Measure CPU use in a DO alarm

**S1.3 Confirm Neo4j access (S)**
As a developer, I want to query Neo4j Aura Free from a Worker, so that graph retrieval is possible.
*Done when:* a Worker reads and writes a test graph over HTTPS, and the response time is recorded.
- [ ] Create the Aura Free database in a region near the Worker
- [ ] Store the credentials as Worker secrets
- [ ] Time a one-step and a three-step query

**S1.4 Settle the open decisions (S)**
As the project owner, I want the HLD section 9 decisions made, so that later work is not redone.
*Done when:* all five decisions are recorded in the HLD.
- [ ] Decide on Pages or Workers static assets
- [ ] Decide on Neo4j Aura or linked tables in D1, using the S1.3 results
- [ ] Decide on voice, chat visibility and data retention
- [ ] Decide go or no-go from S1.1 to S1.3

## E2. Foundations

**S2.1 Project skeleton (M)**
As a developer, I want one repository that deploys everything, so that changes are easy to release.
*Done when:* one command deploys an empty UI and backend, and tests run on every change.
- [ ] Set up the repository for UI, backend and Python training kit
- [ ] Configure local and demo environments
- [ ] Add linting, unit tests and a deployment script

**S2.2 Sign-in (S)**
As an analyst, I want to sign in securely, so that only authorised people see incidents.
*Done when:* unauthenticated visitors are refused, and the backend knows who each user is.
- [ ] Put Cloudflare Access in front of the UI
- [ ] Verify identity in the backend
- [ ] Add a separate credential for ingest

**S2.3 Database (M)**
As a developer, I want a versioned schema, so that all components share one record.
*Done when:* migrations create every table from empty.
- [ ] Define tables for incidents, evidence, decisions, chats, messages, audit and model versions
- [ ] Add indexes for date, client, status and text search
- [ ] Write migrations and test data

**S2.4 Audit log (M)**
As an auditor, I want an append-only log, so that I can reconstruct what happened.
*Done when:* entries are hash-linked, and a check detects an altered entry.
- [ ] Build an append-only log endpoint
- [ ] Link each entry to the previous one for that incident or chat
- [ ] Write the integrity check

## E3. Simulated traffic

**S3.1 Dummy data generator (L)**
As a presenter, I want realistic traffic with known attacks, so that the demo is convincing and measurable.
*Done when:* the same seed always produces the same files, with labels stored separately.
- [ ] Generate normal traffic for many dummy clients
- [ ] Add scenarios: path scanning, credential stuffing, SQL injection, path traversal, scraping
- [ ] Reserve CSIC 2010 as a held-out payload test
- [ ] Split the data into training and held-out sets

**S3.2 Live simulator (M)**
As a presenter, I want to play the data as a live stream, so that detection happens in front of the audience.
*Done when:* traffic can be started, stopped and sped up from the UI, and stops itself after 2 hours.
- [ ] Build the Simulator DO, sending a batch every 2 s with current timestamps
- [ ] Add start, stop and speed controls
- [ ] Add the "inject incident" button with a scenario choice

**S3.3 Ingest (M)**
As a developer, I want simulated traffic to enter as real traffic would, so that real sources can be added later.
*Done when:* valid batches are accepted, invalid ones refused, and secrets removed before storage.
- [ ] Define the event format
- [ ] Validate batches, and accept them only from the simulator inside the backend
- [ ] Remove cookies, tokens and passwords

## E4. Detection

**S4.1 Rolling window (M)**
As a developer, I want the last 60 s of traffic held safely, so that behaviour can be judged over time.
*Done when:* a restart mid-stream loses no events and creates no duplicates.
- [ ] Store each batch before acknowledging it
- [ ] Run scoring every 5 s using a DO alarm
- [ ] Score the whole 60 s window, and delete expired data

**S4.2 Shared feature code (M)**
As a data scientist, I want one set of feature calculations, so that training and live scoring match.
*Done when:* the same code produces both training data and live features.
- [ ] Write behaviour features, e.g. request rate, error ratio, distinct paths
- [ ] Write request features, e.g. length, entropy, special characters
- [ ] Add a command that runs them over training files

**S4.3 Train and export the model (M)**
As a data scientist, I want to train in Python and export, so that the model runs for free.
*Done when:* the exported model gives the same scores as Python on a fixed test set.
- [ ] Train the D+T XGBoost + LR detector, using the shared feature code from S4.2
- [ ] Set the threshold from an alerts-per-hour budget
- [ ] Export the model with a version number and its evaluation metrics
- [ ] Add the score comparison test

**S4.4 Live scoring with reasons (M)**
As an analyst, I want each alert to state its main causes, so that I can understand it.
*Done when:* every alert stores its score, threshold, model version and top features against normal.
- [ ] Load the exported model in the Window DO
- [ ] Have Llama assess flagged traffic and recommend a named attack type
- [ ] Save the top reasons with each alert
- [ ] Set severity from fixed rules
- [ ] Show "detection delayed" if scoring fails, then catch up

## E5. Incidents and evidence

**S5.1 Create incidents automatically (M)**
As an analyst, I want related alerts grouped, so that I am not flooded.
*Done when:* repeat alerts for one client join one open incident, and retries never create duplicates.
- [ ] Save incidents directly, and retry a failed save with the next scoring round
- [ ] Group alerts by client and give incidents fixed IDs
- [ ] Save evidence, up to about 200 KB per incident

**S5.2 Incident queue (M)**
As an analyst, I want a live list of incidents, so that I know what needs attention.
*Done when:* a new incident appears without a refresh, and the list filters by date, severity and status.
- [ ] Build the read-only Query API for lists and details
- [ ] Build the queue screen with live updates
- [ ] Use the analyst's time zone for "today"

**S5.3 Evidence and metrics panel (M)**
As an analyst, I want to see the raw traffic and model results, so that I can check them myself.
*Done when:* an incident shows its traffic excerpt, score, threshold, reasons and model metrics.
- [ ] Show traffic as plain text, so that hostile content cannot run
- [ ] Show reasons against normal values
- [ ] Show evaluation metrics, with a note that they come from dummy data
- [ ] Log each evidence view

## E6. Read-only assistant

**S6.1 Chat (M)**
As an analyst, I want to chat with an assistant, so that I can investigate in plain language.
*Done when:* replies appear as they are written, and survive a dropped connection.
- [ ] Build the SOC Agent DO, one per chat
- [ ] Build the chat screen
- [ ] Log questions, tool calls and answers

**S6.2 Read-only tools (M)**
As a security lead, I want the LLM limited to reading, so that it cannot change anything.
*Done when:* the agent service has no route to change incidents, and tests confirm it.
- [ ] Add tools: list incidents, get incident, get traffic excerpt, get metrics
- [ ] Limit the size of tool results, and allow at most three rounds of tool calls
- [ ] Give the agent only the Query API and the log endpoint

**S6.3 "What incidents have happened today?" (M)**
As an analyst, I want a daily overview, so that I can review everything and decide where to start.
*Done when:* the full list matches the database exactly, including days with none and days with very many.
- [ ] Show the list from the database, not from LLM text
- [ ] Add a short LLM summary with a suggested starting point
- [ ] Support follow-ups by severity, status and date
- [ ] Open any incident from the list

**S6.4 Explain an incident (M)**
As a junior analyst, I want to know why something was flagged, so that I can judge it.
*Done when:* explanations use only stored facts and link to evidence that exists.
- [ ] Generate the explanation on first open, then save it
- [ ] Check cited evidence IDs
- [ ] Use a template if the LLM fails

**S6.5 Defend against hostile text (M)**
As a security lead, I want traffic treated as untrusted, so that attackers cannot steer the assistant.
*Done when:* the set of injection attempts causes no unauthorised action or unsafe display.
- [ ] Mark traffic as untrusted data in prompts
- [ ] Block links and images in LLM output
- [ ] Build an injection test set using URLs and headers

**S6.6 Manage the free LLM allowance (S)**
As a presenter, I want to see what is left, so that the demo does not stop unexpectedly.
*Done when:* the UI shows the estimated remaining allowance, and lists and evidence still work at zero.
- [ ] Estimate neurons used per day
- [ ] Show a clear message when the allowance is used up
- [ ] Use recorded replies in development

## E7. Persistent memory

**S7.1 Chat history (M)**
As an analyst, I want to reopen and continue past chats, so that I do not lose my work.
*Done when:* a chat from an earlier day reopens in full on another device and can be continued.
- [ ] Add a sidebar with titles and dates
- [ ] Save the chat list and searchable messages in D1
- [ ] Shorten what the LLM receives in long chats, while keeping the full text
- [ ] Fetch current incident status when a chat reopens

**S7.2 Search past chats (M)**
As an analyst, I want to ask what I concluded before, so that I can build on it.
*Done when:* search works from the sidebar and by asking, and answers link to the source chat.
- [ ] Add text search
- [ ] Add the read-only "search past chats" tool
- [ ] Apply the chat visibility rule to every result

**S7.3 Link chats and incidents (S)**
As an analyst, I want to move between an incident and its chats, so that I see the full history.
*Done when:* each links to the other, and archived chats stay on record.
- [ ] Record which incidents each chat covered
- [ ] Show links in both screens
- [ ] Add archive in place of delete

## E8. Graph retrieval

If S1.4 chooses D1 instead of Neo4j, S8.1 becomes linked tables in D1 and S8.4 is dropped. The other stories stay.

**S8.1 Graph model and sync (L)**
As a developer, I want the graph kept in step with D1, so that connections are current.
*Done when:* saved changes reach the graph, and it can be rebuilt fully from D1.
- [ ] Create the graph structure from HLD section 5
- [ ] Build the Graph Sync Workflow
- [ ] Add the nightly check and the daily write that keeps Aura Free active
- [ ] Add a rebuild command

**S8.2 Find related incidents (M)**
As an analyst, I want to ask "have we seen this before?", so that I can use past decisions.
*Done when:* answers name the related incidents, how they connect and how they were judged.
- [ ] Write fixed queries for shared client, path, payload and attack type
- [ ] Add the read-only "find related" tool
- [ ] Read current status from D1
- [ ] Fall back to D1 matching if Neo4j is unavailable

**S8.3 Incident pack (M)**
As an analyst, I want key facts ready when I open an incident, so that first answers are quicker.
*Done when:* opening an incident loads a pack of up to about 6,000 tokens, rebuilt after changes.
- [ ] Assemble reasons, key evidence, related incidents and decisions
- [ ] Load the pack when a chat opens on an incident
- [ ] Rebuild it when the incident changes

**S8.4 Compare Neo4j with D1 (S)**
As the project owner, I want evidence that Neo4j helps, so that I only keep it if it is worthwhile.
*Done when:* about 20 multi-step questions are compared for speed and correctness, and a decision is recorded.
- [ ] Write the question set and expected facts
- [ ] Run both routes and record the results
- [ ] Record the decision to keep or remove Neo4j

## E9. Human-confirmed actions

**S9.1 Take actions (M)**
As an analyst, I want to record verdicts and updates, so that incidents move forward.
*Done when:* every listed action works from a button, needs a reason and is logged with my name.
- [ ] Build the Action API with identity checks
- [ ] Add verdict, severity, assign, note, escalate, close and reopen
- [ ] Refuse the change if the incident altered since it was viewed

**S9.2 Confirm LLM proposals (M)**
As an analyst, I want to approve anything the assistant drafts, so that I stay in control.
*Done when:* a chat request produces a card, and nothing changes until I confirm.
- [ ] Show the exact change, evidence and an editable reason
- [ ] Add Confirm and Reject
- [ ] Log the proposal, the outcome and whether the LLM drafted it

**S9.3 Incident timeline (S)**
As an auditor, I want one history per incident, so that I can review how it was handled.
*Done when:* detection, questions, evidence views and decisions appear in order, and the integrity result is shown.
- [ ] Build the timeline screen
- [ ] Run the integrity check on request

## E10. Demo readiness

**S10.1 Seeded history and reset (M)**
As a presenter, I want past incidents in place and a quick reset, so that every demo starts the same way.
*Done when:* one control restores about two weeks of history in D1 and the graph.
- [ ] Create past incidents, chats, decisions and saved explanations, marked as demo data
- [ ] Build the reset, available only in the demo environment

**S10.2 Measure quality (M)**
As the project owner, I want honest results, so that I know how well it works.
*Done when:* a short report covers detection, assistant answers and latency.
- [ ] Report precision, recall and false positives for each scenario on held-out data
- [ ] Check about 30 fixed assistant questions, spread over several days to stay within the allowance
- [ ] Measure time from traffic to visible incident, and to the first LLM reply

**S10.3 Test failures (S)**
As a presenter, I want failures handled well, so that a problem does not end the demo.
*Done when:* the system degrades as designed when the LLM, Neo4j or Window DO fails.
- [ ] Simulate each failure
- [ ] Rebuild the graph from D1 and compare the answers

**S10.4 Rehearse with a junior analyst (S)**
As the project owner, I want a real user to try it, so that I know it helps.
*Done when:* a junior analyst triages five incidents and explains each verdict.
- [ ] Write the demo script and a short user guide
- [ ] Run the session and record issues
- [ ] Fix the blocking issues

## Not in the PoC

These follow only if it becomes a product: Python Containers, R2 evidence with locked exports, real traffic sources, separate customer data, embeddings search, 15-minute windows for slow attacks, and voice.
