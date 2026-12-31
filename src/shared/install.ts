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
  repo: RepoInfo
  choices: InstallChoice[]
}

export interface Risk {
  label: string
  names: string[]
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
}

export type InstallResult =
  | { status: 'installed'; name: string }
  /** 설치하려면 이 명령을 실행해야 한다. 사용자가 허락하면 `approval`을 넘겨 다시 요청한다. */
  | { status: 'needs-approval'; command: string; approval: string }
