export interface TrashEntry {
  id: string
  kind: 'skill' | 'mcp'
  name: string
  deletedAt: string
  /** 업데이트하면서 남긴 이전 버전 */
  previousVersion: boolean
  tool?: 'codex'
}
