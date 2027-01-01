import { useCallback, useEffect, useState } from 'react'
import type { BackupEntry, HistoryAction, HistoryEntry } from '../../shared/history'
import { isCodex } from '../../shared/items'
import type { TrashEntry } from '../../shared/trash'
import type { Attempt } from './App'
import { Confirm } from './Confirm'
import { KIND_NAMES, KIND_OBJECTS, folderName, formatClock, formatDate, formatTime } from './view'

const ACTIONS: Record<HistoryAction, string> = { enable: '켬', disable: '끔', install: '설치', remove: '삭제', update: '업데이트', restore: '복구', inherit: 'PC 설정 따름으로 바꿈', preset: '프리셋 불러옴' }

/** 더한 것과 없앤 것은 색으로도 구별한다. */
const DID: Partial<Record<HistoryAction, string>> = { install: 'gained', restore: 'gained', remove: 'lost' }

interface Props {
  undo(entryId: string): Promise<void>
  attempt: Attempt
  refreshItems(): Promise<void>
}

export function HistoryScreen({ undo, attempt, refreshItems }: Props) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [backups, setBackups] = useState<BackupEntry[]>([])
  const [trash, setTrash] = useState<TrashEntry[]>([])
  const [erasing, setErasing] = useState<TrashEntry[] | null>(null)
  const [restoring, setRestoring] = useState<BackupEntry | null>(null)

  const load = useCallback(
    () =>
      attempt(async () => {
        setEntries(await window.garage.listHistory())
        setTrash(await window.garage.listTrash())
        setBackups(await window.garage.listBackups())
      }),
    [attempt]
  )
  useEffect(() => void load(), [load])

  const restoreTrash = (entry: TrashEntry) =>
    attempt(async () => {
      await window.garage.restoreTrash(entry.id)
      await refreshItems()
      return { text: `${entry.name} ${KIND_OBJECTS[entry.kind]} 복구했습니다. 새 세션부터 적용됩니다.` }
    }).then(load)

  const days = Object.entries(Object.groupBy(entries ?? [], (entry) => formatDate(entry.at))).map(([day, ofDay]) => [day, ofDay ?? []] as const)

  return (
    <main className="wide">
      <h2>기록</h2>
      {entries?.length === 0 && <p className="empty">아직 바꾼 것이 없습니다. 스위치를 누르면 여기에 기록됩니다.</p>}
      {days.map(([day, ofDay]) => (
        <section key={day}>
          <h3>{day}</h3>
          <ul className="records">
            {ofDay.map((entry) => (
              <li key={entry.id}>
                <span>
                  <b>{entry.name}</b> {isCodex(entry.itemId) && 'Codex '}{entry.kind === 'cli' ? 'CLI' : entry.kind !== 'preset' && KIND_NAMES[entry.kind]} <span className={DID[entry.action]}>{ACTIONS[entry.action]}</span>
                  <span className="dim block">
                    {formatClock(entry.at)}
                    {entry.project && `, ${folderName(entry.project)} 프로젝트에서만`}
                  </span>
                </span>
                {entry.undoneAt ? (
                  <span className="dim">되돌림</span>
                ) : !entry.undoable ? null : !entry.superseded ? (
                  <button className="act" onClick={() => void undo(entry.id).then(load)}>
                    되돌리기
                  </button>
                ) : (
                  <span className="dim">나중에 또 바꿈</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <h2>휴지통</h2>
      <p className="dim">삭제한 스킬과 MCP가 들어 있습니다. 직접 비우기 전에는 지워지지 않습니다.</p>
      {entries && trash.length === 0 && <p className="empty">휴지통이 비어 있습니다.</p>}
      <ul className="records">
        {trash.map((entry) => (
          <li key={entry.id}>
            <span>
              <b>{entry.name}</b> {entry.tool && 'Codex '}{KIND_NAMES[entry.kind]} {entry.previousVersion && '이전 버전'}
              <span className="dim block">{formatTime(entry.deletedAt)}</span>
            </span>
            <span className="buttons">
              <button className="act" onClick={() => void restoreTrash(entry)}>
                복구
              </button>
              <button className="act danger" onClick={() => setErasing([entry])}>
                완전히 삭제
              </button>
            </span>
          </li>
        ))}
      </ul>
      {trash.length > 1 && (
        <button className="act danger" onClick={() => setErasing(trash)}>
          휴지통 비우기
        </button>
      )}

      <h2>설정 파일 백업</h2>
      <p className="dim">Claude Code나 Codex의 설정 파일 전체를 그때로 되돌립니다. 최초 원본 1개와 최근 10개를 보관합니다.</p>
      {entries && backups.length === 0 && <p className="empty">아직 백업이 없습니다. 처음 바꿀 때 만들어집니다.</p>}
      <ul className="records">
        {backups.map((backup) => (
          <li key={`${backup.project ?? backup.tool ?? ''} ${backup.id}`}>
            <span>
              {formatTime(backup.savedAt)}
              {backup.original && <b> 최초 원본</b>}
              <span className="dim block">{backup.project ? `${folderName(backup.project)} 프로젝트` : `${backup.tool ? 'Codex' : 'Claude Code'}, PC 전체`}</span>
            </span>
            <button className="act" onClick={() => setRestoring(backup)}>
              파일 전체 되돌리기
            </button>
          </li>
        ))}
      </ul>
      {erasing && (
        <Confirm
          title={erasing.length === 1 ? `${erasing[0]!.name} ${KIND_OBJECTS[erasing[0]!.kind]} 완전히 삭제할까요?` : `휴지통의 ${erasing.length}개를 모두 삭제할까요?`}
          action="완전히 삭제"
          danger
          close={() => setErasing(null)}
          confirm={() =>
            void attempt(async () => {
              await window.garage.eraseTrash(erasing.map((entry) => entry.id))
              return { text: '완전히 삭제했습니다.' }
            }).then(load)
          }
        >
          <p>보관한 파일과 설정이 지워지고 되돌릴 수 없습니다.</p>
        </Confirm>
      )}
      {restoring && (
        <Confirm
          title="설정 파일 전체를 되돌릴까요?"
          action="파일 전체 되돌리기"
          danger
          close={() => setRestoring(null)}
          confirm={() =>
            void attempt(async () => {
              await window.garage.restoreBackup(restoring.id, restoring.project, restoring.tool)
              await refreshItems()
              return { text: '설정 파일을 되돌렸습니다. 새 세션부터 적용됩니다.' }
            }).then(load)
          }
        >
          <p>
            {restoring.project ? `${folderName(restoring.project)} 프로젝트의 ` : restoring.tool ? 'Codex ' : 'PC 전체 '}설정이 {formatTime(restoring.savedAt)} 상태로 돌아갑니다. 그 뒤에 {restoring.tool ? 'Codex' : 'Claude Code'}에서 바꾼 모델, 권한 같은 다른 설정도 함께
            사라집니다. 지금 상태는 백업에 남습니다.
          </p>
        </Confirm>
      )}
    </main>
  )
}
