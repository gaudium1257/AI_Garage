import { homedir } from 'node:os'
import { join } from 'node:path'

export interface CodexPaths {
  settings: string
  /** 여러 도구가 함께 쓰는 개인 스킬 폴더. Codex의 공식 문서가 안내하는 곳 */
  skills: string
  /** 문서에는 없지만 Codex가 지금도 읽는 예전 폴더 */
  oldSkills: string
  plugins: string
}

export function codexPaths(codexHome = process.env['CODEX_HOME'], home = homedir()): CodexPaths {
  const config = codexHome || join(home, '.codex')
  return {
    settings: join(config, 'config.toml'),
    skills: join(home, '.agents', 'skills'),
    oldSkills: join(config, 'skills'),
    plugins: join(config, 'plugins', 'cache')
  }
}
