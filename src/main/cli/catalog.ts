import type { Package } from '../../shared/clis'

export interface KnownCli {
  command: string
  about: string
  /** 함께 설치되는 명령. 이것이 필요하면 `command`가 필요한 것으로 본다. */
  also?: string[]
  /** 앞의 것부터 설치 방법으로 쓴다. */
  packages: Package[]
  /** 버전마다 패키지 이름이 다른 것을 찾는 규칙 */
  installedAs?: RegExp
  main?: boolean
  /** 버전을 묻는 인자. null이면 묻지 않는다. 답이 패키지의 버전과 다른 것도 묻지 않는다. */
  version?: string | null
}

const winget = (id: string): Package => ({ manager: 'winget', id })
const npm = (id: string): Package => ({ manager: 'npm', id })

/** 주요 개발 도구와, 스킬이 흔히 쓰는 프로그램 */
export const KNOWN: KnownCli[] = [
  { command: 'claude', about: 'Claude Code 자체. AI Garage도 이것으로 설정을 바꿈', packages: [winget('Anthropic.ClaudeCode'), npm('@anthropic-ai/claude-code')], main: true },
  { command: 'git', about: '코드의 변경 기록을 남기고 되돌리기', packages: [winget('Git.Git')], main: true },
  { command: 'gh', about: '깃허브 PR 만들기와 머지, 이슈 관리', packages: [winget('GitHub.cli')], main: true },
  { command: 'node', about: 'JavaScript 프로그램과 npm 패키지 실행', also: ['npm', 'npx'], packages: [winget('OpenJS.NodeJS.LTS')], installedAs: /^OpenJS\.NodeJS(\.|$)/, main: true },
  { command: 'python', about: 'Python 스크립트로 자료 처리와 문서 만들기', also: ['python3', 'pip'], packages: [winget('Python.Python.3.14')], installedAs: /^Python\.Python\.3\.\d+$/, main: true },
  { command: 'ffmpeg', about: '영상과 소리를 자르고 바꾸고 합치기', also: ['ffprobe'], packages: [winget('Gyan.FFmpeg')], installedAs: /^Gyan\.FFmpeg(\.|$)/, main: true, version: '-version' },
  { command: 'vercel', about: '웹사이트를 Vercel에 배포', packages: [npm('vercel')], main: true },
  { command: 'codex', about: 'OpenAI의 Codex에 작업 맡기기', packages: [winget('OpenAI.Codex'), npm('@openai/codex')], main: true },
  { command: 'pnpm', about: 'pnpm으로 만든 JavaScript 프로젝트 다루기', packages: [winget('pnpm.pnpm'), npm('pnpm')] },
  { command: 'bun', about: 'JavaScript 프로그램을 Bun으로 실행', packages: [winget('Oven-sh.Bun'), npm('bun')] },
  { command: 'deno', about: 'JavaScript 프로그램을 Deno로 실행', packages: [winget('DenoLand.Deno'), npm('deno')] },
  { command: 'uv', about: 'Python 패키지를 빠르게 설치하고 실행', also: ['uvx'], packages: [winget('astral-sh.uv')] },
  { command: 'magick', about: '이미지의 크기, 형식, 색 바꾸기', packages: [winget('ImageMagick.ImageMagick')] },
  { command: 'pandoc', about: 'Word, PDF, Markdown 문서를 서로 바꾸기', packages: [winget('JohnMacFarlane.Pandoc')] },
  { command: 'soffice', about: 'Office 문서를 LibreOffice로 열고 PDF로 바꾸기', packages: [winget('TheDocumentFoundation.LibreOffice')], version: null },
  { command: 'docker', about: '프로그램을 분리된 환경(컨테이너)에서 실행', packages: [winget('Docker.DockerDesktop')], version: null },
  { command: 'yt-dlp', about: '인터넷 영상과 자막 내려받기', packages: [winget('yt-dlp.yt-dlp')] },
  { command: 'jq', about: 'JSON 자료에서 필요한 값 뽑기', packages: [winget('jqlang.jq')] },
  { command: 'curl', about: '인터넷 주소로 요청 보내기. Windows에 들어 있음', packages: [] },
  { command: 'go', about: 'Go 프로그램 만들고 실행', packages: [winget('GoLang.Go')], version: 'version' },
  { command: 'cargo', about: 'Rust 프로그램 만들고 실행', packages: [winget('Rustlang.Rustup')], installedAs: /^Rustlang\./, version: null },
  { command: 'java', about: 'Java 프로그램 실행', packages: [winget('EclipseAdoptium.Temurin.25.JDK')], installedAs: /^(EclipseAdoptium\.Temurin|Microsoft\.OpenJDK|Oracle\.JDK)\./, version: '-version' },
  { command: 'dotnet', about: '.NET 프로그램 만들고 실행', packages: [winget('Microsoft.DotNet.SDK.10')], installedAs: /^Microsoft\.DotNet\.SDK\./ }
]

const BY_NAME = new Map(KNOWN.flatMap((one) => [one.command, ...(one.also ?? [])].map((name) => [name, one] as const)))

export const knownCli = (name: string): KnownCli | undefined => BY_NAME.get(name)

/** `npx`처럼 다른 것과 함께 설치되는 명령이면 그 이름 */
export const mainName = (name: string): string => BY_NAME.get(name)?.command ?? name

export const KNOWN_NAMES = [...BY_NAME.keys()]
