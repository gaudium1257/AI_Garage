import type { Inventory } from '../shared/items'

/** AI 도구마다 하나씩 만드는 모듈의 공통 틀. 화면과 백업은 이 틀만 안다. */
export interface ToolModule {
  list(): Promise<Inventory>
}
