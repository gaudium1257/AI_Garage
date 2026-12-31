import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Item } from '../../shared/items'
import { errorCode } from '../safety/atomic-write'
import type { Backups } from '../safety/backups'
import { isObject, readConfig } from '../safety/config-file'
import type { Applied } from '../tool-module'
import { restoreEntry, setEntry } from './entries'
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

export async function setSkill(
  paths: ClaudePaths,
  backups: Backups,
  name: string,
  enabled: boolean
): Promise<Applied | null> {
  // 적혀 있지 않은 스킬은 켜진 것이므로, 켤 때는 항목을 지운다.
  const before = await setEntry(paths.settings, backups, OVERRIDES, name, (now) =>
    (now !== 'off') === enabled ? null : { value: enabled ? undefined : 'off' }
  )
  return before && { kind: 'skill', name, before }
}

export const restoreSkill = (paths: ClaudePaths, backups: Backups, name: string, before: unknown): Promise<void> =>
  restoreEntry(paths.settings, backups, OVERRIDES, name, before)
