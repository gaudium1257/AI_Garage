import type { Risk } from './install'

export type UpdateStatus =
  | { state: 'available' | 'latest' }
  /** 비교할 정보가 없거나 확인하지 못함 */
  | { state: 'unknown'; reason: string }

export interface UpdateReport {
  /** 한 번도 확인하지 못했으면 없다. */
  checkedAt?: string
  statuses: Record<string, UpdateStatus>
}

export interface UpdatePreview {
  added: string[]
  changed: string[]
  removed: string[]
  /** 사용자가 직접 고친 파일. 처음 설치한 모습을 모르면 null */
  edited: string[] | null
  risks: Risk[]
  /** 지금 것에는 없던 명령, 스크립트, 프로그램이 있거나 알 수 없음 */
  newRisks: boolean
}

export type UpdateResult =
  | { status: 'updated' }
  | { status: 'needs-approval'; command: string; approval: string }
