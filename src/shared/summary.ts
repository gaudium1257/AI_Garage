import type { ItemKind } from './items'

/** AI Garage에서 쓰는 기준이고 공식 분류는 아니다. */
export const NATURES = ['능력 추가', '습관 교정', '전문 지식', '작업 절차'] as const
export type Nature = (typeof NATURES)[number]

export interface Summary {
  /** 아직 요약하지 않았으면 없다. */
  text?: string
  nature?: Nature
  /** 사용자가 직접 고른 성격이면 true */
  fixed: boolean
}

export interface SummaryReport {
  /** `ask`는 아직 고르지 않은 상태 */
  mode: 'ask' | 'on' | 'off'
  /** 요약해야 할 개수 */
  waiting: number
  items: Record<string, Summary>
}

/** 탐색에서 찾은 것 가운데 요약할 것 */
export interface FoundText {
  kind: ItemKind
  name: string
  description: string
}
