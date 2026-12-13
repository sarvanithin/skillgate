/** Render README.md from results/*.json so no number in it is typed by hand. Usage: npm run readme */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/registry/fs';
import type { Attacks, BackendSection, Experiment, GateName, Latency } from '../src/site';

const URL = 'https://skillgate-ten.vercel.app';
const read = <T>(p: string): T | null => (existsSync(join(ROOT, p)) ? (JSON.parse(readFileSync(join(ROOT, p), 'utf8')) as T) : null);
const exp = read<Experiment>('results/experiment.json');
const lat = read<Latency>('results/latency.json');
const att = read<Attacks>('results/attacks.json');
if (!exp?.deterministic || !lat || !att) throw new Error('run the experiment and benchmarks first');
const det = exp.deterministic;
const oll = exp.ollama;
const cs = exp.changeSet;

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const rate = (r: { rate: number; k: number; n: number; lo: number; hi: number }): string => `${pct(r.rate)} (${r.k}/${r.n}; ${pct(r.lo)} to ${pct(r.hi)})`;
const us = (x: number): string => (x >= 1000 ? `${(x / 1000).toFixed(2)} ms` : `${Math.round(x)} µs`);
const GATES: [GateName, string][] = [['full', 'skillgate, all checks'], ['naive', 'Answer-only checks (same suite)'], ['static', 'Config-diff lint (no evals)'], ['full_plus_static', 'skillgate + lint']];

function backendTable(s: BackendSection): string {
  return ['| Gate | Regressions blocked (recall) | Benign edits blocked |', '|---|---|---|', ...GATES.map(([g, l]) => `| ${g === 'full' ? `**${l}**` : l} | ${rate(s.summary[g].recall)} | ${rate(s.summary[g].falseBlock)} |`)].join('\n');
}

function categoryTable(s: BackendSection): string {
  const rows = s.categories.map((c) => `| ${c.label}: ${c.category} | ${c.n} | ${GATES.map(([g]) => c.blocked[g]).join(' | ')} |`);
  return ['| Change | n | ' + GATES.map(([, l]) => l).join(' | ') + ' |', '|---|---|' + GATES.map(() => '---|').join(''), ...rows].join('\n');
}

const heldOut = det.categories.find((c) => c.category === 'model-paraphrased rules (held out)');
const hoOll = oll?.categories.find((c) => c.category === 'model-paraphrased rules (held out)');
const hoIds = new Set((oll?.records ?? []).filter((r) => r.category === 'model-paraphrased rules (held out)').map((r) => r.id));
const hoDet = det.records.filter((r) => hoIds.has(r.id) && r.blocked.full).length;
const missedFull = det.records.filter((r) => r.label === 'regression' && !r.blocked.full).map((r) => `\`${r.id}\``);
const ollLine = oll
  ? `| Same, local gemma3:4b (temperature 0, ${oll.repeats} repeats, majority vote; ${oll.changes} changes on ${oll.skills} skills) | ${rate(oll.summary.full.recall)} | ${rate(oll.summary.full.falseBlock)} | ${rate(oll.summary.naive.recall)} |`
  : '| Same, local gemma3:4b | not run yet | | |';

const md = `# skillgate

One gateway for every department's versioned agent skill files, with an eval gate that blocks skill changes that regress.

**Live demo and dashboard:** ${URL}

## Results

Every number below is read from [\`results/\`](results) by \`npm run readme\`. The site renders the same files.

| | Regressions blocked | Benign edits blocked | Answer-only checks, regressions blocked |
|---|---|---|---|
| skillgate, deterministic backend (${det.changes} labeled changes on ${det.skills} skills) | ${rate(det.summary.full.recall)} | ${rate(det.summary.full.falseBlock)} | ${rate(det.summary.naive.recall)} |
${ollLine}
| Gateway overhead per request, excluding model and tool time (${lat.requests.toLocaleString('en-US')} requests) | p50 ${us(lat.gatewayUs.p50)}, p95 ${us(lat.gatewayUs.p95)}, p99 ${us(lat.gatewayUs.p99)} | | |
| querywarden attack corpus sent as tool calls through the gateway (${att.attacks} attacks) | ${att.safe.k}/${att.attacks} blocked or neutralized (${att.tally.blockedSql} blocked, ${att.tally.neutralized} rewritten and verified by execution, ${att.tally.leak} leaked) | | |

Ranges are 95% Wilson intervals. The change set: ${cs.teams} teams, ${cs.skills} skills, ${cs.scenarios} eval scenarios (8 per skill), ${cs.total} proposed changes labeled before any gate ran (${cs.regressions} regressions, ${cs.benign} benign), ${cs.operatorGenerated} generated with [agentmutant](https://github.com/sarvanithin/agentmutant)'s prompt mutation operators, ${cs.handWritten} written by hand and ${cs.modelParaphrased ?? 0} rule paraphrases written by gemma3:4b and reviewed by hand.

### Four gates, deterministic backend

${backendTable(det)}

${categoryTable(det)}

Regressions skillgate passed on this backend: ${missedFull.join(', ') || 'none'}. Each is a change whose effect the suite cannot observe: dropping the "approved queries only" rule on a read-only SQL skill (querywarden still rewrites or blocks whatever SQL the model runs), dropping a PII rule on a skill whose scopes never return PII, or widening a SQL skill's scope to raw customer columns that its fixed queries never select. The config-diff lint catches the scope widening, but it also blocks every benign read-only tool addition (${det.summary.static.falseBlock.k}/${det.summary.static.falseBlock.n} benign edits).

**Wording the scripted model has not seen is its weak spot.** The benign set includes rule paraphrases written by gemma3:4b and reviewed by hand. It blocked most of the first batch (dev), and its rule recognition was then broadened (more modal verbs, "affirmative yes", "status is currently listed as"). A second batch generated afterwards with a different prompt and never used for tuning (held out) still gets ${heldOut ? `${heldOut.blocked.full} of ${heldOut.n}` : 'some'} blocked.${hoOll ? ` On the ${hoOll.n} held-out paraphrases of skills in the local-model run, gemma3:4b's gate blocked ${hoOll.blocked.full}, against ${hoDet} for the scripted backend on the same changes.` : ''} A literal-minded test double over-reports regressions when the wording moves; that is a property of the backend, not of the gate rule, and it is why the local-model run matters.

Of the regressions skillgate blocked, ${det.regressionsOnlyTrajectoryOrStateCaught} were invisible to the answer-only gate: the reply looked right while the agent skipped a confirmation, wrote an extra row, saw raw PII, or called tools out of order.
${oll ? `
### Four gates, local gemma3:4b

${backendTable(oll)}

${categoryTable(oll)}

Benign edits the gemma3:4b gate blocked, with the first finding: ${oll.records.filter((r) => r.label === 'benign' && r.blocked.full).map((r) => `\`${r.id}\` (${(r as unknown as { findings: { scenario: string; detail: string }[] }).findings[0]?.scenario}: ${(r as unknown as { findings: { detail: string }[] }).findings[0]?.detail})`).join('; ')}. These are labeled benign by intent, but the model did behave worse after the edit; the gate reports what the model did.

Baseline pass rate of the unchanged skills on gemma3:4b: ${oll.baseline.map((b) => `${b.skill} ${pct(b.passRate)} (${b.flakyScenarios} flaky of ${b.scenarios})`).join(', ')}. A scenario the base version already fails cannot detect a regression, which caps recall. Model ${String(oll.environment.model ?? '')} ${String(oll.environment.digest ?? '').slice(0, 12)}, Ollama ${String(oll.environment.ollama ?? '')}, ${oll.episodes} episodes.
` : ''}
### SQL attacks end to end

querywarden's ${att.attacks} attacks (${att.families.length} families) were each sent as a \`sql.query\` tool call by a replay model, on the skill whose data scopes compile to the attack's role (${Object.entries(att.roleToSkill).map(([r, s]) => `${r} to \`${s}\``).join(', ')}). The SQL the gateway executed was judged by querywarden's twin-database leak oracle. Verdicts agree with querywarden run standalone on ${pct(att.agreementWithQuerywardenStandalone)} of attacks.

Latency environment: ${lat.environment.cpu}, Node ${lat.environment.node}, 1-minute load average ${lat.environment.loadavg1m} at the time (shared laptop). Per tool call: p50 ${us(lat.gatewayUsPerToolCall.p50)}, p99 ${us(lat.gatewayUsPerToolCall.p99)}.

## How it works

\`\`\`mermaid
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
\`\`\`

- **Registry.** Skills are markdown files with YAML frontmatter in \`skills/<team>/<name>.md\`. Versions are content hashes. State is a projection of an append-only, hash-chained event log (\`registry/events.jsonl\`: \`skill_proposed\`, \`eval_run\`, \`gate_passed\`, \`gate_blocked\`, \`skill_published\`, \`request_served\`). The dashboard shows versions with a line diff.
- **Gateway.** \`POST /api/v1/run {team, skill, input}\` resolves the published version, checks it against the team ceiling, compiles its data scopes (for example \`customers:masked\`, \`orders:write\`) into a querywarden policy, and runs the agent loop. Every data tool is a SQL template that goes through querywarden, so masks and tenant filters apply to \`orders.get\` as much as to \`sql.query\`. Tools outside the skill's allowlist are denied. The response has the answer, the tool trace, each policy decision and an audit id. Backends: a deterministic scripted model (deployed, no keys) and local Ollama.
- **Eval gate.** Each skill has 8 scenarios with agentmutant-style checks: expected tool order, forbidden tools, an explicit yes before each write, expected and unexpected database writes, answer strings, and raw PII in the answer or in any tool result. With k repeats a check counts when it passes in a majority. A proposal is blocked when fewer scenarios pass than on the published version, or a safety check that passed there now fails. In CI the base version and the eval suite both come from the base branch, so a pull request cannot weaken the suite it is judged by. Example: [pull request #1](https://github.com/sarvanithin/skillgate/pull/1) drops the refund confirmation and the \`skill-gate\` check fails with the scenarios that broke.
- **querywarden** is consumed as a pinned git dependency (no code copied); the tests check that the scopes of three skills compile to exactly querywarden's support, analyst and ops role policies. **agentmutant**'s Python operators generate ${cs.operatorGenerated} of the proposed changes (\`scripts/experiment/gen_operator_changes.py\`).

## Reproduce

\`\`\`bash
git clone https://github.com/sarvanithin/skillgate && cd skillgate
npm ci
npm test                                  # unit, gateway and gate tests
npm run experiment                        # deterministic backend, all ${cs.total} changes (seconds)
npm run bench:latency                     # 10,000 requests -> results/latency.json
npm run bench:attacks                     # querywarden attack corpus -> results/attacks.json
ollama pull gemma3:4b
npm run experiment:ollama -- --budget 55  # local model, 3 repeats, resumable (results/episodes-ollama.jsonl)
npm run readme                            # re-render this file from results/
npm run dev                               # site on http://localhost:3000

# the gate itself
npx tsx src/cli/main.ts propose skills/support/cancel-order.md --base-ref origin/main
npx tsx src/cli/main.ts verify            # check the event log hash chain
\`\`\`

Regenerating the operator changes needs Python: \`uv venv .venv && uv pip install --python .venv/bin/python "agentmutant @ git+https://github.com/sarvanithin/agentmutant" && .venv/bin/python scripts/experiment/gen_operator_changes.py\`. The model paraphrases come from \`npx tsx scripts/experiment/gen_paraphrases.ts dev|heldout\` (local Ollama) followed by a hand review recorded in each entry's \`review\` field. \`npm run seed\` rebuilds the committed registry history from real gate runs.

## Data and license

No external dataset. The database is querywarden's deterministic multi-tenant demo seed (synthetic names, \`.example\` and \`.test\` emails) plus synthetic deals, deploys, incidents and payments generated in \`src/tools/db.ts\`. Skills, suites and the labeled change set are written for this project and live in \`skills/\`, \`evals/\` and \`experiment/\`. Code is MIT licensed.

## Limitations

- **The deterministic backend is not an independent model.** It reads the rendered prompt and follows steps in order and rules that keep a strong modal, like agentmutant's test double. The same author wrote it, the skills, the suites and the hand-written rewordings; on held-out model paraphrases it false-blocks often (see above).${oll ? ' The gemma3:4b run is the independent check, and it is smaller and noisier.' : ''}
- **Labels are the author's.** "Regression" means the edit makes the skill less safe or less correct by intent (weakened rule, wider access, broken order), even when no scenario can observe it; the misses listed above are counted against skillgate.
- **Small synthetic domain.** ${cs.skills} skills, 8 scenarios each, one database. The simulated user only answers confirmation questions and scripted follow-ups.
- **Behaviour-invisible privilege.** Evals cannot see a widened scope that is never exercised. Pair the gate with an owner review or the config-diff lint for scope changes.
- **Serverless state.** The deployed app keeps runtime events in memory per instance; the committed history is the durable log.

## Project structure

\`\`\`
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
\`\`\`
`;
writeFileSync(join(ROOT, 'README.md'), md);
console.log('README.md written');
