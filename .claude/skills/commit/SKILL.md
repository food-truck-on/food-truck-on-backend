---
name: commit
description: FoodTruck 백엔드 변경 사항을 테스트·린트로 검증한 뒤 커밋 컨벤션 `type(기능명):작업내용` 으로 커밋한다. 사용자가 /commit, "커밋해줘", "변경사항 저장", "커밋 다시" 라고 하거나 구현이 끝나 커밋 단계에 이르면 사용한다. 푸시·PR·Merge 는 하지 않는다(/pr-merge 사용).
---

# /commit

## 왜 이렇게 하나
커밋 직전에 `.claude/hooks/guard.mjs` 가 다음을 검사하고 하나라도 어기면 커밋을 막는다.
- 현재 브랜치가 `main`·`develop` 이 아니고, 이름이 `<type>/<kebab-case>` 이다(`docs/BRANCH_CONVENTION.md`)
- 메시지 첫 줄이 `type(기능명):작업내용` 이다
- `.env` 가 포함되지 않았다
- 코드(src/, test/, package*.json, tsconfig 등)가 바뀌었다면 `npm run typecheck`·`npm run lint`·`npm test`·`npm run test:e2e`(package.json 에 있는 것만)가 통과한다. 테스트 파일이 없어 `npm test` 가 실패해도 실패다 — 테스트를 써라
- 브랜치 전환(`git switch`/`git checkout`)과 커밋을 한 명령에 섞지 않았다

이 스킬은 훅에 막히기 전에 같은 조건을 맞춰 한 번에 통과시키는 절차다.

## 절차
1. **상태 확인**: `git branch --show-current`, `git status --short`, `git diff --stat`, `git diff --cached --stat`.
2. **브랜치 확인**: 현재 브랜치가 `main`·`develop` 이거나 이름이 컨벤션에 맞지 않으면 커밋하지 않는다.
   변경 내용에 맞는 이름(예: `feat/menu-sold-out`)을 정해 `git switch -c <이름>` 으로 작업 브랜치를 만든 뒤 진행한다. 미커밋 변경은 새 브랜치로 그대로 따라간다.
   브랜치 전환은 커밋과 **별도 명령**으로 실행한다(`git switch -c x && git commit ...` 은 훅이 막는다).
3. **스테이징 범위 결정**: 이번 작업과 관련된 파일만 `git add <경로>` 로 올린다.
   `git add .`/`-A` 는 쓰지 않는다 — 다른 작업의 미완성 파일이나 비밀 파일이 섞인다.
   `.env*`(단 `.env.example` 제외), `node_modules/`, `_workspace/`, `.claude/settings.local.json` 은 절대 올리지 않는다.
4. **테스트 & 린트 선실행**: 코드가 바뀌었다면 훅과 같은 명령을 먼저 돌려 실패를 고친다(package.json 에 있는 것만).
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run test:e2e   # 있으면
   ```
   package.json 이 아직 없으면 이 단계는 건너뛴다(훅도 건너뛴다).
5. **메시지 작성**: 첫 줄은 `type(기능명):작업내용`.
   - type: `feat`(새 기능), `fix`(버그), `refactor`, `docs`(문서만), `test`(테스트만), `chore`(설정·빌드·하네스)
   - 기능명: 도메인 이름 — `auth`, `users`, `food-trucks`, `locations`, `menus`, `sessions`, `customer`, `notifications`, `database`, `seed`, `harness` 등
   - 작업내용: 한국어로 무엇을 왜 바꿨는지 짧게. 예: `feat(menus):품절 토글 API 추가`
   - 본문이 필요하면 빈 줄 뒤에 쓰고, 마지막 줄에 시스템이 지정한 Co-Authored-By 트레일러를 붙인다.
6. **커밋**: heredoc 으로 메시지를 넘긴다.
   ```bash
   git commit -m "$(cat <<'EOF'
   feat(menus):품절 토글 API 추가

   Co-Authored-By: ...
   EOF
   )"
   ```
7. **훅에 막혔을 때**: stderr 의 `[guard]` 사유를 읽고 원인을 고친 뒤 새로 커밋한다.
   `--no-verify`, 훅 설정 수정 같은 우회는 하지 않는다.
8. **보고**: 브랜치, 커밋 해시, 메시지, 포함 파일 수, 테스트·린트 결과를 알린다. 다음 단계로 `/pr-merge` 를 안내한다.
