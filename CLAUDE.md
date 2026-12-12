# CLAUDE.md - 푸드트럭 앱(백엔드)

## 1. 프로젝트 개요

푸드트럭 사장님들이 이용하는 서비스인 푸드트럭-온 서비스의 서버단이다.

## 2. 기술 스택

- Framework : Nest.js
- Language : Typescript
- API Visualization : Swagger
- Database : Supabase
- Test : Vitest

## 3. 명령어

- 로컬 서버 실행 : npm run start:dev
- 서버 파일 빌드 : npm run build
- 종단 테스트 : npm run test:e2e
- 단위 테스트 : npm run test
- 린트 검증 : npm run lint
- 타입 검사 : npm run typecheck
- 부하테스트 : npm run load:tokens (사장님 토큰 발급), npm run load:smoke (손님 흐름 smoke). 나머지 프로필·시나리오는 docs/LOAD_TEST.md

## 4. 규칙

- 반드시 작은 기능마다 `docs/BRANCH_CONVENTION.md`을 브랜치 전략으로 하여 브랜치를 파서 구현한다.
- 반드시 계획 모드로 변환 후, 계획이 확정되면 구현한다.
- 사용자에게 하는 설명·보고·질문, 계획 문서, PR 본문·코멘트는 모두 한국어로 작성한다. (코드 식별자·명령어·에러 코드는 원문 그대로 둔다)

## 5. Skills

- /commit : 테스트 & 린트를 통해 검증 후 이상이 없어야 커밋한다. (훅도 구현)
- /pr-merge : PR 후 테스트 & 린트 통해 검증 후 Evaluation Agents 통해 평가 후 develop으로 MERGE 한다. (훅도 구현)
- 훅 : `.claude/hooks/guard.mjs` (설정 `.claude/settings.json`). 보호 브랜치(main·develop) 직접 커밋·푸시, 컨벤션 위반, `.env` 커밋, 테스트·린트 실패, 평가 PASS 없는 Merge 를 막는다. (단, MERGE할 때 CI 여부는 평가에서 제외한다.)

## 6. Multi Agents

- 구현 에이전트 : `implementer` (`.claude/agents/implementer.md`)
- 검증 에이전트 : `verifier` (`.claude/agents/verifier.md`) — 테스트·린트 실행, diff 를 명세와 대조. 읽기 전용
- 평가 에이전트 : `evaluator` (`.claude/agents/evaluator.md`) — Merge 직전 채점, `_workspace/evaluations/<sha>.json` 에 PASS/FAIL 기록
- 작업 흐름 : 계획 모드에서 계획 확정 → 작업 브랜치 생성 → implementer 구현 → verifier 검증 → /commit → /pr-merge (verifier 재검증 → evaluator 평가) → MERGE

## 7. docs

- ERD : docs/ERD.md (supabase/migrations 기준)
- API_SPEC : docs/API_SPEC.md
- BRANCH_CONVENTION : docs/BRANCH_CONVENTION.md
- SEED : docs/SEED.md (초반에 비어 있는 DB를 채우는 시드 데이터 규칙. 시드 관련 작업은 이 문서를 따른다)
- DB 마이그레이션 : supabase/migrations/ (Supabase SQL 편집기 또는 supabase db push 로 적용)
- LOAD_TEST : docs/LOAD_TEST.md (k6 부하테스트 준비·실행·합격 기준. 스테이징에서만 실행한다)



&nbsp;