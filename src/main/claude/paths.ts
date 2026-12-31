import { homedir } from 'node:os'
import { join } from 'node:path'

export interface ClaudePaths {
  config: string
  settings: string
  skills: string
  /** MCP 등록 정보가 든 파일. 읽기만 한다. */
  state: string
  marketplaces: string
}

/** Claude Code와 같은 규칙으로 설정 폴더를 찾는다. */
export function claudePaths(configDir = process.env['CLAUDE_CONFIG_DIR'], home = homedir()): ClaudePaths {
  const config = configDir || join(home, '.claude')
  return {
    config,
    settings: join(config, 'settings.json'),
    skills: join(config, 'skills'),
    state: join(configDir || home, '.claude.json'),
    marketplaces: join(config, 'plugins', 'known_marketplaces.json')
  }
}
