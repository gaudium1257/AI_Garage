import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import type { Risk } from '../../shared/install'
import { KNOWN_NAMES, mainName } from '../cli/catalog'
import { readSkill, type SkillFile } from '../claude/skill-files'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'

const IGNORED = new Set(['.git', 'node_modules'])
const SCRIPTS = new Set(['.py', '.sh', '.bash', '.ps1', '.psm1', '.bat', '.cmd', '.vbs', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl', '.php', '.lua'])
const PROGRAMS = new Set(['.exe', '.dll', '.msi', '.scr', '.com', '.jar', '.so', '.dylib', '.bin', '.node', '.wasm', '.app', '.lnk'])

/** `npm`으로도 할 수 있는 일에 함께 적어 두는 것들 */
const NPM_ALTERNATIVES = ['pnpm', 'bun']
/** 등록하지 않아도 Claude에 들어 있는 MCP */
const BUILT_IN_MCP = /^(claude|computer-use$|remote-devices$)/i

export async function filesIn(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter((path) => !path.split('/').some((part) => IGNORED.has(part)))
    .sort()
}

export async function sizeOf(folder: string, files: string[]): Promise<number> {
  const sizes = await Promise.all(files.map(async (file) => (await stat(join(folder, file))).size))
  return sizes.reduce((sum, size) => sum + size, 0)
}

export interface FoundSkill extends SkillFile {
  /** 받은 폴더에서의 위치. 저장소 자체가 스킬이면 빈 글자 */
  path: string
}

/** `SKILL.md`가 든 폴더를 모두 찾는다. 스킬 안의 스킬은 따로 세지 않는다. */
export async function findSkills(root: string, rootName: string): Promise<FoundSkill[]> {
  const folders = (await filesIn(root))
    .filter((file) => basename(file) === 'SKILL.md')
    .map((file) => file.slice(0, -'/SKILL.md'.length))
  if (folders.includes('')) return [{ ...(await readSkill(root, rootName))!, path: '' }]
  const top = folders.filter((folder) => !folders.some((other) => folder.startsWith(`${other}/`)))
  return Promise.all(
    top.map(async (path) => ({ ...(await readSkill(join(root, path), basename(path)))!, path }))
  )
}

export async function risksOf(folder: string, files: string[], declared: JsonObject[] = []): Promise<Risk[]> {
  const risks: Risk[] = []
  const add = (label: string, names: string[]) => {
    if (names.length > 0) risks.push({ label, names: [...new Set(names)] })
  }
  const json = (path: string) => readConfig(join(folder, path)).catch((): JsonObject => ({}))
  const keysOf = (value: unknown): string[] =>
    isObject(value) ? Object.keys(value) : pathsOf(value)
  const wrapped = (file: JsonObject, key: string): unknown => (isObject(file[key]) ? file[key] : file)

  const hooks = [...keysOf(wrapped(await json('hooks/hooks.json'), 'hooks')), ...declared.flatMap((one) => keysOf(one['hooks']))]
  const load: string[] = []
  for (const file of files.filter((path) => path.endsWith('.md'))) {
    const text = await readFile(join(folder, file), 'utf8')
    if (/^---[\s\S]*?^hooks:/m.test(text.split(/\r?\n---/)[0] ?? '')) hooks.push(file)
    // 참고 문서에 적힌 것은 실행되지 않는다.
    if (basename(file) !== 'SKILL.md' && !file.startsWith('commands/')) continue
    // 스킬과 명령어는 `!`명령`` 표시가 있으면 불러올 때 그 명령을 실행한다.
    if (/(^|\s)!`[^`]+`/.test(text) || /^```!/m.test(text)) load.push(file)
  }
  add('훅 (정해진 때마다 자동으로 실행)', hooks)
  add('불러올 때 실행되는 명령', load)
  add('MCP (외부 프로그램 연결)', [
    ...keysOf(wrapped(await json('.mcp.json'), 'mcpServers')),
    ...declared.flatMap((one) => keysOf(one['mcpServers']))
  ])
  add('백그라운드 프로그램', [
    ...keysOf(await json('.lsp.json')),
    ...declared.flatMap((one) => keysOf(one['lspServers'])),
    ...files.filter((file) => file === 'monitors/monitors.json')
  ])
  add('실행 파일', files.filter((file) => PROGRAMS.has(extname(file).toLowerCase()) || file.startsWith('bin/')))
  add('스크립트', files.filter((file) => SCRIPTS.has(extname(file).toLowerCase()) && !file.startsWith('bin/')))
  return risks
}

const pathsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((one) => typeof one === 'string')

/** 코드로 적힌 부분에 나오는 프로그램과 MCP 이름. 추정이므로 틀릴 수 있다. */
export function mentionedTools(markdown: string): { cli: string[]; mcp: string[] } {
  const code = (markdown.match(/```[\s\S]*?```|`[^`\n]+`/g) ?? []).join('\n')
  const isCommand = (tool: string) => new RegExp(`(^|[\`\\n|;&$(]\\s*)${tool}(\\s|\`|$)`, 'm').test(code)
  const cli = [...new Set(KNOWN_NAMES.filter(isCommand).map(mainName))]
  return {
    cli: cli.includes('node') ? cli.filter((name) => !NPM_ALTERNATIVES.includes(name)) : cli,
    mcp: [...new Set([...markdown.matchAll(/\bmcp__([a-z\d-]+(?:_[a-z\d-]+)*)__/gi)].map((match) => match[1]!))].filter((name) => !BUILT_IN_MCP.test(name))
  }
}
