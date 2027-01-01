import type { RepoInfo, Tool } from './install'

/** 찾은 것 가운데 앞쪽 일부. 설명은 외부에서 받은 글이라 화면에서는 글자로만 표시한다. */
export interface Found<T> {
  hits: T[]
  total: number
  /** 받은 것보다 더 있지만 몇 개인지는 모른다. */
  more?: boolean
}

export interface PluginHit {
  /** `이름@마켓플레이스` */
  id: string
  name: string
  description: string
  marketplace: string
  /** 설치 수를 모르면 없다. */
  installs?: number
  /** 내용이 있는 깃허브 저장소. `계정/저장소` */
  repo?: string
}

/** 스킬이 들어 있을 만한 깃허브 저장소. 실제로 있는지는 살펴볼 때 확인한다. */
export interface SkillHit extends RepoInfo {
  description: string
}

export interface McpHit {
  id: string
  title: string
  description: string
  /** 등록한 곳. 도메인이나 깃허브 계정을 뒤집어 적은 것으로, 레지스트리가 주인인지 확인한다. */
  owner: string
  /** 새로 쓰지 말라고 표시된 것 */
  deprecated: boolean
}

/** 설치할 때 사용자가 채울 칸 */
export interface McpField {
  key: string
  label: string
  description: string
  required: boolean
  /** 키나 비밀번호. 화면에서 가린다. */
  secret: boolean
  choices?: string[]
  value?: string
}

export interface McpOption {
  key: string
  kind: 'remote' | 'program'
  /** 연결할 주소나 실행할 명령. 채울 칸은 `<이름>`으로 적는다. */
  run: string
  fields: McpField[]
  /** 실행에 필요한데 이 PC에 없는 프로그램 */
  missing?: string
}

export interface McpPreview {
  id: string
  title: string
  description: string
  owner?: string
  source?: string
  /** 처음에 채워 둘 이름 */
  name: string
  options: McpOption[]
  warnings: string[]
}

export interface McpRequest {
  id: string
  option: string
  name: string
  values: Record<string, string>
  /** 추가할 도구. 없으면 Claude Code */
  tools?: Tool[]
}
