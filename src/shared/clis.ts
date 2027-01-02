export type Manager = 'winget' | 'npm'

export interface Package {
  manager: Manager
  id: string
}

export type CliAction = 'install' | 'remove' | 'update'

/** 업데이트를 막고 있는 프로그램 */
export interface Running {
  id: number
  name: string
  /** 시작한 때. 번호가 다시 쓰여도 구분한다. */
  started: string
  /** 그것을 실행한 프로그램. 모르면 비어 있다. */
  from?: string
}
export const runningKey = ({ id, started }: Running): string => `${id}:${started}`

/** 실행할 명령의 인자. 확인 화면에 보여 주는 것과 실제로 실행하는 것이 같도록 한곳에서 만든다. */
export function argumentsOf(action: CliAction, { manager, id }: Package): string[] {
  if (manager === 'npm') return action === 'remove' ? ['uninstall', '--global', id] : ['install', '--global', action === 'update' ? `${id}@latest` : id]
  const command = { install: 'install', remove: 'uninstall', update: 'upgrade' }[action]
  const agree = action === 'remove' ? [] : ['--accept-package-agreements']
  return [command, '--id', id, '--exact', '--source', 'winget', '--accept-source-agreements', ...agree, '--disable-interactivity']
}

/** 터미널에서 명령어로 쓰는 프로그램 */
export interface Cli {
  command: string
  /** 이것이 있으면 클로드가 할 수 있는 일 */
  about: string
  group: 'main' | 'used' | 'added'
  installed: boolean
  version?: string
  path?: string
  /** 설치되어 있으면 설치한 방법, 아니면 설치할 방법 */
  package?: Package
  /** `winget`이나 `npm`으로 설치해서 앱이 관리할 수 있는지 */
  managed: boolean
  /** 새 버전이 있으면 그 버전 */
  latest?: string
}

export interface Need {
  /** 프로그램 이름 */
  name: string
  kind: 'cli' | 'mcp'
  missing: boolean
  /** 추정이 아니라 사용자가 더한 것 */
  added: boolean
}

export interface CliReport {
  clis: Cli[]
  /** 스킬의 id마다 필요한 것 */
  needs: Record<string, Need[]>
  problems: string[]
  /** `winget`과 `npm`까지 확인했는지. 아니면 `package`와 `managed`를 믿을 수 없다. */
  complete: boolean
}
