# AI Garage 작업 규칙

기획의 기준은 `docs/기획서.md`입니다. 화면 문구와 문서는 한국어로 씁니다.

## 구조
- `src/main`: 본체. 파일과 명령은 여기서만 다룸
- `src/preload`: 화면에 정해 둔 요청만 전달
- `src/renderer`: 화면
- `src/shared`: 양쪽이 함께 쓰는 타입
- `site`: 내려받기 사이트. main에 합치면 GitHub Pages에 올라감. 내려받기 주소가 설치 파일 이름(`AI-Garage-Setup.exe`)에 묶여 있음
- 공개할 때: CI가 만든 `AI-Garage-Setup.exe`, `AI-Garage-Setup.exe.blockmap`, `latest.yml`을 한 릴리스에 함께 올린다. `latest.yml`이 없으면 이미 설치한 앱이 새 버전을 찾지 못한다

## 지킬 것
- 공식 `claude` 명령이 있으면 설정 파일을 직접 고치지 않는다.
- 설정 파일은 `src/main/safety`의 안전한 쓰기로만 고친다. 직접 `writeFile` 하지 않는다.
- `~/.claude.json`은 읽기만 한다.
- 테스트는 임시 폴더의 가짜 설정으로만 한다. 실제 `~/.claude`를 건드리지 않는다.
- 개인 경로, 계정, 프로젝트 이름, 키를 코드와 테스트에 넣지 않는다.
- MCP의 `env`와 `headers` 값은 화면과 기록으로 보내지 않는다.
- 외부에서 받은 설명은 글자로만 표시한다. `dangerouslySetInnerHTML`을 쓰지 않는다.

## 확인된 동작 (Claude Code 2.1.346)
- `skillOverrides`의 키는 스킬 폴더 이름이다. `SKILL.md`의 `name`을 쓰면 무시된다.
- `CLAUDE_CONFIG_DIR`을 지정하면 `.claude.json`도 그 폴더 안에 생긴다.
- 이미 꺼진 플러그인을 끄면 종료 코드는 1이고 `alreadyInGoalState: true`가 온다. 실패가 아니다.
- 설치되지 않은 플러그인을 꺼도 같은 응답이 온다. 먼저 목록에 있는지 확인한다.
- 플러그인 버전은 `plugin.json`의 `version`, 마켓플레이스 목록의 `version`, 최신 커밋 앞 12자리 순서로 정해진다.
- `--tools ""`와 `--safe-mode`로 실행하면 도구, 스킬, MCP가 모두 비어 있다. 외부 글을 넣어 물을 때는 `askClaude`만 쓴다.
- 프로젝트의 `.claude/settings.local.json`이 PC 전체 설정보다 우선한다. PC에서 끈 스킬도 `"on"`으로 켤 수 있다.
- Windows에서는 세션을 연 폴더의 파일만 읽는다. git 저장소의 하위 폴더에서 열면 저장소 맨 위의 파일은 적용되지 않는다.
- `claude plugin enable --scope local`은 이미 켜진 것을 고정하지 못하고, 항목을 지우는 명령도 없다. 그래서 프로젝트 설정은 안전한 쓰기로 고친다.
- `claude mcp add-json <이름> - --scope user`는 설정을 표준 입력으로 받는다(2.1.327부터). Claude Code 세션 안에서는 거절되므로 `test/mcp.claude.ts`는 일반 터미널에서 실행한다. 이 제한을 피해 가지 않는다.
- `add-json`은 모르는 항목(`cwd` 등)을 말없이 버린다. 그래서 그런 MCP는 끄지 못하게 잠근다.
- 프로젝트의 `.mcp.json`에 있는 MCP는 `.claude/settings.local.json`의 `disabledMcpjsonServers`에 이름을 넣으면 꺼진다.
- `claude plugin list --available --json`에 나와도 받아 둔 `marketplace.json`에 없으면 이름으로 설치할 수 없다(`not_found`). 양쪽에 있으면 `marketplace.json`에 적힌 커밋이 설치된다.

## 확인된 동작 (Codex 0.180.0)
- 읽고 바꾸는 일은 모두 `codex app-server`로 한다. `config.toml`을 직접 고치지 않는다. 주석과 순서가 그대로 남는다.
- 오류 글에 설정 파일의 내용이 섞일 수 있어 화면과 기록에 옮기지 않는다.
- `skills/list`의 위치는 링크를 따라간 원본이다. 개인 스킬 폴더 밖이면 삭제하지 않는다.
- 개인 스킬 폴더(`~/.agents/skills`)는 `USERPROFILE`이나 `HOME`을 바꿔도 실제 사용자 폴더에서 찾는다. 시험할 때는 `CODEX_HOME`의 `skills`를 쓴다.
- `config/read`의 `config`에는 기본값이 섞여 있다. 적힌 그대로는 `layers`의 `user`에 있다.
- 값에 `null`을 쓰면 항목이 지워진다. MCP 항목을 지우면 그 위의 주석도 함께 지워진다.

## 확인된 동작 (winget 1.30, npm 11)
- `winget`의 출력은 Windows 언어마다 다르고 JSON이 없다. 제목을 읽지 말고 패키지 이름과 버전의 모양으로 찾는다. `list --source winget`은 약 5초 걸린다.
- `winget`은 여러 개를 함께 실행해도 된다. 내려받기는 함께 하고 설치는 잠금으로 차례를 지킨다(소스의 `CrossProcessInstallLock`). npm에는 이런 잠금이 없어 `Clis`가 한 줄로 세운다.
- git은 `usr\bin\msys-2.0.dll` 같은 파일을 쓰는 프로그램이 하나라도 있으면 조용한 설치를 취소한다. 클로드가 명령을 실행하려고 띄운 `bash`도 막는다. `in-use.ts`가 찾고, 사용자가 확인한 것만 닫는다.
- `npm ls -g --json`은 관계없는 문제로도 1로 끝난다. 읽을 수 있으면 쓴다.
- Python이 없어도 Windows가 스토어를 여는 가짜 `python.exe`를 넣어 둔다. `findOnPath`가 건너뛴다.
- npm이 설치 스크립트를 막으면 `claude.exe` 자리에 글자로 된 안내문만 남고 모든 명령이 실패한다. 파일이 있는지만 보지 말고 `MZ`로 시작하는지 본다.
- `npm outdated -g`는 nvm처럼 설치 폴더가 링크면 새 버전이 있어도 빈 답을 준다. 최신 버전은 npm 저장소에 직접 묻는다.
