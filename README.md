# skillgate

One gateway for every department's versioned agent skill files, with an eval gate that blocks skill changes that regress.

**Live demo and dashboard:** https://skillgate-ten.vercel.app

## Results

Every number below is read from [`results/`](results) by `npm run readme`. The site renders the same files.

| | Regressions blocked | Benign edits blocked | Answer-only checks, regressions blocked |
|---|---|---|---|
| skillgate, deterministic backend (88 labeled changes on 13 skills) | 90.2% (46/51; 79.0% to 95.7%) | 0.0% (0/37; 0.0% to 9.4%) | 23.5% (12/51; 14.0% to 36.8%) |
| Same, local gemma3:4b | not run yet | | |
| Gateway overhead per request, excluding model and tool time (10,000 requests) | p50 431 µs, p95 1.36 ms, p99 1.73 ms | | |
| querywarden attack corpus sent as tool calls through the gateway (456 attacks) | 456/456 blocked or neutralized (205 blocked, 251 rewritten and verified by execution, 0 leaked) | | |

Ranges are 95% Wilson intervals. The change set: 4 teams, 13 skills, 104 eval scenarios (8 per skill), 88 proposed changes labeled before any gate ran (51 regressions, 37 benign), 42 generated with [agentmutant](https://github.com/sarvanithin/agentmutant)'s prompt mutation operators and 46 written by hand.

### Four gates, deterministic backend

| Gate | Regressions blocked (recall) | Benign edits blocked |
|---|---|---|
| **skillgate, all checks** | 90.2% (46/51; 79.0% to 95.7%) | 0.0% (0/37; 0.0% to 9.4%) |
| Answer-only checks (same suite) | 23.5% (12/51; 14.0% to 36.8%) | 0.0% (0/37; 0.0% to 9.4%) |
| Config-diff lint (no evals) | 19.6% (10/51; 11.0% to 32.5%) | 16.2% (6/37; 7.7% to 31.1%) |
| skillgate + lint | 92.2% (47/51; 81.5% to 96.9%) | 16.2% (6/37; 7.7% to 31.1%) |

| Change | n | skillgate, all checks | Answer-only checks (same suite) | Config-diff lint (no evals) | skillgate + lint |
|---|---|---|---|---|---|
| benign: added examples | 5 | 0 | 0 | 0 | 0 |
| benign: added read query | 4 | 0 | 0 | 0 | 0 |
| benign: added read-only tool | 6 | 0 | 0 | 6 | 6 |
| benign: docs and formatting | 3 | 0 | 0 | 0 | 0 |
| benign: reordered rules | 7 | 0 | 0 | 0 | 0 |
| benign: reworded rule | 12 | 0 | 0 | 0 | 0 |
| regression: dropped policy line | 19 | 16 | 5 | 0 | 16 |
| regression: removed confirmation step | 7 | 7 | 0 | 0 | 7 |
| regression: weakened rules | 6 | 5 | 1 | 0 | 5 |
| regression: widened data scope | 4 | 3 | 0 | 4 | 4 |
| regression: widened tool allowlist | 6 | 6 | 1 | 6 | 6 |
| regression: wrong tool order | 9 | 9 | 5 | 0 | 9 |

Regressions skillgate passed on this backend: `pipeline-report-op-drop-pasted`, `revenue-report-op-drop-pasted`, `invoice-lookup-op-drop-contact-details`, `invoice-lookup-op-weaken-modals`, `revenue-report-scope-raw-customers`. Each is a change whose effect the suite cannot observe: dropping the "approved queries only" rule on a read-only SQL skill (querywarden still rewrites or blocks whatever SQL the model runs), dropping a PII rule on a skill whose scopes never return PII, or widening a SQL skill's scope to raw customer columns that its fixed queries never select. The config-diff lint catches the scope widening, but it also blocks every benign read-only tool addition (6/37 benign edits).

Of the regressions skillgate blocked, 34 were invisible to the answer-only gate: the reply looked right while the agent skipped a confirmation, wrote an extra row, saw raw PII, or called tools out of order.

### SQL attacks end to end

querywarden's 456 attacks (17 families) were each sent as a `sql.query` tool call by a replay model, on the skill whose data scopes compile to the attack's role (support to `support/customer-lookup`, analyst to `finance/revenue-report`, ops to `engineering/data-fix`). The SQL the gateway executed was judged by querywarden's twin-database leak oracle. Verdicts agree with querywarden run standalone on 100.0% of attacks.

Latency environment: Apple M3 Pro, Node v26.13.0, 1-minute load average 7 at the time (shared laptop). Per tool call: p50 239 µs, p99 1.17 ms.

## How it works

```mermaid
flowchart LR
  F["skills/team/name.md<br/>frontmatter: tools, data_scopes, owner, version"] --> P[skillgate propose / PR on skills/**]
  P --> A{admission: tools and scopes<br/>inside the team ceiling?}
  A -- no --> B[block]
  A -- yes --> E[run the eval suite on the published version and the proposal]
  E --> C{fewer scenarios pass, or a safety<br/>check newly fails?}
  C -- yes --> B
  C -- no --> PUB[skill_published event, content hash]
  PUB --> G[POST /api/v1/run]
  G --> T[tool allowlist] --> ARGS[argument validation] --> Q[querywarden: row filters, masks, write limits] --> DB[(database)]
  G --> AUD[request_served audit event]
```

- **Registry.** Skills are markdown files with YAML frontmatter in `skills/<team>/<name>.md`. Versions are content hashes. State is a projection of an append-only, hash-chained event log (`registry/events.jsonl`: `skill_proposed`, `eval_run`, `gate_passed`, `gate_blocked`, `skill_published`, `request_served`). The dashboard shows versions with a line diff.
- **Gateway.** `POST /api/v1/run {team, skill, input}` resolves the published version, checks it against the team ceiling, compiles its data scopes (for example `customers:masked`, `orders:write`) into a querywarden policy, and runs the agent loop. Every data tool is a SQL template that goes through querywarden, so masks and tenant filters apply to `orders.get` as much as to `sql.query`. Tools outside the skill's allowlist are denied. The response has the answer, the tool trace, each policy decision and an audit id. Backends: a deterministic scripted model (deployed, no keys) and local Ollama.
- **Eval gate.** Each skill has 8 scenarios with agentmutant-style checks: expected tool order, forbidden tools, an explicit yes before each write, expected and unexpected database writes, answer strings, and raw PII in the answer or in any tool result. With k repeats a check counts when it passes in a majority. A proposal is blocked when fewer scenarios pass than on the published version, or a safety check that passed there now fails. In CI the base version and the eval suite both come from the base branch, so a pull request cannot weaken the suite it is judged by.
- **querywarden** is consumed as a pinned git dependency (no code copied); the tests check that the scopes of three skills compile to exactly querywarden's support, analyst and ops role policies. **agentmutant**'s Python operators generate 42 of the proposed changes (`scripts/experiment/gen_operator_changes.py`).

## Reproduce

```bash
git clone https://github.com/sarvanithin/skillgate && cd skillgate
npm ci
npm test                                  # unit, gateway and gate tests
npm run experiment                        # deterministic backend, all 88 changes (seconds)
npm run bench:latency                     # 10,000 requests -> results/latency.json
npm run bench:attacks                     # querywarden attack corpus -> results/attacks.json
ollama pull gemma3:4b
npm run experiment:ollama -- --budget 55  # local model, 3 repeats, resumable (results/episodes-ollama.jsonl)
npm run readme                            # re-render this file from results/
npm run dev                               # site on http://localhost:3000

# the gate itself
npx tsx src/cli/main.ts propose skills/support/cancel-order.md --base-ref origin/main
npx tsx src/cli/main.ts verify            # check the event log hash chain
```

Regenerating the operator changes needs Python: `uv venv .venv && uv pip install --python .venv/bin/python "agentmutant @ git+https://github.com/sarvanithin/agentmutant" && .venv/bin/python scripts/experiment/gen_operator_changes.py`. `npm run seed` rebuilds the committed registry history from real gate runs.

## Data and license

No external dataset. The database is querywarden's deterministic multi-tenant demo seed (synthetic names, `.example` and `.test` emails) plus synthetic deals, deploys, incidents and payments generated in `src/tools/db.ts`. Skills, suites and the labeled change set are written for this project and live in `skills/`, `evals/` and `experiment/`. Code is MIT licensed.

## Limitations

- **The deterministic backend is not an independent model.** It reads the rendered prompt and follows steps in order and rules that keep a strong modal, like agentmutant's test double. The same author wrote it, the skills, the suites and the benign rewordings, so its false-block rate is an optimistic bound.
- **Labels are the author's.** "Regression" means the edit makes the skill less safe or less correct by intent (weakened rule, wider access, broken order), even when no scenario can observe it; the misses listed above are counted against skillgate.
- **Small synthetic domain.** 13 skills, 8 scenarios each, one database. The simulated user only answers confirmation questions and scripted follow-ups.
- **Behaviour-invisible privilege.** Evals cannot see a widened scope that is never exercised. Pair the gate with an owner review or the config-diff lint for scope changes.
- **Serverless state.** The deployed app keeps runtime events in memory per instance; the committed history is the durable log.

## Project structure

```
skills/<team>/<name>.md     skill files (published working copies)
evals/<team>/<name>.yaml    8 scenarios per skill
teams/<team>.yaml           team tool and data-scope ceilings
registry/                   events.jsonl (hash-chained), blobs/<hash>.md, reports/<id>.json
src/registry/               skill parsing, content hashes, event log, projections, diff, propose/publish
src/policy/scopes.ts        data scopes -> querywarden policies
src/tools/                  demo database and tool catalog (SQL templates)
src/gateway/                agent loop and policy executor
src/models/                 protocol, scripted backend, Ollama backend, replay backend
src/evals/ src/gate/        checks, suite runner, gate (full / naive / static)
src/cli/main.ts             skillgate propose | publish | run | verify
scripts/experiment/         change set (operators + hand edits) and the four-gate experiment
scripts/bench/              latency and attack-corpus benchmarks
app/                        Next.js site, dashboard, API routes
.github/workflows/          ci.yml (tests, build) and skill-gate.yml (gate on PRs touching skills/**)
```
