export interface RepoInfo {
  owner: string
  repo: string
  url: string
  stars: number
  updatedAt: string
  license?: string
}

export interface InstallChoice {
  key: string
  kind: 'skill' | 'plugin'
  name: string
  description: string
}

/** 주소의 내용을 임시 폴더에 받아 본 결과. 아직 아무것도 설치하지 않았다. */
export interface Inspection {
  token: string
  /** 깃허브에서 정보를 받지 못했으면 없다. */
  repo?: RepoInfo
  choices: InstallChoice[]
  /** 바로 살펴볼 항목의 `key` */
  pick?: string
  /** 찾던 것과 다를 때 알려 줄 말 */
  note?: string
}

export interface Risk {
  label: string
  names: string[]
  /** `names`의 순서대로, 그 명령이나 파일의 내용. 보여 줄 수 없으면 null */
  texts?: (string | null)[]
  /** 사용자가 시키지 않아도 실행되는 것 */
  auto?: true
}

export type Tool = 'claude' | 'codex'

/** Codex에서 쓸 수 있을지 추정한 결과 */
export interface CodexFit {
  /** false면 Codex가 읽지 못한다. */
  usable: boolean
  /** 일부가 안 될 수 있는 이유 */
  reasons: string[]
}

export interface InstallPreview {
  choice: InstallChoice
  files: number
  bytes: number
  risks: Risk[]
  /** 스킬 파일의 내용으로 추정한 것 중 이 PC에 없는 것 */
  missing: string[]
  warnings: string[]
  /** 있으면 설치할 수 없다. */
  conflict?: string
  /** Codex에도 설치할 수 있는 스킬이면 있다. */
  codex?: CodexFit & { conflict?: string }
}

export type InstallResult =
  | { status: 'installed'; name: string }
  /** 설치하려면 이 명령을 실행해야 한다. 사용자가 허락하면 `approval`을 넘겨 다시 요청한다. */
  | { status: 'needs-approval'; command: string; approval: string }
