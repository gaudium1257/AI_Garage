import type { ItemKind } from './items'

export type HistoryAction = 'enable' | 'disable' | 'install' | 'remove' | 'update' | 'restore' | 'inherit' | 'preset'

export interface HistoryEntry {
  id: string
  at: string
  itemId: string
  kind: ItemKind | 'preset' | 'cli'
  name: string
  action: HistoryAction
  /** 한 프로젝트에서만 바꿨으면 그 폴더 */
  project?: string
  /** 이 기록 하나만 되돌릴 수 있는지 */
  undoable: boolean
  /** 같은 항목을 나중에 또 바꿔서, 그것부터 되돌려야 하면 true */
  superseded: boolean
  /** 되돌렸으면 그 시각 */
  undoneAt?: string
}

export interface BackupEntry {
  id: string
  original: boolean
  savedAt: string
  /** Codex 설정 파일의 백업 */
  tool?: 'codex'
  /** 프로젝트 설정 파일의 백업이면 그 폴더 */
  project?: string
}
