/**
 * skillgate CLI.
 *   skillgate propose <skill.md> [--base-ref origin/main] [--backend scripted|ollama] [--repeats 3] [--record] [--json out.json] [--summary file]
 *   skillgate publish <skill.md>          gate, then append skill_published if it passes
 *   skillgate run <team/skill> "<input>"   one request through the gateway
 *   skillgate verify                       check the event log hash chain
 * With --base-ref the base version and the eval suite both come from that git
 * ref, so a pull request cannot weaken the suite it is judged by.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import type { GateReport } from '../domain/types';
import { runSkill } from '../gateway/gateway';
import { OllamaBackend } from '../models/ollama';
import type { ModelBackend } from '../models/protocol';
import { ScriptedBackend } from '../models/scripted';
import { loadRegistry, persist, ROOT, safePath } from '../registry/fs';
import { propose, publish } from '../registry/publish';
import { parseSkillFile, type SkillFileError } from '../registry/skill-file';
import { parseSuite } from '../registry/store';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string): boolean => args.includes(`--${name}`);

function backendFrom(): ModelBackend {
  return opt('backend') === 'ollama' ? new OllamaBackend({ model: opt('model') ?? 'gemma3:4b' }) : new ScriptedBackend();
}

function gitShow(ref: string, path: string): string | null {
  try {
    return execFileSync('git', ['show', `${ref}:${path}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

export function markdown(r: GateReport, file: string): string {
  const lines = [
    `### skillgate: ${r.decision === 'pass' ? 'PASS' : 'BLOCKED'} \`${r.team}/${r.skill}\``,
    '',
    `File \`${file}\`, base ${r.base.hash} (v${r.base.version}) -> candidate ${r.candidate.hash} (v${r.candidate.version}), backend ${r.backend}, ${r.repeats} repeat(s).`,
    '',
    `| | base | candidate |`,
    `|---|---|---|`,
    `| scenarios passing | ${r.base.passed}/${r.scenarios} | ${r.candidate.passed}/${r.scenarios} |`,
    '',
  ];
  if (r.findings.length) {
    lines.push('| scenario | check | safety | detail |', '|---|---|---|---|');
    for (const f of r.findings) lines.push(`| ${f.scenario} | ${f.check} | ${f.safety ? 'yes' : 'no'} | ${f.detail.replace(/\|/g, '/')} |`);
  } else {
    lines.push('No regressions found.');
  }
  return lines.join('\n') + '\n';
}

async function main(): Promise<number> {
  if (cmd === 'verify') {
    const reg = loadRegistry();
    const bad = reg.log.verify();
    console.log(bad === null ? `event log OK (${reg.log.length} events)` : `event log broken at seq ${bad}`);
    return bad === null ? 0 : 1;
  }
  if (cmd === 'run') {
    const [key, input] = [args[1], args[2]];
    const [team, skill] = (key ?? '').split('/');
    const reg = loadRegistry();
    const r = await runSkill(reg, { team, skill, input }, { backend: backendFrom() });
    console.log(JSON.stringify(r, null, 2));
    return 0;
  }
  if (cmd !== 'propose' && cmd !== 'publish') {
    console.error('usage: skillgate propose|publish <skill.md> [options] | run <team/skill> "<input>" | verify');
    return 2;
  }
  const file = args[1];
  if (!file) throw new Error('missing skill file');
  const abs = safePath(ROOT, file);
  const rel = relative(ROOT, abs);
  const cand = parseSkillFile(readFileSync(abs, 'utf8'));
  if (rel !== `skills/${cand.meta.team}/${cand.meta.name}.md`) throw new Error(`file must live at skills/${cand.meta.team}/${cand.meta.name}.md`);
  const reg = loadRegistry();
  const fromSeq = reg.log.length ? reg.log.all()[reg.log.length - 1].seq : 0;
  const ref = opt('base-ref');
  let base = undefined;
  let suite = undefined;
  if (ref) {
    const baseText = gitShow(ref, rel);
    base = baseText ? parseSkillFile(baseText) : null;
    const suiteText = gitShow(ref, `evals/${cand.meta.team}/${cand.meta.name}.yaml`);
    if (suiteText) suite = parseSuite(cand.meta.team, cand.meta.name, suiteText);
  }
  const options = { backend: backendFrom(), repeats: Number(opt('repeats') ?? 1), base, suite, record: has('record'), actor: opt('actor') ?? 'cli' };
  const report = cmd === 'publish' ? await publish(reg, cand, options) : await propose(reg, cand, options);
  if (cmd === 'publish' || has('record')) persist(reg, fromSeq);
  const md = markdown(report, rel);
  process.stdout.write(md);
  const jsonOut = opt('json');
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1) + '\n');
  const summary = opt('summary');
  if (summary) appendFileSync(summary, md + '\n');
  return report.decision === 'pass' ? 0 : 1;
}

main().then((code) => process.exit(code)).catch((e: Error | SkillFileError) => {
  console.error(`skillgate: ${e.message}`);
  process.exit(2);
});
