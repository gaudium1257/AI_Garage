import type { Inventory, ItemKind } from '../shared/items'
import type { Choice, ProjectState } from '../shared/projects'
import type { TrashEntry } from '../shared/trash'
import type { JsonObject } from './safety/config-file'

export interface Applied {
  kind: ItemKind
  name: string
  /** 바꾸기 전 값. 기록에 저장했다가 되돌릴 때 `restore`에 그대로 넘긴다. */
  before: unknown
}

/** 설치하려면 사용자가 허락해야 하는 명령 */
export interface PendingCommand {
  command: string
  approval: string
}

export interface CatalogPlugin {
  id: string
  version?: string
  installPath: string
  /** 마켓플레이스에서 찾지 못했으면 없다. */
  entry?: JsonObject
  marketplace?: { root: string; source: unknown }
}

/** 마켓플레이스에서 찾은, 아직 설치하지 않았을 수도 있는 플러그인 */
export interface AvailablePlugin {
  id: string
  name: string
  marketplace: string
  description: string
  installs?: number
  entry: JsonObject
  /** 이름만으로 설치할 수 있으면, 목록이 있는 폴더와 그 출처 */
  local?: { root: string; source: unknown }
}

/** AI 도구마다 하나씩 만드는 모듈의 공통 틀. 화면과 백업은 이 틀만 안다. */
export interface ToolModule {
  /** 이 모듈이 바꾸는 설정 파일. 파일 전체 되돌리기의 대상이다. */
  readonly settingsFile: string
  list(): Promise<Inventory>
  /** 이미 원하는 상태면 null */
  setEnabled(id: string, enabled: boolean): Promise<Applied | null>
  restore(id: string, before: unknown): Promise<void>
  /** 도구가 기록해 둔 프로젝트 폴더들 */
  recordedProjects(): Promise<string[]>
  projectSettingsFile(project: string): string
  projectState(project: string): Promise<Pick<ProjectState, 'choices' | 'shared' | 'servers' | 'exposed'>>
  /** 이미 고른 값이면 null */
  setInProject(project: string, id: string, choice: Choice): Promise<Applied | null>
  restoreInProject(project: string, id: string, before: unknown): Promise<void>
  installSkill(from: string, name: string): Promise<void>
  /** AI에게 글로만 묻는다. 도구는 모두 막는다. 사용량이 든다. */
  ask(prompt: string): Promise<string>
  /** 삭제할 수 있는 스킬이면 그 폴더. 아니면 이유를 오류로 알린다. */
  skillFolder(id: string): Promise<{ name: string; folder: string }>
  /** 스킬이 원래 있어야 할 자리 */
  skillPlace(name: string): string
  /** 받아 둔 마켓플레이스 목록에 적힌 이 플러그인의 정보 */
  pluginEntry(id: string): Promise<JsonObject>
  /** 마켓플레이스 정보를 새로 받아, 설치된 플러그인의 최신 정보를 찾는다. */
  refreshedPlugins(): Promise<CatalogPlugin[]>
  /** 버전이 바뀌었는지, 또는 먼저 허락받아야 하는 명령 */
  updatePlugin(id: string, approval?: string): Promise<PendingCommand | boolean>
  removePlugin(id: string, withData: boolean): Promise<string>
  /** PC 전체에 등록한다. `server`에는 키가 있을 수 있어 기록하지 않는다. */
  installMcp(name: string, server: JsonObject): Promise<void>
  /** 설정을 휴지통에 보관한 뒤 제거한다. */
  removeMcp(id: string): Promise<string>
  mcpTrash(): Promise<TrashEntry[]>
  /** 복구한 이름. 휴지통에 있는 MCP가 아니면 null */
  restoreMcp(trashId: string): Promise<string | null>
  /** 휴지통에 있는 MCP가 아니면 false */
  eraseMcp(trashId: string): Promise<boolean>
  /** 허락이 필요한 명령이 있으면 설치하지 않고 돌려준다. */
  installPlugin(source: string, marketplace: string, name: string, approval?: string): Promise<PendingCommand | null>
  availablePlugins(): Promise<AvailablePlugin[]>
  /** 등록된 마켓플레이스의 플러그인을 설치한다. `entry`는 미리 본 내용이다. */
  installAvailable(marketplace: string, name: string, entry: JsonObject, approval?: string): Promise<PendingCommand | null>
}

/** 도구가 예상과 다르게 동작했다는 뜻. 이 오류가 나면 앱은 더 쓰지 않고 읽기만 한다. */
export class UnexpectedToolResult extends Error {}
