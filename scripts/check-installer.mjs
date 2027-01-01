// 설치 파일을 새 PC에서 설치하고, 열고, 업데이트하고, 지워 본다. 이 PC에 흔적이 남으므로 CI에서만 실행한다.
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

if (!process.env.CI) throw new Error('CI에서만 실행합니다.')

const folder = join(process.env.LOCALAPPDATA, 'Programs', 'AI Garage')
const app = join(folder, 'AI Garage.exe')
const data = join(process.env.APPDATA, 'AI Garage')

async function until(what, check, seconds = 60) {
  for (let i = 0; i < seconds * 2; i++) {
    const found = await check()
    if (found) return found
    await wait(500)
  }
  throw new Error(`${seconds}초 안에 되지 않음: ${what}`)
}

function run(path, args) {
  const { status, error } = spawnSync(path, args, { stdio: 'inherit', timeout: 180_000 })
  if (error || status !== 0) throw error ?? new Error(`${path}: 종료 코드 ${status}`)
}

const setup = readdirSync('release').find((name) => name.endsWith('.exe') && name.includes('Setup'))
if (spawnSync('where', ['claude']).status === 0) throw new Error('Claude Code가 없는 PC에서 시험해야 합니다.')
run(join('release', setup), ['/S'])
await until('설치', () => existsSync(app))
console.log('설치됨')

async function open() {
  const child = spawn(app, ['--remote-debugging-port=9333'], { stdio: 'ignore' })
  const closed = new Promise((resolve) => child.once('exit', resolve))
  const page = await until('창 열기', async () => {
    const pages = await fetch('http://127.0.0.1:9333/json').then((answer) => answer.json(), () => [])
    return pages.find((one) => one.type === 'page')
  })
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)))
  let last = 0
  const ask = (method, params) =>
    new Promise((resolve) => {
      const id = ++last
      const listen = ({ data }) => {
        const answer = JSON.parse(data)
        if (answer.id !== id) return
        socket.removeEventListener('message', listen)
        resolve(answer.result)
      }
      socket.addEventListener('message', listen)
      socket.send(JSON.stringify({ id, method, params }))
    })
  const read = async (expression) => (await ask('Runtime.evaluate', { expression, returnByValue: true })).result.value ?? ''
  const shows = (text) => until(`'${text}' 보이기`, async () => (await read("document.body?.innerText ?? ''")).includes(text))
  const click = (label, where = 'document') =>
    until(`'${label}' 누르기`, () =>
      read(`(() => { const one = [...(${where}?.querySelectorAll('button') ?? [])].find((one) => one.innerText.startsWith('${label}') && !one.disabled); one?.click(); return Boolean(one) })()`)
    )
  return { closed, ask, read, shows, click }
}
const inTime = (closed) => Promise.race([closed, wait(60_000).then(() => Promise.reject(new Error('앱이 닫히지 않음')))])

const { closed, ask, read } = await open()

// 안내보다 먼저 다른 글이 잠깐이라도 보이면 안 되므로, 나올 때까지 본 글을 모두 확인한다.
const guide = "[...document.querySelectorAll('button')].some((one) => one.innerText === 'Claude Code 설치')"
await until('Claude Code 설치 안내', async () => {
  if ((await read("document.body?.innerText ?? ''")).includes('읽지 못했습니다')) throw new Error('안내 대신 오류가 보임')
  return read(guide)
})
const { data: picture } = await ask('Page.captureScreenshot', { format: 'png' })
writeFileSync(join('release', 'first-run.png'), Buffer.from(picture, 'base64'))
console.log('Claude Code가 없는 PC의 첫 화면 확인')

void ask('Browser.close')
await inTime(closed)
console.log('창을 닫으면 완전히 종료됨')

// 업데이트: 깃허브 대신 이 PC의 서버에서 받게 하고, 같은 설치 파일을 높은 버전으로 내놓는다.
const source = join(folder, 'resources', 'app-update.yml')
if (!readFileSync(source, 'utf8').includes('repo: AI_Garage')) throw new Error('업데이트를 확인할 곳이 잘못됨')
const real = readFileSync(join('release', 'latest.yml'), 'utf8')
let offered = real
const server = createServer((request, answer) => {
  const name = request.url.split('?')[0].slice(1)
  if (name === 'latest.yml') answer.end(offered)
  else if (name === setup) createReadStream(join('release', setup)).pipe(answer)
  else answer.writeHead(404).end()
})
await new Promise((resolve) => server.listen(9444, '127.0.0.1', resolve))
writeFileSync(source, 'provider: generic\nurl: http://127.0.0.1:9444\nupdaterCacheDirName: ai-garage-updater\n')

const old = await open()
await old.click('설정')
await old.click('새 버전 확인')
await old.shows('최신 버전을 쓰고 있습니다')
console.log('같은 버전이면 업데이트하지 않음')

const newer = real.replace(/^version: .*/m, 'version: 99.0.0')
offered = newer.replace(/sha512: .*/g, `sha512: ${Buffer.alloc(64).toString('base64')}`)
await old.click('새 버전 확인')
await old.shows('99.0.0 버전이 나왔습니다')
const { data: news } = await old.ask('Page.captureScreenshot', { format: 'png' })
writeFileSync(join('release', 'update.png'), Buffer.from(news, 'base64'))
await old.click('업데이트', "document.querySelector('main')")
await old.click('업데이트', "document.querySelector('dialog')")
await old.shows('공개한 것과 달라 설치하지 않았습니다')
console.log('내용이 다른 파일은 설치하지 않음')

offered = newer
await old.click('업데이트', "document.querySelector('main')")
await old.click('업데이트', "document.querySelector('dialog')")
await inTime(old.closed)
// 새로 설치되면 위에서 바꾼 파일이 원래대로 돌아온다.
await until('새 버전 설치', () => existsSync(app) && existsSync(source) && readFileSync(source, 'utf8').includes('repo: AI_Garage'), 120)
const running = () => spawnSync('tasklist', ['/FI', 'IMAGENAME eq AI Garage.exe'], { encoding: 'utf8' }).stdout.includes('AI Garage.exe')
await until('다시 열기', running)
console.log('업데이트하고 다시 열림')
server.close()
await wait(3000)
spawnSync('taskkill', ['/F', '/T', '/IM', 'AI Garage.exe'])
await until('닫기', () => !running())

run(join(folder, 'Uninstall AI Garage.exe'), ['/S'])
await until('삭제', () => !existsSync(app))
if (!existsSync(data)) throw new Error('꺼 둔 MCP가 들어 있는 앱의 자료까지 지워짐')
console.log('삭제됨. 앱의 자료는 남음')
process.exit(0)
