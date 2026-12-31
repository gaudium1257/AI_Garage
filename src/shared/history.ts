import type { ItemKind } from './items'

export interface HistoryEntry {
  id: string
  at: string
  itemId: string
  kind: ItemKind
  name: string
  enabled: boolean
  /** 되돌렸으면 그 시각 */
  undoneAt?: string
}

export interface BackupEntry {
  id: string
  original: boolean
  savedAt: string
}
