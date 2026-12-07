#!/usr/bin/env node
/**
 * PreToolUse 가드 훅 — CLAUDE.md 4·5번과 docs/BRANCH_CONVENTION.md 를 강제한다.
 *
 *  1) git commit  : 보호 브랜치(main·develop) 직접 커밋 차단, 브랜치명·커밋 메시지 컨벤션,
 *                   .env 커밋 차단, 코드가 바뀌었으면 lint·test 통과 시에만 허용
 *  2) git push    : main·develop 으로 직접 푸시 차단
 *  3) gh pr merge : PR 대상 브랜치 규칙, Draft·충돌·CI 실패, 평가 에이전트 PASS 판정,
 *                   평가한 커밋 고정(--match-head-commit), 로컬 lint·test 재실행
 *  4) Edit/Write  : node_modules, .env 수정 차단
 *
 * exit 2 + stderr = 도구 호출 차단(사유가 Claude 에게 전달됨). exit 0 = 허용.
 * 판단에 필요한 정보를 얻지 못하면 커밋·푸시·머지는 막는다(fail-closed).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.env.CLAUDE_PROJECT_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const EVAL_DIR = join(ROOT, '_workspace', 'evaluations');

const PROTECTED = ['main', 'develop'];
const TYPES = 'feat|fix|refactor|docs|test|chore';
// 작업 브랜치: <type>/<kebab-case>
const BRANCH_RE = new RegExp(`^(${TYPES})/[a-z0-9]+(-[a-z0-9]+)*$`);
// 커밋 메시지 첫 줄: type(기능명):작업내용
const COMMIT_RE = new RegExp(`^(${TYPES})\\([^()\\s][^()]*\\):\\s?\\S`);
// 이 경로가 바뀌었을 때만 lint·test 를 돌린다(문서·하네스만 바꾼 커밋은 빠르게 통과)
const CODE_RE = /^(src\/|test\/|package(-lock)?\.json$|tsconfig.*\.json$|nest-cli\.json$|vitest.*\.ts$|\.oxlintrc|\.prettierrc)/;
// 명령 위치(줄 시작, ; & | ( 또는 $( 뒤)에 올 때만 잡는다. grep "git commit" 같은 인자 속 문자열은 무시
const AT_CMD = String.raw`(^|[;&|(\n]\s*|\$\(\s*)`;
const GIT = String.raw`git(\s+-[cC]\s+\S+)*\s+`;

const block = (msg) => { process.stderr.write(`[guard] ${msg}\n`); process.exit(2); };
const allow = () => process.exit(0);

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}
const gitOut = (args) => { const r = run('git', args); return r.status === 0 ? r.stdout.trim() : ''; };
const lines = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const currentBranch = () => gitOut(['branch', '--show-current']);

// 명령 전체를 ; && || | 줄바꿈 기준으로 나눈 구간들
const segmentsOf = (cmd) => cmd.split(/&&|\|\||[;&|\n]/).map((s) => s.trim().replace(/^\$\(\s*/, '').replace(/^\(\s*/, ''));

// ---------- 품질 게이트 (테스트 & 린트) ----------

/**
 * package.json 에 실제로 있는 스크립트만 돌린다. 뼈대가 아직 없으면(package.json 없음) 검사할 코드가 없으므로 통과.
 * 스크립트가 생기는 즉시 자동으로 게이트에 포함된다.
 */
function gateSteps() {
  const pkgPath = join(ROOT, 'package.json');
  if (!existsSync(pkgPath)) return [];
  let scripts = {};
  try { scripts = JSON.parse(readFileSync(pkgPath, 'utf8')).scripts || {}; } catch { block('package.json 을 해석할 수 없다.'); }
  const steps = [];
  if (scripts.lint) steps.push(['lint', 'npm run lint']);
  if (/\bvitest\b/.test(scripts.test || '')) steps.push(['test', 'npx vitest run --passWithNoTests']);
  else if (scripts.test) steps.push(['test', 'npm test']);
  if (scripts['test:e2e']) steps.push(['test:e2e', 'npm run test:e2e']);
  return steps;
}

function qualityGate(label) {
  for (const [name, cmd] of gateSteps()) {
    const r = run(cmd, [], { shell: true });
    if (r.status !== 0) {
      const tail = lines(`${r.stdout}\n${r.stderr}`).filter((l) => !l.startsWith('npm notice')).slice(-60).join('\n');
      block(`${label} 차단: \`${cmd}\` 실패 (${name}). 오류를 고친 뒤 다시 시도하라.\n${tail}`);
    }
  }
}

// ---------- git commit ----------

function extractCommitMessage(cmd) {
  // heredoc: -m "$(cat <<'EOF' ... EOF)"
  const here = cmd.match(/<<-?\s*['"]?(\w+)['"]?\s*\r?\n([\s\S]*?)\r?\n\s*\1/);
  if (here) return lines(here[2])[0] ?? '';
  // PowerShell here-string: -m @' ... '@
  const ps = cmd.match(/@['"]\r?\n([\s\S]*?)\r?\n['"]@/);
  if (ps) return lines(ps[1])[0] ?? '';
  const m = cmd.match(/(?:-m|--message)(?:=|\s+)(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/);
  if (m) return (m[1] ?? m[2] ?? m[3] ?? '').split(/\\n|\r?\n/)[0];
  return null; // -F 파일, 편집기 등은 메시지 검사 생략
}

function guardCommit(cmd) {
  const branch = currentBranch();
  if (!branch) block('브랜치가 아닌 상태(detached HEAD)에서는 커밋하지 않는다. docs/BRANCH_CONVENTION.md 대로 작업 브랜치를 만들어라.');
  if (PROTECTED.includes(branch)) {
    block(`\`${branch}\` 에는 직접 커밋하지 않는다. develop 에서 작업 브랜치를 만들어라.\n` +
      '예: git switch -c feat/<기능명>  (docs/BRANCH_CONVENTION.md)');
  }
  if (!BRANCH_RE.test(branch)) {
    block(`브랜치명 \`${branch}\` 이 컨벤션에 맞지 않는다. 형식: <${TYPES}>/<kebab-case>  (예: feat/menu-sold-out)\n` +
      '`git branch -m <새 이름>` 으로 바꾼 뒤 다시 커밋하라.');
  }

  const isAmendNoEdit = /--amend\b/.test(cmd) && /--no-edit\b/.test(cmd);
  if (!isAmendNoEdit) {
    const msg = extractCommitMessage(cmd);
    if (msg !== null && !COMMIT_RE.test(msg)) {
      block(`커밋 메시지 컨벤션 위반: "${msg}"\n형식: type(기능명):작업내용  (예: feat(menus):품절 토글 API 추가)`);
    }
  }

  // .env 커밋 차단: 이미 스테이징된 것 + 같은 명령에서 add 하는 경우
  const staged = lines(gitOut(['diff', '--cached', '--name-only']));
  const envFile = (f) => /(^|\/)\.env(\.(?!example$|sample$)[^/]+)?$/.test(f);
  if (staged.some(envFile) || /git\s+add\b[^;&|]*\.env(?!\.(example|sample))\b/.test(cmd)) {
    block('.env 파일은 절대 커밋하지 않는다. `git restore --staged .env` 로 제외하라.');
  }

  const changed = new Set([
    ...staged,
    ...lines(gitOut(['diff', '--name-only'])),
    ...lines(gitOut(['ls-files', '--others', '--exclude-standard'])),
  ]);
  if ([...changed].some((f) => CODE_RE.test(f))) qualityGate('커밋');
}

// ---------- git push ----------

function guardPush(fullCmd) {
  const re = new RegExp(`^${GIT}push\\b(.*)$`);
  for (const seg of segmentsOf(fullCmd)) {
    const m = seg.match(re);
    if (!m) continue;
    const tokens = m[2].trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/^['"]|['"]$/g, ''));
    if (tokens.some((t) => ['--all', '--mirror'].includes(t))) block('`git push --all/--mirror` 는 보호 브랜치까지 밀어 넣으므로 쓰지 않는다.');
    // 값을 받는 옵션(-o, --repo 등)의 값은 위치 인자로 세지 않는다
    const positional = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(t)) { i++; continue; }
      if (!t.startsWith('-')) positional.push(t);
    }
    const refspecs = positional.slice(1); // 첫 위치 인자는 원격 이름
    const branch = currentBranch();
    const targets = refspecs.length
      ? refspecs.map((r) => {
          const dst = (r.includes(':') ? r.split(':').pop() : r).replace(/^\+/, '').replace(/^refs\/heads\//, '');
          // HEAD 는 현재 브랜치와 같은 이름으로 푸시된다. ':main'(원격 삭제)은 dst 가 main 이라 막힌다
          return dst === 'HEAD' ? branch : dst;
        })
      : [branch];
    const hit = targets.find((t) => PROTECTED.includes(t));
    if (hit) block(`\`${hit}\` 로 직접 푸시하지 않는다. 작업 브랜치를 푸시하고 /pr-merge 로 PR 을 통해 합쳐라(docs/BRANCH_CONVENTION.md).`);
  }
}

// ---------- gh pr merge ----------

function guardMerge(fullCmd) {
  const merges = segmentsOf(fullCmd).filter((s) => /^gh\s+pr\s+merge\b/.test(s));
  if (merges.length !== 1) block(`한 명령에는 gh pr merge 를 정확히 하나만 써라(감지 ${merges.length}개).`);
  const cmd = merges[0];
  if (/--(auto|admin)\b/.test(cmd)) block('--auto / --admin 머지는 검사를 건너뛰므로 쓰지 않는다.');
  const target = cmd.match(/gh\s+pr\s+merge\s+(\d+|https?:\/\/\S+)/)?.[1];
  const fields = 'number,headRefOid,headRefName,baseRefName,isDraft,mergeable,statusCheckRollup';
  const r = run('gh', ['pr', 'view', ...(target ? [target] : []), '--json', fields]);
  if (r.status !== 0) block(`PR 정보를 가져오지 못해 Merge 를 막는다: ${r.stderr.trim()}`);
  const pr = JSON.parse(r.stdout);
  const sha = pr.headRefOid;

  // 평가 뒤 새 커밋이 push 되면 평가하지 않은 커밋이 Merge 될 수 있으므로 SHA 고정을 강제한다
  const pinned = cmd.match(/--match-head-commit(?:=|\s+)([0-9a-f]{40})\b/i)?.[1];
  if (!pinned || pinned.toLowerCase() !== sha) {
    block(`Merge 명령에 평가한 커밋을 고정하라: --match-head-commit ${sha}`);
  }

  // PR 대상 브랜치 규칙 (docs/BRANCH_CONVENTION.md 5번)
  if (pr.baseRefName === 'main') {
    if (pr.headRefName !== 'develop') block(`main 대상 PR 은 develop 에서만 받는다(현재 head: ${pr.headRefName}). 작업 브랜치는 develop 으로 PR 하라.`);
  } else if (pr.baseRefName === 'develop') {
    if (!BRANCH_RE.test(pr.headRefName)) block(`develop 대상 PR 의 head 브랜치명 \`${pr.headRefName}\` 이 컨벤션(<${TYPES}>/<kebab-case>)에 맞지 않는다.`);
  } else {
    block(`PR 대상 브랜치 \`${pr.baseRefName}\` 은 허용되지 않는다. 작업 브랜치는 develop, 배포는 develop → main 이다.`);
  }

  if (pr.isDraft) block(`PR #${pr.number} 은 Draft 다.`);
  if (pr.mergeable === 'CONFLICTING') block(`PR #${pr.number} 에 충돌이 있다. base 를 머지/리베이스해 해결하라.`);
  const bad = (pr.statusCheckRollup || []).filter((c) => {
    const s = (c.conclusion || c.state || c.status || '').toUpperCase();
    return !['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(s);
  });
  if (bad.length) {
    block(`PR #${pr.number} CI 체크가 통과하지 않았다:\n${bad.map((c) => `- ${c.name || c.context}: ${c.conclusion || c.state || c.status}`).join('\n')}`);
  }

  // 평가 에이전트 판정 (CLAUDE.md 5번 "Evaluation Agents 통해 평가 후 MERGE")
  const vf = join(EVAL_DIR, `${sha}.json`);
  const of = join(EVAL_DIR, `${sha}.override.json`);
  if (!existsSync(vf)) {
    block(`PR #${pr.number} 의 HEAD(${sha.slice(0, 10)}) 에 대한 평가 판정이 없다. ` +
      '/pr-merge 절차대로 evaluator 에이전트로 평가하라.');
  }
  let ev;
  try { ev = JSON.parse(readFileSync(vf, 'utf8')); } catch { block(`평가 판정 파일을 해석할 수 없다: ${vf}`); }
  if (ev.generatedBy !== 'evaluator' || ev.sha !== sha) block(`평가 판정 파일이 유효하지 않다(sha·generatedBy 불일치): ${vf}`);
  // PR 전체 범위를 평가한 판정만 인정한다
  if (![`origin/${pr.baseRefName}`, pr.baseRefName].includes(ev.base)) {
    block(`평가 범위(base=${ev.base})가 PR base(${pr.baseRefName})와 다르다. origin/${pr.baseRefName} 기준으로 다시 평가하라.`);
  }
  if (ev.verdict !== 'PASS') {
    const ov = existsSync(of) ? JSON.parse(readFileSync(of, 'utf8')) : null;
    if (!(ov && ov.sha === sha && ov.approvedBy === 'user' && ov.reason)) {
      const items = (ev.findings || []).filter((f) => f.severity === 'blocker' || f.severity === 'major')
        .map((f) => `- [${f.severity}] ${f.file}:${f.line} ${f.title}`).join('\n');
      block(`평가 FAIL (PR #${pr.number}). 수정 후 다시 검증·평가하라:\n${items}`);
    }
  }

  // 로컬 게이트: PR HEAD 를 그대로 체크아웃한 상태에서만 검증 가능
  const head = gitOut(['rev-parse', 'HEAD']);
  if (head !== sha) block(`로컬 HEAD(${head.slice(0, 10)}) 가 PR HEAD(${sha.slice(0, 10)}) 와 다르다. \`gh pr checkout ${pr.number}\` 후 다시 시도하라.`);
  if (gitOut(['status', '--porcelain', '--untracked-files=no'])) block('커밋되지 않은 변경이 있어 PR 상태를 정확히 검증할 수 없다. 커밋하거나 stash 하라.');
  qualityGate(`PR #${pr.number} Merge`);
}

// ---------- Edit / Write ----------

function guardFileEdit(input) {
  const p = String(input.file_path || input.notebook_path || '').replace(/\\/g, '/');
  if (/(^|\/)node_modules\//.test(p)) block('node_modules 는 절대 수정하지 않는다.');
  if (/^\.env(\.(?!example$|sample$).+)?$/.test(basename(p))) block('.env 파일은 Claude 가 수정하지 않는다. 필요한 값은 사용자에게 안내하라.');
}

// ---------- 진입점 ----------
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  let data;
  try { data = JSON.parse(raw); } catch { allow(); }
  const tool = data.tool_name;
  const input = data.tool_input || {};
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) guardFileEdit(input);
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = String(input.command || '');
    try {
      // 한 명령에 커밋·푸시·머지가 함께 있어도 모두 검사한다(커밋 → 푸시 → 머지 순). 막히면 block() 이 바로 종료한다
      if (new RegExp(`${AT_CMD}${GIT}commit\\b`, 'm').test(cmd)) guardCommit(cmd);
      if (new RegExp(`${AT_CMD}${GIT}push\\b`, 'm').test(cmd)) guardPush(cmd);
      if (new RegExp(`${AT_CMD}gh\\s+pr\\s+merge\\b`, 'm').test(cmd)) guardMerge(cmd);
    } catch (e) {
      // 예외로 exit 1 이 되면 Claude Code 는 차단하지 않으므로 반드시 exit 2 로 막는다
      block(`가드 검사 중 오류가 나서 안전하게 차단한다: ${e?.message || e}`);
    }
  }
  allow();
});
