export interface Preset {
  id: string
  name: string
  savedAt: string
  /** 켜짐으로 저장한 개수 */
  on: number
  off: number
}

/** 불러오면 일어날 일. 모두 화면에 보여 줄 이름이다. */
export interface PresetPreview {
  enable: string[]
  disable: string[]
  /** 저장한 뒤에 생긴 것. 그대로 둔다. */
  added: string[]
  /** 저장했지만 지금 없는 것. 건너뛴다. */
  missing: string[]
}
