export type ItemKind = 'skill' | 'plugin' | 'mcp'

export interface Lock {
  reason: string
  /** 대신 바꿀 수 있는 곳 */
  where: string
}

export interface Item {
  /** 예: `skill:earshot`, `plugin:figma@claude-plugins-official` */
  id: string
  kind: ItemKind
  name: string
  /** 외부에서 받은 글. 화면에서는 글자로만 표시한다. */
  description: string
  enabled: boolean
  /** 있으면 스위치를 쓸 수 없다. */
  lock?: Lock
  /** 켜짐과 꺼짐만으로 표현되지 않는 상태나 읽지 못한 이유 */
  note?: string
  source?: string
  version?: string
  folder?: string
  /** 다른 곳에도 있는 같은 스킬이나 MCP의 id */
  sameAs?: string[]
  /** 껐다 켜면 로그인을 다시 해야 할 수 있는 MCP */
  mayNeedLogin?: boolean
  /** 플러그인에 들어 있는 항목이면 그 플러그인의 id */
  partOf?: string
}

export interface Inventory {
  items: Item[]
  /** 일부를 읽지 못해도 나머지는 보여 준다. */
  problems: { kind: ItemKind; message: string }[]
}
