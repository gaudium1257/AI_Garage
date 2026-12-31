import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { atomicWrite, errorCode } from './atomic-write'

const KEEP_RECENT = 10
const ORIGINAL = 'original'

export interface Backup {
  id: string
  /** 최초 원본은 개수가 넘쳐도 지우지 않는다. */
  original: boolean
  savedAt: string
}

interface Saved {
  savedAt: string
  text: string
}

export async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

/** 설정 파일마다 최초 원본 1개와 최근 10개를 보관한다. */
export class Backups {
  constructor(
    readonly directory: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  private folderOf(path: string): string {
    // Windows 경로는 대소문자를 구분하지 않는다.
    const key = createHash('sha256').update(resolve(path).toLowerCase()).digest('hex').slice(0, 12)
    return join(this.directory, `${basename(path)}-${key}`)
  }

  async save(path: string, text: string): Promise<void> {
    const folder = this.folderOf(path)
    await mkdir(folder, { recursive: true })
    const saved: Saved = { savedAt: this.now().toISOString(), text }
    const content = JSON.stringify(saved)
    if (await writeNew(join(folder, `${ORIGINAL}.json`), content)) {
      await writeFile(join(folder, 'source.txt'), resolve(path), 'utf8')
    }

    const recent = await this.recentIds(folder)
    const last = recent.at(-1)
    if (last && (await this.read(path, last)) === text) return

    // 시계가 뒤로 가거나 같은 순간에 저장해도 순서가 유지되도록 번호로 이름을 붙인다.
    let number = last ? Number(last) + 1 : 1
    while (!(await writeNew(join(folder, `${idOf(number)}.json`), content))) number++
    const all = await this.recentIds(folder)
    for (const id of all.slice(0, -KEEP_RECENT)) await rm(join(folder, `${id}.json`), { force: true })
  }

  /** 최신 것부터, 최초 원본은 마지막에 온다. */
  async list(path: string): Promise<Backup[]> {
    const folder = this.folderOf(path)
    const ids = (await this.recentIds(folder)).reverse()
    const result: Backup[] = []
    for (const id of [...ids, ORIGINAL]) {
      const text = await readTextOrNull(join(folder, `${id}.json`))
      if (text === null) continue
      result.push({ id, original: id === ORIGINAL, savedAt: (JSON.parse(text) as Saved).savedAt })
    }
    return result
  }

  async read(path: string, id: string): Promise<string> {
    if (id !== ORIGINAL && !/^\d{8}$/.test(id)) throw new Error('잘못된 백업 이름입니다.')
    const text = await readFile(join(this.folderOf(path), `${id}.json`), 'utf8')
    return (JSON.parse(text) as Saved).text
  }

  /** 파일 전체를 되돌린다. 되돌리기 직전 상태도 백업에 남긴다. */
  async restore(path: string, id: string): Promise<void> {
    const text = await this.read(path, id)
    const current = await readTextOrNull(path)
    if (current !== null) await this.save(path, current)
    await atomicWrite(path, text)
  }

  private async recentIds(folder: string): Promise<string[]> {
    const names = await readdir(folder).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    })
    return names.flatMap((name) => /^(\d{8})\.json$/.exec(name)?.[1] ?? []).sort()
  }
}

const idOf = (number: number): string => String(number).padStart(8, '0')

/** 이미 있으면 덮어쓰지 않고 false를 돌려준다. */
async function writeNew(path: string, text: string): Promise<boolean> {
  try {
    await writeFile(path, text, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
}
