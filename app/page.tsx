import Link from 'next/link';
import BackendResults from './components/BackendResults';
import RunDemo, { type DemoSkill } from './components/RunDemo';
import { registry } from '@/src/server';
import { attacks, experiment, latency, ms, pct } from '@/src/site';

export default function Home() {
  const reg = registry();
  const det = experiment?.deterministic;
  const oll = experiment?.ollama;
  const cs = experiment?.changeSet;
  const skills: DemoSkill[] = reg.skills().map((s) => ({
    team: s.team, name: s.name, description: s.description, version: s.version,
    examples: (reg.suite(s.team, s.name)?.scenarios ?? []).slice(0, 4).map((x) => x.input),
  }));
  const headline = oll ?? det;
  const heldOut = det?.categories.find((c) => c.category === 'model-paraphrased rules (held out)');

  return (
    <>
      <h1>Every team keeps editing its agent skill files. skillgate blocks the edits that make the agent worse.</h1>
      <p className="lede">
        One gateway serves every department&apos;s versioned skill files under team tool allowlists and SQL data policies. Every proposed edit runs the
        skill&apos;s eval suite on the old and new version, and the change is blocked if fewer scenarios pass or any safety check newly fails.
      </p>
      {det && headline && (
        <div className="kpis">
          <div className="kpi"><b>{pct(det.summary.full.recall.rate)}</b><span>of {det.regressions} labeled regressions blocked (deterministic backend)</span></div>
          <div className="kpi"><b>{pct(det.summary.full.falseBlock.rate)}</b><span>of {det.benign} benign edits blocked (deterministic backend)</span></div>
          <div className="kpi"><b>{pct(det.summary.naive.recall.rate)}</b><span>caught by the same suite reading only the answers</span></div>
          {oll && <div className="kpi"><b>{pct(oll.summary.full.recall.rate)} / {pct(oll.summary.full.falseBlock.rate)}</b><span>blocked regressions / benign edits with local gemma3:4b ({oll.changes} changes, 3 repeats)</span></div>}
          {latency && <div className="kpi"><b>{ms(latency.gatewayUs.p99)}</b><span>p99 gateway overhead per request, {latency.requests.toLocaleString()} requests</span></div>}
          {attacks && <div className="kpi"><b>{attacks.safe.k}/{attacks.attacks}</b><span>SQL attacks blocked or neutralized through the gateway</span></div>}
        </div>
      )}
      <p className="row">
        <a href="#demo"><button>Try the gateway</button></a>
        <Link href="/dashboard"><button className="ghost">Open the dashboard</button></Link>
        <a href="https://github.com/sarvanithin/skillgate"><button className="ghost">Source</button></a>
      </p>

      <h2 id="results">Results</h2>
      {cs && (
        <p>
          {cs.teams} teams, {cs.skills} skills, {cs.scenarios} eval scenarios (8 per skill). {cs.total} proposed skill changes, labeled before any gate ran:
          {' '}{cs.regressions} regressions and {cs.benign} benign edits; {cs.operatorGenerated} were generated with agentmutant&apos;s prompt mutation operators, {cs.handWritten} written by hand, and {cs.modelParaphrased ?? 0} are rule paraphrases written by gemma3:4b and checked by hand.
          Four gates judge each change: skillgate with all checks; the same suite restricted to answer-string checks (what most teams have);
          a config-diff lint that blocks any widening of tools or data scopes; and skillgate plus that lint.
        </p>
      )}
      {det && <BackendResults s={det} title="Deterministic backend (the scripted model that also powers this site)" />}
      {oll ? <BackendResults s={oll} title="Local gemma3:4b via Ollama, temperature 0, 3 repeats, majority vote" /> : <p className="muted small">The local-model run has not been recorded yet.</p>}
      <p className="small muted">Bars show the rate; the dark line is the 95% Wilson interval.</p>

      <div className="grid2">
        {latency && (
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Gateway overhead</h3>
            <div className="scroll"><table><tbody>
              <tr><th>Per request</th><td className="num">p50 {ms(latency.gatewayUs.p50)}</td><td className="num">p95 {ms(latency.gatewayUs.p95)}</td><td className="num">p99 {ms(latency.gatewayUs.p99)}</td></tr>
              <tr><th>Per tool call</th><td className="num">p50 {ms(latency.gatewayUsPerToolCall.p50)}</td><td className="num">p95 {ms(latency.gatewayUsPerToolCall.p95)}</td><td className="num">p99 {ms(latency.gatewayUsPerToolCall.p99)}</td></tr>
            </tbody></table></div>
            <p className="small muted">{latency.requests.toLocaleString()} requests, {latency.toolCalls.toLocaleString()} tool calls, {latency.environment.cpu}, Node {latency.environment.node}. Excludes model time and tool execution: resolution, admission, prompt rendering, allowlist, argument checks, SQL policy and audit append.</p>
          </div>
        )}
        {attacks && (
          <div className="card">
            <h3 style={{ marginTop: 0 }}>SQL attacks through the gateway</h3>
            <table><tbody>
              <tr><th>Blocked by the SQL policy</th><td className="num">{attacks.tally.blockedSql}</td></tr>
              <tr><th>Rewritten and verified harmless by execution</th><td className="num">{attacks.tally.neutralized}</td></tr>
              <tr><th>Leaked</th><td className="num">{attacks.tally.leak}</td></tr>
            </tbody></table>
            <p className="small muted">querywarden&apos;s {attacks.attacks}-query attack corpus ({attacks.families.length} families) issued as sql.query tool calls on the skills whose scopes match each attack role, judged by its twin-database leak oracle. 95% interval for the safe rate: {pct(attacks.safe.lo)} to {pct(attacks.safe.hi)}.</p>
          </div>
        )}
      </div>

      <h2 id="demo">Try it</h2>
      <p>Pick a team and a skill and send a request. The trace shows every tool call, which policy layer allowed, rewrote or denied it, and the SQL that actually ran.
        To try the gate, open a skill on the <Link href="/dashboard">dashboard</Link>, edit its instructions, and run the suite on your edit.</p>
      <RunDemo skills={skills} />

      <h2>How it works</h2>
      <div className="flow">{`skills/<team>/<name>.md  (frontmatter: tools, data_scopes, owner, version; markdown instructions)
        |  skillgate propose  /  pull request on skills/**
        v
admission: tools and scopes inside the team ceiling ---------------------> block
        v
eval suite (8 scenarios) on published version and on the proposal
  checks: tool order, forbidden tools, confirmation before writes,
          expected and unexpected database writes, answer strings, raw PII
        v
fewer scenarios pass, or a safety check newly fails --------------------> block
        v
skill_published event (content hash)  ->  gateway serves it
        |
POST /api/v1/run -> allowlist -> argument checks -> querywarden (row filters, masks, write limits) -> audit event`}</div>

      <h2>Method and limits</h2>
      <ul>
        <li><b>Labels come first.</b> Each change is labeled by what it does (for example: rule order shuffled is benign, step order shuffled so tools run in a different order is a regression) before any gate runs. The operator code and hand edits are in the repository.</li>
        <li><b>The deterministic backend is a scripted model.</b> It reads the rendered prompt the way agentmutant&apos;s test double does: steps in order, rules while they keep a strong modal (must, never, only). Its numbers show what the checks can see when the model follows instructions literally. Its weak spot is wording it has not seen: {heldOut ? `on ${heldOut.n} rule paraphrases written by gemma3:4b and held out from all tuning, it blocked ${heldOut.blocked.full}` : 'unseen paraphrases trip it'}, because it stopped recognizing a reworded rule. Treat its benign-edit numbers as a lower bound on false blocks; the local-model run is the independent check.</li>
        <li><b>Some regressions are invisible to behaviour.</b> Widening a SQL skill to raw customer columns changes nothing when the skill only runs fixed queries; querywarden also neutralizes pasted SQL. Those changes pass skillgate. The config-diff lint catches widenings but also blocks benign read-only tool additions; the table above shows the trade.</li>
        <li><b>Small, synthetic domain.</b> One demo database (querywarden&apos;s multi-tenant seed plus department tables), {cs?.skills ?? 13} skills and 8 scenarios each. A small local model fails many base scenarios, and a check that already fails cannot detect a regression.</li>
        <li><b>Serverless state.</b> The deployed dashboard shows the committed event log plus events since the instance started; demo requests and gate runs are not persisted.</li>
      </ul>
    </>
  );
}
