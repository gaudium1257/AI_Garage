# AI Garage

Claude Code와 Codex의 스킬, 플러그인, MCP, 그리고 CLI를 한 화면에서 보고, 켜고 끄고, 설치하고 지우는 Windows 앱입니다. 개발 중입니다.

- **한눈에 보기**: PC에 설치된 것과 하는 일을 한국어로 보여 줍니다.
- **스위치로 켜고 끄기**: PC 전체나 프로젝트별로 정하고, 조합은 프리셋으로 저장합니다.
- **찾아서 설치하기**: 마켓플레이스와 깃허브에서 찾거나, 주소를 붙여 넣어 설치합니다.
- **되돌리기**: 바꾼 것은 기록에 남고, 설정 파일은 바꾸기 전에 백업합니다.

[내려받기](https://gaudium1257.github.io/AI_Garage/)에서 설치 파일을 받을 수 있습니다. 사용 방법은 [사용 설명서](docs/사용설명서.md)에 있습니다. 문제는 [여기](https://github.com/gaudium1257/AI_Garage/issues/new/choose)로 알려 주세요.

Anthropic이나 OpenAI가 만들거나 보증하는 앱이 아닙니다. Claude와 Claude Code는 Anthropic의, Codex는 OpenAI의 상표입니다.

## 필요한 것

- Windows 10 또는 11 (64비트)
- [Claude Code](https://code.claude.com/docs). 없으면 앱이 설치를 안내합니다.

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

기획과 결정은 [기획서](docs/기획서.md)에 있습니다.

## 후원

모든 기능이 무료입니다. 도움이 됐다면 [GitHub Sponsors](https://github.com/sponsors/gaudium1257)로 후원할 수 있습니다.

## 라이선스

[MIT](LICENSE)
