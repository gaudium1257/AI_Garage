import { useCallback, useEffect, useState } from 'react'
import type { BackupEntry, HistoryAction, HistoryEntry } from '../../shared/history'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { KIND_NAMES, formatTime } from './view'

const ACTIONS: Record<HistoryAction, string> = { enable: '켬', disable: '끔', install: '설치' }

interface Props {
  undo(entryId: string): Promise<void>
  attempt: Attempt
  refreshItems(): Promise<void>
}

export function HistoryScreen({ undo, attempt, refreshItems }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [restoring, setRestoring] = useState<BackupEntry | null>(null)

  const load = useCallback(
    () =>
      attempt(async () => {
        setEntries(await window.garage.listHistory())
        setBackups(await window.garage.listBackups())
      }),
    [attempt]
  )
  useEffect(() => void load(), [load])

  // 같은 항목은 최근 기록부터 되돌릴 수 있다.
  const latest = new Map<string, string>()
  for (const entry of entries ?? []) {
    if (entry.undoable && !entry.undoneAt && !latest.has(entry.itemId)) latest.set(entry.itemId, entry.id)
  }

  return (
    <main className="wide">
      <h2>기록</h2>
      {entries?.length === 0 && <p className="empty">아직 바꾼 것이 없습니다. 스위치를 누르면 여기에 기록됩니다.</p>}
      <ul className="records">
        {entries?.map((entry) => (
          <li key={entry.id}>
            <span>
              <b>{entry.name}</b> {KIND_NAMES[entry.kind]} {ACTIONS[entry.action]}
              <span className="dim block">{formatTime(entry.at)}</span>
            </span>
            {entry.undoneAt ? (
              <span className="dim">되돌림</span>
            ) : !entry.undoable ? null : latest.get(entry.itemId) === entry.id ? (
              <button className="act" onClick={() => void undo(entry.id).then(load)}>
                되돌리기
              </button>
            ) : (
              <span className="dim">나중에 또 바꿈</span>
            )}
          </li>
        ))}
      </ul>

      <h2>설정 파일 백업</h2>
      <p className="dim">Claude Code 설정 파일 전체를 그때로 되돌립니다. 최초 원본 1개와 최근 10개를 보관합니다.</p>
      {entries && backups.length === 0 && <p className="empty">아직 백업이 없습니다. 처음 바꿀 때 만들어집니다.</p>}
      <ul className="records">
        {backups.map((backup) => (
          <li key={backup.id}>
            <span>
              {formatTime(backup.savedAt)}
              {backup.original && <b> 최초 원본</b>}
            </span>
            <button className="act" onClick={() => setRestoring(backup)}>
              파일 전체 되돌리기
            </button>
          </li>
        ))}
      </ul>
      {restoring && (
        <Confirm
          title="설정 파일 전체를 되돌릴까요?"
          action="파일 전체 되돌리기"
          danger
          close={() => setRestoring(null)}
          confirm={() =>
            void attempt(async () => {
              await window.garage.restoreBackup(restoring.id)
              await refreshItems()
              return { text: '설정 파일을 되돌렸습니다. 새 세션부터 적용됩니다.' }
            }).then(load)
          }
        >
          <p>
            {formatTime(restoring.savedAt)} 상태로 돌아갑니다. 그 뒤에 Claude Code에서 바꾼 모델, 권한 같은 다른 설정도 함께
            사라집니다. 지금 상태는 백업에 남습니다.
          </p>
        </Confirm>
      )}
    </main>
  )
}
