import type { ItemKind } from './items'

export type HistoryAction = 'enable' | 'disable' | 'install' | 'remove' | 'update' | 'restore'

export interface HistoryEntry {
  id: string
  at: string
  itemId: string
  kind: ItemKind
  name: string
  action: HistoryAction
  /** 이 기록 하나만 되돌릴 수 있는지 */
  undoable: boolean
  /** 되돌렸으면 그 시각 */
  undoneAt?: string
}

export interface BackupEntry {
  id: string
  original: boolean
  savedAt: string
}
