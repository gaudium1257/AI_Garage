import { join } from 'node:path'
import type { BackupEntry, HistoryEntry } from '../shared/history'
import type { Inventory } from '../shared/items'
import { History, publicEntry } from './history'
import type { Backups } from './safety/backups'
import { UnexpectedToolResult, type ToolModule } from './tool-module'

/** 화면의 요청을 받아 도구 모듈, 기록, 백업을 묶는 곳 */
export class Garage {
  private readonly history: History
  private queue: Promise<unknown> = Promise.resolve()
  private readOnlyReason: string | undefined
  private folders = new Map<string, string>()

  constructor(
    private readonly tool: ToolModule,
    private readonly backups: Backups,
    dataFolder: string
  ) {
    this.history = new History(join(dataFolder, 'history.json'))
  }

  list(): Promise<Inventory> {
    return this.inOrder(async () => {
      const inventory = await this.tool.list()
      this.folders = new Map(inventory.items.flatMap(({ id, folder }) => (folder ? [[id, folder]] : [])))
      return inventory
    })
  }

  /** 화면이 보낸 경로 대신, 마지막으로 보여 준 목록에 있는 폴더만 알려 준다. */
  folderOf(itemId: string): string | undefined {
    return this.folders.get(itemId)
  }

  /** 이미 원하는 상태면 null */
  setEnabled(itemId: string, enabled: boolean): Promise<HistoryEntry | null> {
    return this.write(async () => {
      const applied = await this.tool.setEnabled(itemId, enabled)
      if (!applied) return null
      try {
        return await this.history.add({ itemId, enabled, ...applied })
      } catch (error) {
        // 기록이 없으면 되돌릴 수 없으므로 바꾸지 않은 것으로 한다.
        await this.tool.restore(itemId, applied.before)
        throw error
      }
    })
  }

  /** 바꾼 항목 하나만 원래 값으로 돌린다. */
  undo(entryId: string): Promise<void> {
    return this.write(async () => {
      const entries = await this.history.all()
      const index = entries.findIndex((entry) => entry.id === entryId)
      const entry = entries[index]
      if (!entry) throw new Error('기록을 찾지 못했습니다.')
      if (entry.undoneAt) throw new Error('이미 되돌린 기록입니다.')
      // 같은 항목을 그 뒤에 또 바꿨다면, 오래된 기록으로 최근 선택을 덮어쓰지 않는다.
      if (entries.slice(0, index).some((later) => later.itemId === entry.itemId && !later.undoneAt)) {
        throw new Error('이 항목을 나중에 또 바꿨습니다. 최근 기록부터 되돌리세요.')
      }
      await this.tool.restore(entry.itemId, entry.before)
      await this.history.markUndone(entryId)
    })
  }

  listHistory(): Promise<HistoryEntry[]> {
    return this.inOrder(async () => (await this.history.all()).map(publicEntry))
  }

  listBackups(): Promise<BackupEntry[]> {
    return this.inOrder(() => this.backups.list(this.tool.settingsFile))
  }

  /** 설정 파일 전체를 되돌린다. 이후의 다른 변경도 사라진다. */
  restoreBackup(backupId: string): Promise<void> {
    return this.write(() => this.backups.restore(this.tool.settingsFile, backupId))
  }

  private write<T>(work: () => Promise<T>): Promise<T> {
    return this.inOrder(async () => {
      if (this.readOnlyReason) throw new Error(`${this.readOnlyReason} 안전을 위해 지금은 보기만 할 수 있습니다.`)
      try {
        return await work()
      } catch (error) {
        if (error instanceof UnexpectedToolResult) this.readOnlyReason = error.message
        throw error
      }
    })
  }

  /** 스위치를 빠르게 여러 번 눌러도 하나씩 차례로 처리한다. */
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }
}
