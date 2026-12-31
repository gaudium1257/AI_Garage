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
  /** `disable` 중에서 다시 켤 때 로그인을 새로 해야 할 수 있는 MCP */
  mayNeedLogin: string[]
  /** 저장한 뒤에 생긴 것. 그대로 둔다. */
  added: string[]
  /** 저장했지만 지금 없는 것. 건너뛴다. */
  missing: string[]
}
