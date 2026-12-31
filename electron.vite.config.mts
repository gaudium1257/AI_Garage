import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'"

/** 개발 모드의 자동 새로고침은 인라인 코드를 쓰므로, 보안 정책은 빌드할 때만 넣는다. */
const contentSecurityPolicy: Plugin = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' }
  ]
}

export default defineConfig({
  main: {},
  preload: {},
  // 화면에 함께 묶인 React 등의 라이선스 전문을 설치 파일에 넣는다.
  renderer: { plugins: [react(), contentSecurityPolicy], build: { license: { fileName: 'licenses.md' } } }
})
