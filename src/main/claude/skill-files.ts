import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { errorCode } from '../safety/atomic-write'
import { isObject } from '../safety/config-file'

export interface SkillFile {
  /** 폴더 이름. Claude Code가 스킬을 구분하는 이름이다. */
  name: string
  description: string
  folder: string
  problem?: string
}

/** `SKILL.md`가 없으면 스킬이 아니므로 null */
export async function readSkill(folder: string, name: string): Promise<SkillFile | null> {
  let text: string
  try {
    text = await readFile(join(folder, 'SKILL.md'), 'utf8')
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(errorCode(error) ?? '')) return null
    return { name, folder, description: '', problem: 'SKILL.md를 읽지 못했습니다.' }
  }
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  if (header === undefined) return { name, folder, description: '', problem: 'SKILL.md에 설명 부분이 없습니다.' }
  try {
    const data: unknown = parse(header)
    const description = isObject(data) ? data['description'] : undefined
    return { name, folder, description: typeof description === 'string' ? description.trim() : '' }
  } catch {
    // 설명에 따옴표 없는 콜론이 있으면 YAML로는 틀리지만 Claude Code에서는 흔히 쓰인다.
    const line = /^description:[ \t]*(\S.*)$/m.exec(header)?.[1]
    return line
      ? { name, folder, description: line.trim() }
      : { name, folder, description: '', problem: 'SKILL.md의 설명 부분에 문법 오류가 있습니다.' }
  }
}

/** 바로 아래 폴더들에서 스킬을 찾는다. 링크로 연결된 폴더도 포함한다. */
export async function readSkillsIn(parent: string): Promise<SkillFile[]> {
  const names = await readdir(parent).catch((error: unknown) => {
    if (['ENOENT', 'ENOTDIR'].includes(errorCode(error) ?? '')) return []
    throw error
  })
  const found = await Promise.all(
    names.filter((name) => !name.startsWith('.')).map((name) => readSkill(join(parent, name), name))
  )
  return found.filter((skill) => skill !== null)
}
