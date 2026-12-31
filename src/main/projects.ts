import { stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { Project } from '../shared/projects'
import { atomicWrite } from './safety/atomic-write'
import { readConfig, type JsonObject } from './safety/config-file'

/** 프로젝트 목록. AI 도구가 기록한 폴더에 사용자가 더하거나 숨긴 것을 합친다. */
export class Projects {
  constructor(
    private readonly file: string,
    private readonly recorded: () => Promise<string[]>
  ) {}

  /** 없는 폴더는 뺀다. */
  async list(): Promise<Project[]> {
    const { added, hidden } = await this.read()
    const found = new Map<string, string>()
    for (const path of [...(await this.recorded()), ...added]) {
      const full = resolve(path)
      if (!found.has(keyOf(full))) found.set(keyOf(full), full)
    }
    const hiddenKeys = new Set(hidden.map(keyOf))
    const paths = [...found.values()]
    const exists = await Promise.all(paths.map(isFolder))
    return paths
      .filter((_path, index) => exists[index])
      .map((path) => ({ path, name: basename(path) || path, hidden: hiddenKeys.has(keyOf(path)) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.path.localeCompare(b.path))
  }

  /** 화면이 보낸 경로를 그대로 쓰지 않도록 목록에 있는 것만 받는다. */
  async find(path: string): Promise<Project> {
    const project = (await this.list()).find((one) => keyOf(one.path) === keyOf(path))
    if (!project) throw new Error('프로젝트 폴더를 찾지 못했습니다. 옮겼거나 지웠을 수 있습니다.')
    return project
  }

  async add(path: string): Promise<void> {
    const { added, hidden } = await this.read()
    const others = (paths: string[]) => paths.filter((one) => keyOf(one) !== keyOf(path))
    await this.write([...others(added), resolve(path)], others(hidden))
  }

  async setHidden(path: string, hide: boolean): Promise<void> {
    const { added, hidden } = await this.read()
    const others = hidden.filter((one) => keyOf(one) !== keyOf(path))
    await this.write(added, hide ? [...others, resolve(path)] : others)
  }

  private async read(): Promise<{ added: string[]; hidden: string[] }> {
    const data = await readConfig(this.file).catch((): JsonObject => ({}))
    const texts = (value: unknown) =>
      Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []
    return { added: texts(data['added']), hidden: texts(data['hidden']) }
  }

  private write(added: string[], hidden: string[]): Promise<void> {
    return atomicWrite(this.file, JSON.stringify({ added, hidden }, null, 2) + '\n')
  }
}

/** Windows 경로는 대소문자를 구분하지 않는다. */
const keyOf = (path: string): string => resolve(path).toLowerCase()

const isFolder = (path: string): Promise<boolean> => stat(path).then((one) => one.isDirectory(), () => false)
