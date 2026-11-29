# 새벽이슬 출석관리 작업 안내

React + Vite + Supabase. 배포·유지보수 설명은 `DEPLOYMENT.md`, `배포방법.md`, `유지보수_가이드.md`에 있다.

## 배포

- **main에 push(merge)되면 자동 배포된다.** `.github/workflows/deploy-pages.yml`이 `npm run check` 후
  GitHub Pages에 올린다. 주소: https://changhyun-leek.github.io/crew-attendance/
- 휴대폰·클라우드 세션에서는 브랜치에 커밋하고 PR을 만든 뒤 merge한다.
- Supabase Edge Function(`supabase/`)과 DB 변경은 자동 배포에 들어 있지 않다. 따로 배포해야 하며
  관리자 우회 PIN(MASTER_PIN) 같은 비밀값은 Supabase Secrets에만 둔다.

## 지킬 것

- 참여자 실명·연락처를 코드·테스트·커밋에 넣지 않는다. 이 저장소는 public이다.
- 검증: `npm run check`
