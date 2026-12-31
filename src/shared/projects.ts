import type { Item } from './items'

export interface Project {
  path: string
  name: string
  /** 사용자가 목록에서 숨김 */
  hidden: boolean
}

/** 프로젝트에서 고른 값. `inherit`은 PC 설정을 따른다. */
export type Choice = 'inherit' | 'on' | 'off'

export interface ProjectState {
  path: string
  name: string
  /** 이 PC에서 이 프로젝트에만 적용한 값. 없으면 `inherit` */
  choices: Record<string, 'on' | 'off'>
  /** 팀이 함께 쓰는 프로젝트 설정에 적힌 값. PC 설정보다 우선한다. */
  shared: Record<string, 'on' | 'off'>
  /** 이 프로젝트의 `.mcp.json`에 적힌 MCP */
  servers: Item[]
  /** 설정 파일이 git에 올라갈 수 있으면 true */
  exposed: boolean
}
