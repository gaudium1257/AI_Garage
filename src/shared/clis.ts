export type Manager = 'winget' | 'npm'

export interface Package {
  manager: Manager
  id: string
}

/** 터미널에서 명령어로 쓰는 프로그램 */
export interface Cli {
  command: string
  /** 이것이 있으면 클로드가 할 수 있는 일 */
  about: string
  group: 'main' | 'used'
  installed: boolean
  version?: string
  path?: string
  /** 설치되어 있으면 설치한 방법, 아니면 설치할 방법 */
  package?: Package
  /** `winget`이나 `npm`으로 설치해서 앱이 관리할 수 있는지 */
  managed: boolean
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
