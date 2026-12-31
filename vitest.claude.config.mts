import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { include: ['test/**/*.claude.ts'], testTimeout: 60_000 } })
