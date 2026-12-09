---
name: pr-merge
description: 현재 작업 브랜치를 푸시하고 develop 대상 GitHub PR 을 만든 뒤(없으면), 검증 에이전트의 테스트·린트·명세 검증과 평가 에이전트의 PASS 판정을 받은 경우에만 Merge 한다. 사용자가 /pr-merge, "PR 올려줘", "머지해줘", "PR 다시 검증", "머지 재시도" 라고 할 때 사용한다. develop → main 배포 PR 도 같은 절차다. 커밋 자체는 /commit 을 쓴다.
---

# /pr-merge

## 왜 이렇게 하나
`gh pr merge` 직전에 `.claude/hooks/guard.mjs` 가 다음을 모두 확인하고 하나라도 어기면 Merge 를 막는다.
- PR 대상: 작업 브랜치 → `develop`, 배포는 `develop` → `main` 만 허용
- Merge 방식은 `--merge` 만(`--squash`/`--rebase`/`--auto`/`--admin` 금지), 배포 PR(head=`develop`)에는 `--delete-branch`(`-d`) 금지
- Draft 가 아니고 충돌이 없다
- GitHub CI 체크(Cloudflare 같은 외부 앱 체크 포함) 결과는 Merge 판단에 쓰지 않는다(CLAUDE.md 5번). 테스트·린트는 로컬에서 직접 돌린 결과만 본다
- PR HEAD 커밋에 대한 평가 판정 `_workspace/evaluations/<sha>.json` 이 `PASS`
- Merge 명령에 `--match-head-commit <평가한 40자리 sha>` 가 있다
- 로컬 HEAD 가 PR HEAD 와 같고, 미커밋 변경이 없으며, typecheck·lint·test 를 통과한다

`main`·`develop` 으로 직접 푸시하는 것, `gh api` 로 직접 머지하는 것, 브랜치 전환(`git switch`/`git checkout`)과 커밋·푸시를 한 명령에 섞는 것도 훅이 막는다.

## 절차
1. **사전 확인**
   - `git branch --show-current` 가 `main` 이면 중단한다. `develop` 이면 배포 PR(→ `main`) 인지 사용자에게 확인한다.
   - `git status --porcelain --untracked-files=no` 가 비어 있어야 한다. 남은 변경이 있으면 `/commit` 으로 먼저 커밋한다.
   - base 결정: 작업 브랜치면 `develop`, `develop` 이면 `main`.
2. **푸시**: 작업 브랜치면 `git push -u origin HEAD`.
   현재 브랜치가 `develop`(배포 PR)이면 **푸시를 건너뛴다** — 훅이 develop 푸시를 막고, develop 은 이미 PR Merge 로 원격에 올라가 있다.
3. **PR 확인/생성**: `gh pr view --json number,url,state,baseRefName` 로 확인하고 없으면 만든다.
   ```bash
   gh pr create --base develop --title "feat(기능명):작업내용" --body "$(cat <<'EOF'
   ## 변경 사항
   - ...
   ## 명세 반영
   - docs/API_SPEC.md / docs/SEED.md (docs/ERD.md 가 있으면 포함) 변경 여부
   ## 검증
   - 테스트 & 린트: (4단계 결과)
   - 평가: (6단계 결과)

   🤖 Generated with [Claude Code](https://claude.com/claude-code)
   EOF
   )"
   ```
4. **검증**: `verifier` 에이전트(`subagent_type: "verifier"`)를 호출한다. 입력: base(`origin/<base>`), PR 요약, 우려 지점.
   검증 에이전트가 테스트·린트를 돌리고 diff 를 명세와 대조해 지적을 돌려준다.
5. **수정 반복**: blocker·major 가 있으면
   `implementer` 에이전트에 검증 보고서를 넘겨 수정 → `/commit` → `git push` → 4단계 다시. **최대 2회.**
   2회 후에도 남아 있으면 사용자에게 `AskUserQuestion` 으로 묻는다: "수정 계속 / 이대로 평가 진행 / 중단".
6. **평가**: `evaluator` 에이전트(`subagent_type: "evaluator"`)를 호출한다.
   입력: PR 번호, base(`origin/<base>`), `git rev-parse HEAD` 의 40자리 sha, 최신 검증 보고서.
   평가 에이전트가 `_workspace/evaluations/<sha>.json` 을 쓴다. **이 파일을 오케스트레이터가 직접 만들거나 고치지 않는다.**
   - FAIL 이면 판정의 findings 를 `implementer` 에 넘겨 수정 → `/commit` → 푸시 → 4단계부터 다시(새 커밋은 새 평가가 필요하다). 5단계와 합쳐 수정은 최대 2회.
   - 그래도 FAIL 이면 사용자에게 묻는다: "수정 계속 / 평가 FAIL 을 무시하고 Merge 승인 / 중단".
     사용자가 **명시적으로 승인한 경우에만** `_workspace/evaluations/<sha>.override.json` 을
     `{"sha":"<40자리 sha>","approvedBy":"user","reason":"<사용자가 말한 사유>","approvedAt":"<ISO 시각>"}` 로 만든다. 승인 없이 만드는 것은 게이트 위조다.
7. **PR 기록**: 평가 결과(sha, PASS/FAIL, 점수, 주요 지적과 처리 결과)를 `gh pr comment <번호> --body ...` 로 남긴다.
8. **Merge**:
   - 작업 브랜치 → `develop` PR:
     ```bash
     gh pr merge <번호> --merge --delete-branch --match-head-commit <평가한 40자리 sha>
     ```
   - 배포 PR(`develop` → `main`): **`--delete-branch` 없이** 머지한다. 붙이면 원격 `develop` 이 지워진다(훅이 막는다).
     ```bash
     gh pr merge <번호> --merge --match-head-commit <평가한 40자리 sha>
     ```
   Merge 방식은 항상 `--merge` 다(`--squash`/`--rebase` 는 훅이 막는다).
   훅이 막으면 `[guard]` 사유를 해결한 뒤 다시 시도한다. `gh api` 로 직접 merge, 보호 브랜치 직접 푸시, `--admin`/`--auto` 같은 우회는 쓰지 않는다.
9. **정리 및 보고**: `git switch <base> && git pull`, 로컬 작업 브랜치 삭제(`git branch -d <브랜치>`, 배포 PR 이면 `develop` 은 지우지 않는다), PR URL, Merge 커밋, 평가 요약을 보고한다.

## 오류 처리
- `gh` 인증 오류처럼 다시 해도 같은 실패는 재시도하지 않고 사용자에게 `! gh auth login` 실행을 안내한다.
- 에이전트 호출이 중간에 실패하면 한 번만 다시 호출한다.
