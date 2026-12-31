# AI Garage

Claude Code의 스킬, 플러그인, MCP, CLI를 한 화면에서 관리하는 Windows 앱입니다. 개발 중입니다.

- 기획서: [docs/기획서.md](docs/기획서.md)

## 개발

Node.js 24 이상이 필요합니다.

| 명령 | 하는 일 |
|---|---|
| `npm install` | 필요한 패키지 설치 |
| `npm run dev` | 개발 모드로 앱 실행 |
| `npm test` | 테스트 |
| `npm run test:claude` | 설치된 Claude Code로 실제 동작 확인. 임시 설정 폴더를 쓰고 로그인이나 사용량이 들지 않음 |
| `npm run typecheck` | 타입 검사 |
| `npm run dist` | Windows 설치 파일 만들기 |
