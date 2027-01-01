import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { TrashEntry } from '../shared/trash'
import type { SkillRecord } from './install/records'
import { errorCode } from './safety/atomic-write'
import { isObject } from './safety/config-file'

interface Meta {
  name: string
  deletedAt: string
  previousVersion: boolean
  /** 링크로 연결된 스킬이면 링크가 가리키던 곳. 원본은 건드리지 않는다. */
  link?: string
  record?: SkillRecord
  tool?: 'codex'
}

/** 지운 스킬을 보관한다. 자동으로 비우지 않는다. */
export class Trash {
  constructor(private readonly folder: string) {}

  /** 최근에 지운 것이 앞에 온다. */
  async list(): Promise<TrashEntry[]> {
    const ids = await readdir(this.folder).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    })
    const entries = await Promise.all(
      ids.map(async (id) => {
        const meta = await this.meta(id).catch(() => null)
        return meta && { id, kind: 'skill' as const, name: meta.tool ? meta.name.split('/').at(-1)! : meta.name, deletedAt: meta.deletedAt, previousVersion: meta.previousVersion, tool: meta.tool }
      })
    )
    return entries.filter((entry) => entry !== null).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  }

  async put(path: string, name: string, record?: SkillRecord, previousVersion = false, tool?: 'codex'): Promise<string> {
    const id = randomUUID()
    const place = join(this.folder, id)
    await mkdir(place, { recursive: true })
    try {
      const link = (await lstat(path)).isSymbolicLink() ? await readlink(path) : undefined
      const meta: Meta = { name, deletedAt: new Date().toISOString(), previousVersion, link, record, tool }
      // 옮기다 멈춰도 무엇인지 알 수 있게 정보를 먼저 쓴다.
      await writeFile(join(place, 'meta.json'), JSON.stringify(meta, null, 2))
      if (link === undefined) await move(path, join(place, 'content'))
      else await unlink(path)
      return id
    } catch (error) {
      // 원본이 일부 지워졌을 수 있으면 휴지통의 온전한 사본을 남긴다.
      if (!(error instanceof LeftoverError)) await rm(place, { recursive: true, force: true })
      throw error
    }
  }

  /** 원래 자리에 되돌리고, 설치할 때 남긴 출처 정보를 돌려준다. */
  async restore(id: string, target: string): Promise<SkillRecord | undefined> {
    const { link, record } = await this.meta(id)
    const exists = await lstat(target).then(() => true, () => false)
    if (exists) throw new Error('이름이 같은 스킬이 이미 있어 복구하지 않았습니다. 그 스킬을 먼저 삭제하세요.')
    await mkdir(dirname(target), { recursive: true })
    if (link === undefined) await move(join(this.folder, id, 'content'), target)
    else await symlink(link, target, 'junction')
    await rm(join(this.folder, id), { recursive: true, force: true })
    return record
  }

  /** 완전히 지운다. 되돌릴 수 없다. */
  async erase(id: string): Promise<void> {
    await this.meta(id)
    await rm(join(this.folder, id), { recursive: true, force: true })
  }

  async meta(id: string): Promise<Meta> {
    // 화면에서 온 값이 휴지통 밖을 가리키지 못하게 한다.
    if (!/^[\da-f-]{36}$/.test(id)) throw new Error('휴지통에서 찾지 못했습니다.')
    let data: unknown
    try {
      data = JSON.parse(await readFile(join(this.folder, id, 'meta.json'), 'utf8'))
    } catch {
      throw new Error('휴지통에서 찾지 못했습니다.')
    }
    if (!isObject(data) || typeof data['name'] !== 'string' || typeof data['deletedAt'] !== 'string') {
      throw new Error('휴지통의 정보를 읽지 못했습니다.')
    }
    return data as unknown as Meta
  }
}

/** 사본은 온전하지만 원본을 다 지우지 못했다. */
class LeftoverError extends Error {}

async function move(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    if (['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error) ?? '')) {
      throw new Error('다른 프로그램이 스킬 폴더의 파일을 쓰고 있어 옮기지 못했습니다. 열린 파일을 닫고 다시 시도하세요.')
    }
    if (errorCode(error) !== 'EXDEV') throw error
    // 드라이브가 다르면 이름만 바꿔 옮길 수 없다. 다 복사한 뒤에만 원본을 지운다.
    try {
      await cp(from, to, { recursive: true, verbatimSymlinks: true })
    } catch (failure) {
      await rm(to, { recursive: true, force: true })
      throw failure
    }
    await rm(from, { recursive: true, force: true }).catch(() => {
      throw new LeftoverError(`모두 복사했지만 원래 폴더를 다 지우지 못했습니다. 직접 지워 주세요: ${from}`)
    })
  }
}
