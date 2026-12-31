import { defineConfig } from 'vitest/config'

// 실제 파일과 git을 쓰는 테스트가 있어, PC가 바쁘면 기본 제한 5초를 넘긴다.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 30_000 } })
