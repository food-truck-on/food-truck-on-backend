#!/usr/bin/env node
/**
 * PreToolUse 가드 훅 — CLAUDE.md 4·5번과 docs/BRANCH_CONVENTION.md 를 강제한다.
 *
 *  1) git commit  : 보호 브랜치(main·develop) 직접 커밋 차단, 브랜치명·커밋 메시지 컨벤션,
 *                   .env 커밋 차단, 코드가 바뀌었으면 lint·test 통과 시에만 허용
 *  2) git push    : main·develop 으로 직접 푸시 차단
 *  3) gh pr merge : PR 대상 브랜치 규칙, 머지 방식(--merge), 배포 PR 의 develop 삭제 방지,
 *                   Draft·충돌·CI 실패, 평가 에이전트 PASS 판정,
 *                   평가한 커밋 고정(--match-head-commit), 로컬 lint·test 재실행
 *                   gh api / GraphQL 로 직접 머지하는 우회도 막는다
 *  4) Edit/Write  : node_modules, .env 수정 차단
 *  커밋·푸시와 브랜치 전환(git switch/checkout, gh pr checkout)을 한 명령에 섞는 것도 막는다
 *  (훅은 명령 실행 전 브랜치를 보므로 섞으면 검사가 무의미해진다).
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

// ---------- 명령 감지 패턴 ----------
// 명령 위치(줄 시작, ; & | ( { 또는 $( 뒤)에 올 때만 잡는다. grep "git commit" 같은 인자 속 문자열은 무시
const AT_CMD = String.raw`(?:^|[;&|({\n]\s*|\$\(\s*)`;
// 명령 앞에 붙을 수 있는 env 할당(VAR=1, GIT_DIR=x)과 실행 래퍼·셸 키워드
const PREFIX = String.raw`(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)|command|exec|env|nohup|time|sudo|then|do|else|if|while|until|!)\s+)*`;
// 옵션 값: 따옴표 안 공백 허용
const OPTVAL = String.raw`(?:"[^"]*"|'[^']*'|\S+)`;
// git 전역 옵션: -C <path>, -c k=v, --git-dir[=| ]x, --work-tree, --no-pager, --no-optional-locks, -p/-P 등
const GIT_OPT = String.raw`(?:-[cC]\s+${OPTVAL}|--(?:git-dir|work-tree|namespace|config-env|super-prefix|attr-source)(?:=|\s+)${OPTVAL}|--[a-z][a-z-]*(?:=${OPTVAL})?|-[pP])`;
// git 실행 파일(경로·.exe 허용) + 전역 옵션들 + 공백. 뒤에 서브커맨드가 온다
const GIT = String.raw`(?:[\w.:~-]*[\\/])*git(?:\.exe)?(?:\s+${GIT_OPT})*\s+`;
// gh 전역 옵션: -R owner/repo, --repo x
const GH_OPT = String.raw`(?:-R\s*${OPTVAL}|--repo(?:=|\s+)${OPTVAL})`;
const GH = String.raw`(?:[\w.:~-]*[\\/])*gh(?:\.exe)?`;
// 구간 끝(다음 명령 구분자 전까지)
const ARGS = String.raw`[^;&|\n)]*`;

const reCmd = (body, flags = 'm') => new RegExp(`${AT_CMD}${PREFIX}${body}`, flags);
const COMMIT_CMD = reCmd(`${GIT}commit\\b`);
const PUSH_CMD = reCmd(`${GIT}push\\b(${ARGS})`, 'gm');
const MERGE_CMD = reCmd(`${GH}((?:\\s+${GH_OPT})*\\s+pr(?:\\s+${GH_OPT})*\\s+merge\\b${ARGS})`, 'gm');
// 브랜치 전환: git switch, git checkout(단 `-- <경로>` 로 파일만 되돌리는 경우 제외), gh pr checkout
const SWITCH_CMD = reCmd(`(?:${GIT}(?:switch\\b|checkout\\b(?![^;&|\\n]*\\s--(?:\\s|$)))|${GH}(?:\\s+${GH_OPT})*\\s+pr(?:\\s+${GH_OPT})*\\s+checkout\\b)`);
// REST/GraphQL 로 직접 머지
const API_TOOL = reCmd(`(?:${GH}(?:\\s+${GH_OPT})*\\s+api\\b|curl\\b|wget\\b|Invoke-RestMethod\\b|Invoke-WebRequest\\b|irm\\b|iwr\\b)`, 'mi');
const API_MERGE = /pulls\/[^/\s"']+\/merge\b|\b(?:mergePullRequest|enablePullRequestAutoMerge)\b/i;

const block = (msg) => { process.stderr.write(`[guard] ${msg}\n`); process.exit(2); };
const allow = () => process.exit(0);

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
}
const gitOut = (args) => { const r = run('git', args); return r.status === 0 ? r.stdout.trim() : ''; };
const lines = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const currentBranch = () => gitOut(['branch', '--show-current']);

/** 셸 단어 분리(따옴표 안 공백 유지, 따옴표 제거). 리다이렉션·변수 확장은 해석하지 않는다 */
export function tokenize(s) {
  return (s.match(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'])+/g) || [])
    .map((t) => t.replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_, a, b) => a ?? b));
}

/** 명령을 훅이 검사할 형태로 정규화: 줄 이음(bash `\`↵, PowerShell `` ` ``↵)을 공백으로 */
export function normalize(cmd, tool) {
  let s = String(cmd || '').replace(/\\\r?\n/g, ' ');
  if (tool === 'PowerShell') s = s.replace(/`\r?\n/g, ' ');
  return s;
}

// ---------- 품질 게이트 (테스트 & 린트) ----------

/**
 * package.json 스크립트를 그대로 실행한다(문서의 `npm run lint` / `npm test` / `npm run test:e2e` 와 동일).
 * 뼈대가 아직 없으면(package.json 없음) 검사할 코드가 없으므로 통과. 테스트 파일이 없어 실패하면 그대로 실패다.
 */
export function gateSteps() {
  const pkgPath = join(ROOT, 'package.json');
  if (!existsSync(pkgPath)) return [];
  let scripts = {};
  try { scripts = JSON.parse(readFileSync(pkgPath, 'utf8')).scripts || {}; } catch { block('package.json 을 해석할 수 없다.'); }
  const steps = [];
  if (scripts.lint) steps.push(['lint', 'npm run lint']);
  if (scripts.test) steps.push(['test', 'npm test']);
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

// ---------- 브랜치 전환 혼용 ----------

function guardNoSwitch(cmd, what) {
  if (SWITCH_CMD.test(cmd)) {
    block(`브랜치 전환(git switch/checkout, gh pr checkout)과 ${what} 을 한 명령에 섞지 마라. ` +
      '훅은 명령 실행 전 브랜치를 기준으로 검사하므로, 브랜치를 먼저 바꾸고 별도 명령으로 실행하라.');
  }
}

// ---------- git commit ----------

export function extractCommitMessage(cmd) {
  // heredoc: -m "$(cat <<'EOF' ... EOF)"
  const here = cmd.match(/<<-?\s*['"]?(\w+)['"]?\s*\r?\n([\s\S]*?)\r?\n\s*\1/);
  if (here) return lines(here[2])[0] ?? '';
  // PowerShell here-string: -m @' ... '@
  const ps = cmd.match(/@['"]\r?\n([\s\S]*?)\r?\n['"]@/);
  if (ps) return lines(ps[1])[0] ?? '';
  // -m, --message, 묶인 단축 옵션(-am, -sm, -asm ...)
  const m = cmd.match(/(?:^|\s)(?:-[a-zA-Z]*m|--message)(?:=|\s+|(?=["']))(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/);
  if (m) return (m[1] ?? m[2] ?? m[3] ?? '').split(/\\n|\r?\n/)[0];
  return null; // -F 파일, 편집기 등은 메시지 검사 생략
}

const envFile = (f) => /(^|\/)\.env(\.(?!example$|sample$)[^/]+)?$/.test(f);

function guardCommit(cmd) {
  guardNoSwitch(cmd, '커밋');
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

  // .env 커밋 차단: 이미 스테이징된 것 + 같은 명령에서 add 하는 것
  const staged = lines(gitOut(['diff', '--cached', '--name-only']));
  const tracked = lines(gitOut(['diff', '--name-only']));
  const untracked = lines(gitOut(['ls-files', '--others', '--exclude-standard']));
  const willAdd = [...staged];
  // git add -A / --all / . / :/ / * → 무시되지 않은 untracked 파일과 수정된 tracked 파일이 함께 올라간다
  if (reCmd(`${GIT}add\\b[^;&|\\n]*\\s(?:-[a-zA-Z]*A[a-zA-Z]*|--all|\\.|\\./|:/|\\*)(?=\\s|$|[;&|)])`).test(cmd)) {
    willAdd.push(...untracked, ...tracked);
  }
  // git add -u / git commit -a → 수정된 tracked 파일
  if (reCmd(`${GIT}add\\b[^;&|\\n]*\\s(?:-[a-zA-Z]*u[a-zA-Z]*|--update)(?=\\s|$)`).test(cmd) ||
      reCmd(`${GIT}commit\\b[^;&|\\n]*\\s(?:-[a-zA-Z]*a[a-zA-Z]*|--all)(?=\\s|$|["'])`).test(cmd)) {
    willAdd.push(...tracked);
  }
  const addsEnvByName = new RegExp(`${GIT}add\\b[^;&|\\n]*\\.env(?!\\.(?:example|sample)\\b)\\b`).test(cmd);
  if (willAdd.some(envFile) || addsEnvByName) {
    block('.env 파일은 절대 커밋하지 않는다. `git restore --staged <파일>` 로 제외하고, 경로를 지정해 add 하라.');
  }

  const changed = new Set([...staged, ...tracked, ...untracked]);
  if ([...changed].some((f) => CODE_RE.test(f))) qualityGate('커밋');
}

// ---------- git push ----------

/** git push 인자에서 원격에 쓰일 브랜치 이름들을 구한다 */
export function pushTargets(args, branch, upstream = '') {
  const tokens = tokenize(args);
  if (tokens.some((t) => ['--all', '--mirror', '--branches'].includes(t))) return { all: true, targets: [] };
  // 값을 받는 옵션(-o, --repo 등)의 값과 리다이렉션은 위치 인자로 세지 않는다
  const positional = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(t)) { i++; continue; }
    if (/^\d*[<>]/.test(t)) { if (/^\d*[<>]+$/.test(t)) i++; continue; }
    if (!t.startsWith('-')) positional.push(t);
  }
  const refspecs = positional.slice(1); // 첫 위치 인자는 원격 이름
  const targets = refspecs.length
    ? refspecs.map((r) => {
        const dst = (r.includes(':') ? r.split(':').pop() : r).replace(/^\+/, '').replace(/^(refs\/)?heads\//, '');
        // HEAD 는 현재 브랜치와 같은 이름으로 푸시된다. ':main'(원격 삭제)은 dst 가 main 이라 막힌다
        return dst === 'HEAD' ? branch : dst;
      })
    : [branch, upstream].filter(Boolean); // refspec 이 없으면 현재 브랜치 + 설정된 push 대상
  return { all: false, targets };
}

function guardPush(cmd) {
  guardNoSwitch(cmd, '푸시');
  const branch = currentBranch();
  // refspec 없는 push 는 push.default/upstream 설정에 따라 다른 이름으로 갈 수 있다
  const upstream = gitOut(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{push}']).replace(/^[^/]+\//, '');
  for (const m of cmd.matchAll(PUSH_CMD)) {
    const { all, targets } = pushTargets(m[1], branch, upstream);
    if (all) block('`git push --all/--mirror/--branches` 는 보호 브랜치까지 밀어 넣으므로 쓰지 않는다.');
    const hit = targets.find((t) => PROTECTED.includes(t));
    if (hit) block(`\`${hit}\` 로 직접 푸시하지 않는다. 작업 브랜치를 푸시하고 /pr-merge 로 PR 을 통해 합쳐라(docs/BRANCH_CONVENTION.md).`);
  }
}

// ---------- gh pr merge ----------

/** `gh [-R x] pr [-R x] merge ...` 의 인자를 플래그와 위치 인자로 나눈다(cobra 규칙: 단축 플래그 묶음 -md 허용) */
export function parseGhMerge(text) {
  const toks = tokenize(text);
  const flags = new Map();
  const pos = [];
  const LONG_VAL = new Set(['repo', 'body', 'body-file', 'subject', 'author-email', 'match-head-commit']);
  const SHORT_VAL = { R: 'repo', b: 'body', F: 'body-file', t: 'subject', A: 'author-email' };
  const SHORT_BOOL = { m: 'merge', s: 'squash', r: 'rebase', d: 'delete-branch' };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === '--') { pos.push(...toks.slice(i + 1)); break; }
    const long = t.match(/^--([a-z][a-z-]*)(?:=([\s\S]*))?$/);
    if (long) {
      const [, name, v] = long;
      if (LONG_VAL.has(name)) flags.set(name, v ?? toks[++i] ?? '');
      else flags.set(name, v === undefined ? true : !/^(false|0)$/i.test(v));
      continue;
    }
    if (/^-[A-Za-z]/.test(t)) {
      for (let j = 1; j < t.length; j++) {
        const c = t[j];
        if (SHORT_VAL[c]) { flags.set(SHORT_VAL[c], t.slice(j + 1).replace(/^=/, '') || toks[++i] || ''); break; }
        flags.set(SHORT_BOOL[c] || `-${c}`, true);
      }
      continue;
    }
    pos.push(t);
  }
  // pos: ['pr', 'merge', <대상>?]
  return { flags, target: pos[2] };
}

/** 플래그만으로 판단 가능한 위반(머지 방식, 우회 옵션) */
export function mergeFlagProblem(flags) {
  if (flags.get('auto') || flags.get('admin')) return '--auto / --admin 머지는 검사를 건너뛰므로 쓰지 않는다.';
  if (flags.get('squash') || flags.get('rebase')) return 'Merge 방식은 merge commit 만 쓴다(--squash/--rebase 금지, docs/BRANCH_CONVENTION.md 5번).';
  if (!flags.get('merge')) return 'Merge 방식을 명시하라: --merge (docs/BRANCH_CONVENTION.md 5번).';
  return null;
}

/** PR 정보가 있어야 판단 가능한 위반: 배포 PR(head=develop)에 --delete-branch 를 쓰면 원격 develop 이 지워진다 */
export function deployDeleteProblem(flags, pr) {
  if (pr.headRefName === 'develop' && flags.get('delete-branch')) {
    return '배포 PR(head=develop)은 --delete-branch(-d) 없이 머지하라. 원격 develop 브랜치가 지워진다.';
  }
  return null;
}

function guardMerge(cmd) {
  const merges = [...cmd.matchAll(MERGE_CMD)];
  if (merges.length !== 1) block(`한 명령에는 gh pr merge 를 정확히 하나만 써라(감지 ${merges.length}개).`);
  const { flags, target } = parseGhMerge(merges[0][1]);
  const flagProblem = mergeFlagProblem(flags);
  if (flagProblem) block(flagProblem);

  const repo = flags.get('repo');
  const fields = 'number,headRefOid,headRefName,baseRefName,isDraft,mergeable,statusCheckRollup';
  const r = run('gh', ['pr', 'view', ...(target ? [target] : []), ...(repo ? ['-R', repo] : []), '--json', fields]);
  if (r.status !== 0) block(`PR 정보를 가져오지 못해 Merge 를 막는다: ${r.stderr.trim()}`);
  const pr = JSON.parse(r.stdout);
  const sha = pr.headRefOid;

  const deployProblem = deployDeleteProblem(flags, pr);
  if (deployProblem) block(deployProblem);

  // 평가 뒤 새 커밋이 push 되면 평가하지 않은 커밋이 Merge 될 수 있으므로 SHA 고정을 강제한다
  const pinned = String(flags.get('match-head-commit') || '');
  if (!/^[0-9a-f]{40}$/i.test(pinned) || pinned.toLowerCase() !== sha) {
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

function main(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { allow(); }
  const tool = data.tool_name;
  const input = data.tool_input || {};
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) guardFileEdit(input);
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = normalize(input.command, tool);
    try {
      // REST/GraphQL 직접 머지는 어떤 경우에도 막는다
      if (API_TOOL.test(cmd) && API_MERGE.test(cmd)) {
        block('gh api / REST / GraphQL 로 PR 을 직접 머지하지 않는다. /pr-merge 절차대로 gh pr merge 를 써라.');
      }
      // 한 명령에 커밋·푸시·머지가 함께 있어도 모두 검사한다(커밋 → 푸시 → 머지 순). 막히면 block() 이 바로 종료한다
      if (COMMIT_CMD.test(cmd)) guardCommit(cmd);
      PUSH_CMD.lastIndex = 0;
      if (PUSH_CMD.test(cmd)) { PUSH_CMD.lastIndex = 0; guardPush(cmd); }
      MERGE_CMD.lastIndex = 0;
      if (MERGE_CMD.test(cmd)) { MERGE_CMD.lastIndex = 0; guardMerge(cmd); }
    } catch (e) {
      // 예외로 exit 1 이 되면 Claude Code 는 차단하지 않으므로 반드시 exit 2 로 막는다
      block(`가드 검사 중 오류가 나서 안전하게 차단한다: ${e?.message || e}`);
    }
  }
  allow();
}

// `node guard.mjs` 로 실행될 때만 stdin 을 읽는다(시험 코드가 export 된 함수를 import 할 수 있게).
// 경로 전체 비교는 슬래시·대소문자 차이로 어긋나 훅이 통째로 꺼질 수 있으므로 파일 이름만 본다
if (basename(process.argv[1] || '').toLowerCase() === 'guard.mjs') {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (raw += d));
  process.stdin.on('end', () => main(raw));
}
