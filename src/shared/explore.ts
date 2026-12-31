import type { RepoInfo } from './install'

/** 찾은 것 가운데 앞쪽 일부. 설명은 외부에서 받은 글이라 화면에서는 글자로만 표시한다. */
export interface Found<T> {
  hits: T[]
  total: number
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
