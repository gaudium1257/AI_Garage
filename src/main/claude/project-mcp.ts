import { join } from 'node:path'
import type { Item, Lock } from '../../shared/items'
import type { Backups } from '../safety/backups'
import { editConfig, isObject, readConfig, type JsonObject } from '../safety/config-file'
import { addressOf } from './mcp'
import type { ClaudePaths } from './paths'
import { localSettings } from './project'

const OFF_LIST = 'disabledMcpjsonServers'
export const PROJECT_MCP = 'project-mcp:'

const offIn = (settings: JsonObject): unknown[] => (Array.isArray(settings[OFF_LIST]) ? settings[OFF_LIST] : [])

/** 프로젝트의 `.mcp.json`에 적힌 MCP. 어느 설정 파일에서든 끄면 꺼진다. */
export async function projectServers(paths: ClaudePaths, project: string): Promise<Item[]> {
  const [declared, local, team, pc] = await Promise.all(
    [join(project, '.mcp.json'), localSettings(project), join(project, '.claude', 'settings.json'), paths.settings].map(readConfig)
  )
  const servers = declared!['mcpServers']
  return Object.entries(isObject(servers) ? servers : {}).map(([name, server]) => {
    const lock: Lock | undefined = offIn(team!).includes(name)
      ? { reason: '팀 설정에서 끈 MCP입니다.', where: '이 프로젝트의 .claude/settings.json' }
      : offIn(pc!).includes(name)
        ? { reason: 'PC 전체 설정에서 끈 MCP입니다.', where: 'Claude Code의 settings.json' }
        : undefined
    return {
      id: `${PROJECT_MCP}${name}`,
      kind: 'mcp',
      name,
      description: '이 프로젝트의 .mcp.json에 있는 MCP입니다. 처음 쓸 때 Claude Code가 허락을 묻습니다.',
      enabled: !lock && !offIn(local!).includes(name),
      source: addressOf(server),
      lock
    }
  })
}

/** 이미 원하는 상태면 false */
export async function setProjectServer(backups: Backups, project: string, name: string, enabled: boolean): Promise<boolean> {
  let changed = false
  await editConfig(localSettings(project), backups, (settings) => {
    const list = settings[OFF_LIST]
    if (list !== undefined && !Array.isArray(list)) throw new Error(`설정 파일의 ${OFF_LIST} 항목이 예상한 형식이 아니라서 멈췄습니다.`)
    const now = offIn(settings)
    changed = now.includes(name) === enabled
    if (!changed) return []
    const next = enabled ? now.filter((one) => one !== name) : [...now, name]
    return [{ path: [OFF_LIST], value: next.length > 0 ? next : undefined }]
  })
  return changed
}
