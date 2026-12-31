import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Choice } from '../../shared/projects'
import type { Backups } from '../safety/backups'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { restoreEntry, setEntry, type EntryBefore } from './entries'

type Kind = 'skill' | 'plugin'
type Values = Record<string, 'on' | 'off'>

const SECTIONS = { skill: 'skillOverrides', plugin: 'enabledPlugins' } as const
const VALUES = { skill: { on: 'on', off: 'off' }, plugin: { on: true, off: false } } as const

/** 나만 쓰는 프로젝트 설정. Claude Code는 이 파일을 PC 전체 설정보다 우선한다. */
export const localSettings = (project: string): string => join(project, '.claude', 'settings.local.json')

/** 팀이 함께 쓰는 설정(`settings.json`)과 나만 쓰는 설정을 읽는다. */
export async function readProject(project: string): Promise<{ choices: Values; shared: Values }> {
  const [local, shared] = await Promise.all([
    readConfig(localSettings(project)),
    readConfig(join(project, '.claude', 'settings.json'))
  ])
  return { choices: valuesIn(local), shared: valuesIn(shared) }
}

function valuesIn(settings: JsonObject): Values {
  const result: Values = {}
  for (const kind of ['skill', 'plugin'] as const) {
    const entries = settings[SECTIONS[kind]]
    if (!isObject(entries)) continue
    // `name-only`처럼 일부만 켜진 값도 끈 것은 아니다.
    for (const [name, value] of Object.entries(entries)) {
      result[`${kind}:${name}`] = value === VALUES[kind].off ? 'off' : 'on'
    }
  }
  return result
}

/**
 * 공식 명령(`claude plugin enable --scope local`)은 이미 켜진 것을 '켜기'로 고정하지 못하고
 * 'PC 설정 따름'으로 돌리지도 못해서, 스킬과 플러그인 모두 설정 파일의 항목 하나를 바꾼다.
 */
export function setInProject(
  backups: Backups,
  project: string,
  kind: Kind,
  name: string,
  choice: Choice
): Promise<EntryBefore | null> {
  return setEntry(localSettings(project), backups, SECTIONS[kind], name, (now) => {
    const { on, off } = VALUES[kind]
    const current: Choice = now === undefined ? 'inherit' : now === off ? 'off' : 'on'
    if (current === choice) return null
    return { value: choice === 'inherit' ? undefined : choice === 'on' ? on : off }
  })
}

export const restoreInProject = (backups: Backups, project: string, kind: Kind, name: string, before: unknown) =>
  restoreEntry(localSettings(project), backups, SECTIONS[kind], name, before)

/** git 저장소인데 나만 쓰는 설정 파일이 제외되어 있지 않은지. git이 없거나 저장소가 아니면 false */
export function isExposed(project: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.fsmonitor=false', 'check-ignore', '-q', '.claude/settings.local.json'],
      { cwd: project, windowsHide: true, timeout: 5000 },
      (error) => resolve(error?.code === 1)
    )
  })
}
