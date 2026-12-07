# 브랜치 전략 (Branch Convention)

작은 기능 하나마다 브랜치를 따로 파서 구현하고, PR로만 합친다.
아래 규칙 중 굵게 표시한 것은 `.claude/hooks/guard.mjs`가 강제한다.

---

## 1. 브랜치 종류

| 브랜치 | 역할 | 분기 원천 | 합치는 곳 |
|---|---|---|---|
| `main` | 배포(Railway) 기준 | - | - |
| `develop` | 기능 통합 | `main` | `main` (배포 PR) |
| `<type>/<기능명>` | 작업 브랜치 | `develop` | `develop` |

- **`main`·`develop`에는 직접 커밋하거나 푸시하지 않는다.** 반드시 PR로 합친다.
- 작은 기능 1개 = 작업 브랜치 1개 = PR 1개. 여러 기능을 한 브랜치에 섞지 않는다.

## 2. 작업 브랜치 이름

**`<type>/<기능명>`**, 기능명은 영어 소문자 kebab-case.

| type | 쓰는 경우 | 예 |
|---|---|---|
| `feat` | 새 기능 | `feat/menu-sold-out` |
| `fix` | 버그 수정 | `fix/auth-refresh` |
| `refactor` | 동작 변화 없는 구조 개선 | `refactor/session-service` |
| `docs` | 문서만 변경 | `docs/api-spec-auth` |
| `test` | 테스트만 추가·수정 | `test/customer-nearby` |
| `chore` | 설정·빌드·하네스 | `chore/harness-setup` |

## 3. 커밋 메시지

**`type(기능명):작업내용`**. type은 브랜치와 같은 목록을 쓴다.

```
feat(menus):품절 토글 API 추가
fix(auth):리프레시 토큰 재사용 시 401 반환
docs(api-spec):소셜 로그인 흐름 명시
```

- 기능명은 도메인(모듈) 이름: `auth`, `users`, `food-trucks`, `locations`, `menus`, `sessions`, `customer`, `notifications`, `database`, `seed`, `harness` 등
- 작업내용은 한국어로, 무엇을 왜 바꿨는지 짧게
- 커밋은 `/commit`으로 한다. 코드가 바뀐 커밋은 **lint·test를 통과해야** 만들어진다.

## 4. 흐름

```
develop ──┬──────────────────────────────── (merge) ──▶ develop ──(배포 PR)──▶ main
          └─ feat/menu-sold-out ─ 커밋들 ─ PR ─┘
```

1. 계획 모드에서 계획을 확정한다(CLAUDE.md 4번).
2. 최신 `develop`에서 작업 브랜치를 만든다.
   ```bash
   git switch develop && git pull
   git switch -c feat/menu-sold-out
   ```
3. 구현 에이전트가 구현하고, 검증 에이전트가 테스트·린트와 명세 대조로 검증한다.
4. `/commit`으로 커밋한다.
5. `/pr-merge`로 `develop` 대상 PR을 만들고, 평가 에이전트가 PASS를 줘야 Merge된다. 머지 후 작업 브랜치는 지운다.
6. 배포할 때는 `develop` → `main` PR을 같은 `/pr-merge` 절차로 합친다.

## 5. PR 규칙

- **작업 브랜치의 PR 대상은 `develop`만 허용한다.** `main` 대상 PR은 head가 `develop`일 때만 허용한다.
- **Merge 직전에 평가 에이전트의 PASS 판정이 있어야 한다**(`_workspace/evaluations/<sha>.json`).
- **Merge 명령에는 평가한 커밋을 고정한다**(`--match-head-commit <sha>`). 평가 뒤에 새 커밋이 들어오면 다시 평가한다.
- **Merge 방식은 merge commit(`--merge`)만 쓴다**(`--squash`/`--rebase` 금지).
- GitHub CI 체크(외부 앱 체크 포함) 결과는 Merge 판단에서 제외한다(CLAUDE.md 5번). 테스트·린트는 로컬에서 직접 돌린 결과로 본다.
- 작업 브랜치 PR은 머지 후 원격 작업 브랜치를 지운다(`--delete-branch`).
- **배포 PR(`develop` → `main`, head=`develop`)은 `--delete-branch` 없이 머지한다.** 붙이면 원격 `develop`이 지워진다.
- `gh api`(REST·GraphQL)로 PR을 직접 머지하지 않는다. 브랜치 전환(`git switch`/`git checkout`)과 커밋·푸시는 한 명령에 섞지 않는다.
