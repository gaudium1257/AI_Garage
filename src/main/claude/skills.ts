import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Item } from '../../shared/items'
import { errorCode } from '../safety/atomic-write'
import type { Backups } from '../safety/backups'
import { editConfig, isObject, readConfig, type JsonObject } from '../safety/config-file'
import type { Applied } from '../tool-module'
import type { ClaudePaths } from './paths'
import { readSkillsIn, type SkillFile } from './skill-files'

/** claude.ai 계정에서 내려받은 스킬이 들어가는 예약된 폴더 */
const SYNCED = 'synced'

const PARTIAL: Record<string, string> = {
  'name-only': '클로드에게 이름만 보이는 상태입니다.',
  'user-invocable-only': '클로드가 스스로 쓰지 못하고, 직접 불러야 쓰이는 상태입니다.'
}

export async function listSkills(paths: ClaudePaths): Promise<Item[]> {
  const settings = await readConfig(paths.settings)
  const overrides = isObject(settings['skillOverrides']) ? settings['skillOverrides'] : {}
  const stateOf = (name: string) => (Object.hasOwn(overrides, name) ? overrides[name] : 'on')

  const personal = (await readSkillsIn(paths.skills))
    .filter((skill) => skill.name.toLowerCase() !== SYNCED)
    .map((skill): Item => {
      const state = stateOf(skill.name)
      return {
        ...common(skill),
        id: `skill:${skill.name}`,
        enabled: state !== 'off',
        note: skill.problem ?? PARTIAL[String(state)]
      }
    })
  const synced = (await syncedSkills(join(paths.skills, SYNCED))).map(
    (skill): Item => ({
      ...common(skill),
      id: `skill:${SYNCED}/${skill.name}`,
      enabled: true,
      source: 'claude.ai 계정',
      note: skill.problem,
      lock: { reason: 'claude.ai 계정에서 동기화된 스킬입니다.', where: 'claude.ai의 스킬 설정' }
    })
  )
  return [...personal, ...synced]
}

const common = (skill: SkillFile) => ({
  kind: 'skill' as const,
  name: skill.name,
  description: skill.description,
  folder: skill.folder
})

/** 계정과 조직마다 폴더가 따로 있어 같은 스킬이 겹치므로 이름마다 하나만 남긴다. */
async function syncedSkills(root: string): Promise<SkillFile[]> {
  const accounts = await readdir(root).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  })
  const all = await Promise.all(
    accounts.filter((name) => !name.startsWith('.')).map((name) => readSkillsIn(join(root, name)))
  )
  return [...new Map(all.flat().map((skill) => [skill.name, skill])).values()]
}

const OVERRIDES = 'skillOverrides'

/** `skillOverrides`가 원래 없었는지까지 기억해 되돌렸을 때 설정 값이 처음과 같게 한다. */
interface SkillBefore {
  hadOverrides: boolean
  value?: unknown
}

const beforeOf = (settings: JsonObject, name: string): SkillBefore => {
  const overrides = settings[OVERRIDES]
  if (!isObject(overrides)) return { hadOverrides: false }
  return { hadOverrides: true, value: Object.hasOwn(overrides, name) ? overrides[name] : undefined }
}

/** 값을 지울 때, 그 결과 비게 되는 `skillOverrides`도 함께 지울지 정한다. */
function removal(settings: JsonObject, name: string, keepEmpty: boolean) {
  const overrides = settings[OVERRIDES]
  if (!isObject(overrides) || !Object.hasOwn(overrides, name)) return []
  const alone = Object.keys(overrides).length === 1
  return [{ path: alone && !keepEmpty ? [OVERRIDES] : [OVERRIDES, name], value: undefined }]
}

export async function setSkill(
  paths: ClaudePaths,
  backups: Backups,
  name: string,
  enabled: boolean
): Promise<Applied | null> {
  let before: SkillBefore = { hadOverrides: false }
  let changed = false
  await editConfig(paths.settings, backups, (settings) => {
    before = beforeOf(settings, name)
    changed = (before.value !== 'off') !== enabled
    if (!changed) return []
    // 적혀 있지 않은 스킬은 켜진 것이므로, 켤 때는 항목을 지운다.
    return enabled ? removal(settings, name, false) : [{ path: [OVERRIDES, name], value: 'off' }]
  })
  return changed ? { kind: 'skill', name, before } : null
}

export async function restoreSkill(
  paths: ClaudePaths,
  backups: Backups,
  name: string,
  before: unknown
): Promise<void> {
  if (!isObject(before)) throw new Error('기록에 원래 값이 없어 되돌릴 수 없습니다.')
  await editConfig(paths.settings, backups, (settings) =>
    before['value'] === undefined
      ? removal(settings, name, before['hadOverrides'] === true)
      : [{ path: [OVERRIDES, name], value: before['value'] }]
  )
}
