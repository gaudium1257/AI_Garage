import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { errorCode } from '../safety/atomic-write'
import { readTextOrNull, type Backups } from '../safety/backups'
import { isObject, readConfig, type JsonObject } from '../safety/config-file'
import { UnexpectedToolResult, type PendingCommand } from '../tool-module'
import { answerOf, failureOf, type RunClaude } from './cli'
import type { ClaudePaths } from './paths'
import { readInstalled } from './plugins'

export function checkSkillName(name: string): void {
  const reserved = /^(synced|con|prn|aux|nul|com\d|lpt\d)$/i
  if (!name || name.length > 100 || /[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name) || /^\.|[. ]$/.test(name) || reserved.test(name)) {
    throw new Error(`스킬 이름으로 쓸 수 없는 폴더 이름입니다: ${name}`)
  }
}

/** 파일만 복사한다. 복사하는 도중의 폴더를 Claude Code가 읽지 않도록 다 된 뒤에 이름을 붙인다. */
export async function installSkill(paths: ClaudePaths, from: string, name: string): Promise<void> {
  checkSkillName(name)
  const target = join(paths.skills, name)
  const exists = await lstat(target).then(
    () => true,
    (error: unknown) => {
      if (errorCode(error) === 'ENOENT') return false
      throw error
    }
  )
  if (exists) throw new Error('이름이 같은 스킬 폴더가 이미 있습니다.')
  await mkdir(paths.skills, { recursive: true })
  const partial = join(paths.skills, `.ai-garage-${randomUUID()}`)
  try {
    await cp(from, partial, { recursive: true, errorOnExist: true, force: false })
    await rename(partial, target)
  } finally {
    await rm(partial, { recursive: true, force: true })
  }
}

/** 공식 명령으로 설치한다. 실행해야 할 명령이 있으면 설치하지 않고 그 명령을 돌려준다. */
export async function installPlugin(
  paths: ClaudePaths,
  backups: Backups,
  run: RunClaude,
  source: string,
  marketplace: string,
  name: string,
  approval?: string
): Promise<PendingCommand | null> {
  await readConfig(paths.settings)
  const known = await readConfig(paths.marketplaces)
  const registered = known[marketplace]
  if (registered !== undefined && !sameSource(registered, source)) {
    throw new Error(`이름이 같은 다른 마켓플레이스(${marketplace})가 이미 등록되어 있어 설치하지 않았습니다.`)
  }
  const text = await readTextOrNull(paths.settings)
  if (text !== null) await backups.save(paths.settings, text)

  if (registered === undefined) {
    const added = await run(['plugin', 'marketplace', 'add', source, '--json'])
    if (added.code !== 0) throw new Error(failureOf(added, '마켓플레이스를 등록하지 못했습니다.'))
  } else {
    // 등록된 목록이 오래됐으면 방금 미리 본 플러그인이 없을 수 있다.
    const updated = await run(['plugin', 'marketplace', 'update', marketplace])
    if (updated.code !== 0) throw new Error('Claude Code가 마켓플레이스 정보를 새로 받지 못했습니다.')
  }

  const id = `${name}@${marketplace}`
  const result = await run([
    'plugin', 'install', id, '--scope', 'user', '--json', ...(approval ? ['--accept-command', approval] : [])
  ])
  if (result.code === 0) {
    if ((await readInstalled(run)).some((plugin) => plugin.id === id && plugin.scope === 'user')) return null
    throw new UnexpectedToolResult('Claude Code가 설치했다고 답했지만 플러그인이 목록에 없습니다.')
  }
  // 설치하지 않았으면 이번에 등록한 마켓플레이스도 남기지 않는다. 허락을 받으면 다시 등록한다.
  if (registered === undefined) await run(['plugin', 'marketplace', 'remove', marketplace, '--json'])
  const shown = answerOf(result)['shownCommand']
  if (isObject(shown) && typeof shown['command'] === 'string' && typeof shown['sha256'] === 'string') {
    return { command: shown['command'], approval: shown['sha256'] }
  }
  throw new Error(failureOf(result, '플러그인을 설치하지 못했습니다.'))
}

function sameSource(registered: unknown, source: string): boolean {
  const at = isObject(registered) && isObject(registered['source']) ? registered['source'] : ({} as JsonObject)
  const [repo = '', ref] = source.split('@')
  const address = String(at['repo'] ?? at['url'] ?? '')
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/\.git$/, '')
  return address.toLowerCase() === repo.toLowerCase() && (at['ref'] ?? undefined) === ref
}
