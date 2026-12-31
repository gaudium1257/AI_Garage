import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite } from '../safety/atomic-write'
import { isObject, readConfig } from '../safety/config-file'
import { filesIn } from './scan'

/** AI Garage로 설치한 스킬이 어디에서 왔는지. 업데이트 확인과 직접 고쳤는지 판단에 쓴다. */
export interface SkillRecord {
  owner: string
  repo: string
  ref?: string
  path: string
  sha: string
  /** 설치한 그대로의 파일별 지문 */
  files: Record<string, string>
}

export class SkillRecords {
  constructor(private readonly file: string) {}

  async all(): Promise<Record<string, SkillRecord>> {
    const data = await readConfig(this.file)
    return Object.fromEntries(Object.entries(data).filter((entry): entry is [string, SkillRecord] => isRecord(entry[1])))
  }

  async set(name: string, record: SkillRecord | undefined): Promise<void> {
    const { [name]: _old, ...rest } = await this.all()
    await atomicWrite(this.file, JSON.stringify(record ? { ...rest, [name]: record } : rest, null, 2) + '\n')
  }
}

const isRecord = (value: unknown): value is SkillRecord =>
  isObject(value) &&
  ['owner', 'repo', 'path', 'sha'].every((key) => typeof value[key] === 'string') &&
  isObject(value['files'])

export async function fingerprint(folder: string): Promise<Record<string, string>> {
  const files = await filesIn(folder)
  const hash = async (file: string) => createHash('sha256').update(await readFile(join(folder, file))).digest('hex')
  return Object.fromEntries(await Promise.all(files.map(async (file) => [file, await hash(file)] as const)))
}
