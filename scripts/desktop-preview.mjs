// 不用打開桌面版，就能看到面板和對話框上方在桌面版的樣子。
// 做法：從這台電腦安裝的 Claude 桌面版讀出它自己的繪製程式和樣式，在背景的 Chrome 畫出外掛的內容並截圖。
// 用法：node scripts/desktop-preview.mjs [輸出資料夾，預設是暫存資料夾]
// 內容是測試用的虛構資料。桌面版的程式只在執行時讀取，不要存進這個 repo。
// 內容超出右側邊界、畫不出來或桌面版改了內部結構時，以代碼 1 結束。
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ASAR = process.env.CLAUDE_DESKTOP_ASAR ?? '/Applications/Claude.app/Contents/Resources/ion-dist.asar'
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PANE_WIDTHS = [320, 480, 720]
const BAND_WIDTHS = [340, 520, 760]
const TIMEOUT_MS = 20_000
// 面板四周的內距，和桌面版換算欄數用的字寬。
const PANE_PADDING = 32
const CELL = 8

/** 讀 asar 封裝檔：回傳所有檔案路徑，以及讀取內容的函式。 */
function openAsar(path) {
  const fd = openSync(path)
  const read = (size, at) => {
    const buffer = Buffer.alloc(size)
    readSync(fd, buffer, 0, size, at)
    return buffer
  }
  const head = read(16, 0)
  const base = 8 + head.readUInt32LE(4)
  const files = new Map()
  const walk = (node, at) => {
    for (const [name, entry] of Object.entries(node.files)) {
      if (entry.files) walk(entry, `${at}/${name}`)
      else if (entry.offset !== undefined) files.set(`${at}/${name}`, entry)
    }
  }
  walk(JSON.parse(read(head.readUInt32LE(12), 16)), '')
  return { paths: [...files.keys()], read: path => files.has(path) ? read(files.get(path).size, base + Number(files.get(path).offset)) : null }
}

/** 桌面版每次更新，檔名和函式名稱都會變，所以用內容特徵找。 */
function findRenderer(asar) {
  const name = '([\\w$]+)'
  const marks = {
    draw: new RegExp(`function ${name}\\(e,t,n\\)\\{var [\\w$]+=[\\w$]+\\(e,""\\)(?=[^}]{0,400}"data-engine-blurs")`),
    style: new RegExp(`function ${name}\\(e,t\\)\\{var n=[\\w$]+\\(e\\);if\\(n\\.firstChild!==null\\)return n;`),
    bandCss: new RegExp(`[,\\s;]${name}=\\[":host\\{--engine-band-line:`),
    bandClass: new RegExp(`[,\\s;]${name}=[\\w$]+\\([\\w$]+\\(\\),"rounded-composer","items-start`),
    bandShape: new RegExp(`function ${name}\\(e,t,n\\)\\{return [\\w$]+\\(e,e=>[\\w$]+\\([\\w$]+\\([\\w$]+\\(e\\)\\),t,n\\)\\)\\}`),
    paneShape: new RegExp(`function ${name}\\(e\\)\\{if\\(e\\.type!=="Box"\\)return e;var t=e\\.props\\?\\?\\{\\},n=[\\w$]+\\.some`),
  }
  for (const path of asar.paths.filter(p => /^\/assets\/.*\.js$/.test(p))) {
    const source = asar.read(path).toString()
    if (!source.includes('--engine-band-line:') || !source.includes('"data-engine-blurs"')) continue
    const names = Object.entries(marks).map(([key, mark]) => [key, mark.exec(source)?.[1]])
    const missing = names.filter(([, found]) => !found).map(([key]) => key)
    if (missing.length) throw new Error(`桌面版改了內部結構，找不到：${missing.join('、')}。請更新 scripts/desktop-preview.mjs 的特徵。`)
    return { path, source: `${source}\n;export{${names.map(([key, found]) => `${found} as preview_${key}`).join(',')}};` }
  }
  throw new Error('桌面版改了內部結構，找不到繪製外掛畫面的程式。請更新 scripts/desktop-preview.mjs 的特徵。')
}

// 借用測試檔開頭的虛構資料和假環境，只取第一個測試之前的部分。
const fixturesOf = file => {
  const source = readFileSync(join(ROOT, 'hooks', file), 'utf8')
  const end = source.search(/^(?:for \(const surface|test\()/m)
  if (end < 0) throw new Error(`hooks/${file} 找不到第一個測試`)
  return source.slice(0, end)
}

/** 執行真正的外掛程式，回傳 [{ scene, width, tree }]。 */
function drawScenes(work) {
  const plugin = join(work, 'plugin')
  cpSync(ROOT, plugin, { recursive: true, filter: from => !/[\\/](?:\.git|node_modules|docs|test)$/.test(from) && !/\.test\.tsx?$/.test(from) })
  const out = `const show = async (ui: any, scene: string, width: number) => console.log('@@' + JSON.stringify({ scene, width, tree: await ui.drawn() }))\n`
  writeFileSync(join(plugin, 'hooks', 'preview-pane.test.tsx'), `${fixturesOf('pane.test.tsx')}${out}
for (const width of ${JSON.stringify(PANE_WIDTHS)}) test('pane ' + width, async ($, on) => {
  const seen = world(on)
  const ui = await open($, seen.clock, 'desktop', { bodyColumns: Math.floor((width - ${PANE_PADDING}) / ${CELL}) })
  await show(ui, 'overview', width)
  for (const [name, sections] of [['overview-open', ['turns', 'costs']]] as const) {
    await unfold(ui, ...sections)
    await show(ui, name, width)
  }
  for (const tab of ['history', 'agents', 'tools', 'turns', 'events']) {
    await ui.press({ key: 'tab-' + tab })
    await seen.clock.advance(1)
    await show(ui, tab, width)
  }
  await ui.unmount()
})
`)
  const fish = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 10"><path fill="#f0963c" d="M0 5l5-4h6l3 3 4-3v8l-4-3-3 3H5z"/></svg>'
  writeFileSync(join(plugin, 'hooks', 'preview-band.test.tsx'), `${fixturesOf('register.test.tsx')}${out}
const FILES = { 'running.svg': { data: DRAWING }, 'sleeping.svg': { data: DRAWING.replace('#5078f0', '#9a86c8') } }
const TARGET = { 'target.svg': { data: ${JSON.stringify(fish)}, base64: '${Buffer.from(fish).toString('base64')}' } }
const SCENES = { band: undefined, 'band-custom': FILES, 'band-chase': { ...FILES, ...TARGET }, 'band-target': TARGET }
for (const width of ${JSON.stringify(BAND_WIDTHS)}) for (const isWorking of [false, true]) for (const [name, files] of Object.entries(SCENES)) test(name + width + isWorking, async ($, on) => {
  world(on, { files })
  await start($)
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, isWorking, bodyColumns: Math.floor(width / ${CELL}) }, surface: 'desktop' })
  await show(ui, name + (isWorking ? '-working' : '-idle'), width)
  await ui.unmount()
})
`)
  const { stdout, stderr, status, error } = spawnSync('claude', ['plugin', 'test', '.'], { cwd: plugin, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (error) throw error
  const lines = `${stdout}\n${stderr}`.split('\n')
  const scenes = lines.filter(line => line.startsWith('@@')).map(line => JSON.parse(line.slice(2)))
  const expected = PANE_WIDTHS.length * 7 + BAND_WIDTHS.length * 8
  if (status !== 0 || scenes.length !== expected) throw new Error(`外掛只畫出 ${scenes.length}／${expected} 個畫面：\n${lines.filter(line => !line.startsWith('@@')).join('\n')}`)
  return scenes
}

// 在頁面裡執行：照桌面版的外框畫出同一個畫面的各種寬度，回傳高度和超出右側的內容。
async function paint(rendererPath) {
  const said = { errors: [], cut: [] }
  addEventListener('error', e => said.errors.push(String(e.message)))
  try {
    const query = new URLSearchParams(location.search)
    document.documentElement.dataset.mode = query.get('mode')
    const app = await import(rendererPath)
    const drawings = await (await fetch(`/scene/${query.get('scene')}`)).json()
    const drawn = []
    for (const { scene, width, tree } of drawings) {
      const isBand = scene.startsWith('band')
      const frame = document.createElement('div')
      frame.style.cssText = `width:${width}px;flex:none`
      frame.className = isBand ? app.preview_bandClass : 'p-lg bg-surface-1'
      const scroller = document.createElement('div')
      if (!isBand) scroller.className = 'isolate -mx-1 min-w-0 overflow-x-hidden px-1'
      const host = document.createElement('div')
      host.setAttribute('data-engine-site', '')
      scroller.append(host)
      frame.append(scroller)
      document.getElementById('app').append(frame)
      app.preview_style(host, isBand ? app.preview_bandCss.join?.('') ?? app.preview_bandCss : '')
      app.preview_draw(host, isBand ? app.preview_bandShape(tree) : app.preview_paneShape(tree), { handlers: {}, clients: { component: isBand ? 'AbovePrompt' : 'Pane', sessionId: 'preview' }, liftsHoverCards: true })
      drawn.push({ width, host })
    }
    await new Promise(done => setTimeout(done, 300))
    for (const { width, host } of drawn) {
      const edge = host.getBoundingClientRect().right
      const nodes = [...host.shadowRoot.querySelectorAll('div,span,button,img,iframe')]
      if (nodes.length === 0) said.errors.push(`${width}px 沒有畫出任何內容`)
      for (const node of nodes) {
        // 桌面版自己畫的分隔線會延伸到外框，只檢查有內容的元素。
        const hasContent = node.matches('button,img,iframe') || [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.data.trim())
        // 刻意截斷的文字（…）不算。
        let isClipped = false
        for (let up = node.parentElement; up; up = up.parentElement) isClipped ||= getComputedStyle(up).overflowX !== 'visible'
        const over = Math.round(node.getBoundingClientRect().right - edge)
        if (hasContent && !isClipped && over > 1) said.cut.push(`${width}px 寬時超出右側 ${over}px：${(node.textContent || node.tagName).slice(0, 30)}`)
      }
    }
  } catch (error) {
    said.errors.push(String(error.stack ?? error))
  }
  said.height = document.getElementById('app').getBoundingClientRect().height
  return said
}

async function serve(asar, renderer, scenes) {
  const css = asar.paths.filter(p => /^\/assets\/.*\.css$/.test(p))
  const index = asar.read('/index.html')?.toString() ?? ''
  const links = css.filter(p => index.includes(p)).map(p => `<link rel="stylesheet" href="${p}">`).join('')
  const page = `<!doctype html><html lang="zh-TW" data-app-host data-theme="claude" class="cds-root antialiased"><head><meta charset="utf-8">${links}</head><body class="bg-surface-1 text-primary font-sans"><div id="app" style="display:flex;gap:24px;align-items:flex-start;padding:12px;width:max-content"></div><script type="module">window.said=await (${paint})(${JSON.stringify(renderer.path)})</script></body></html>`
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    if (pathname === '/') return response.setHeader('content-type', 'text/html').end(page)
    if (pathname.startsWith('/scene/')) return response.end(JSON.stringify(scenes.filter(s => s.scene === basename(pathname))))
    const body = pathname === renderer.path ? renderer.source : asar.read(pathname)
    if (body === null) return response.writeHead(404).end()
    const type = { js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml' }[pathname.split('.').pop()]
    if (type) response.setHeader('content-type', type)
    response.end(body)
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return server
}

/** 開一個獨立的 Chrome：不用使用者的設定檔，也不能連到外部網路。 */
async function openChrome(work) {
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(work, 'chrome')}`, '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const gone = new Promise(done => child.once('exit', done))
    child.kill()
    await gone
  }
  try {
    const address = await new Promise((done, fail) => {
      let said = ''
      setTimeout(() => fail(new Error('Chrome 沒有啟動')), TIMEOUT_MS).unref()
      child.once('error', fail)
      child.stderr.on('data', data => {
        said += data
        const found = /DevTools listening on ws:\/\/([^/]+)/.exec(said)
        if (found) done(found[1])
      })
    })
    const openTab = async () => {
      const page = await (await fetch(`http://${address}/json/new?about:blank`, { method: 'PUT' })).json()
      const socket = new WebSocket(page.webSocketDebuggerUrl)
      await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('連不上 Chrome')) })
      const waiting = new Map()
      let last = 0
      socket.onmessage = event => {
        const { id, result, error } = JSON.parse(event.data)
        const wait = waiting.get(id)
        waiting.delete(id)
        if (error) wait?.fail(new Error(error.message))
        else wait?.done(result)
      }
      const send = (method, params = {}) => new Promise((done, fail) => {
        waiting.set(++last, { done, fail })
        socket.send(JSON.stringify({ id: last, method, params }))
      })
      return send
    }
    return { openTab, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function capture(send, url, width, file) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url })
  const until = Date.now() + TIMEOUT_MS
  for (;;) {
    await new Promise(done => setTimeout(done, 100))
    const { result } = await send('Runtime.evaluate', { expression: `location.href===${JSON.stringify(url)}&&window.said||null`, returnByValue: true })
    if (result.value) {
      const { data } = await send('Page.captureScreenshot', { clip: { x: 0, y: 0, width, height: Math.max(result.value.height, 40), scale: 1 }, captureBeyondViewport: true })
      writeFileSync(file, Buffer.from(data, 'base64'))
      return result.value
    }
    if (Date.now() > until) throw new Error(`${url} 等太久沒有畫完`)
  }
}

for (const [path, what] of [[ASAR, 'Claude 桌面版'], [CHROME, 'Google Chrome']]) if (!existsSync(path)) {
  console.error(`找不到${what}：${path}`)
  process.exit(1)
}
const work = mkdtempSync(join(tmpdir(), 'desktop-preview-'))
const target = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), 'desktop-preview-images-'))
mkdirSync(target, { recursive: true })
let server, chrome, hasProblem = false
try {
  const asar = openAsar(ASAR)
  const renderer = findRenderer(asar)
  const scenes = drawScenes(work)
  server = await serve(asar, renderer, scenes)
  chrome = await openChrome(work)
  const { port } = server.address()
  await Promise.all(['light', 'dark'].map(async mode => {
    const send = await chrome.openTab()
    for (const scene of new Set(scenes.map(s => s.scene))) {
      const widths = scene.startsWith('band') ? BAND_WIDTHS : PANE_WIDTHS
      const file = join(target, `${scene}-${mode}.png`)
      const { errors, cut } = await capture(send, `http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`, widths.reduce((sum, w) => sum + w + 24, 0), file)
      const problems = [...errors, ...cut]
      hasProblem ||= problems.length > 0
      console.log(`${problems.length ? '有問題' : '正常'}  ${file}${problems.map(p => `\n  ${p}`).join('')}`)
    }
  }))
} catch (error) {
  hasProblem = true
  console.error(error.message)
} finally {
  await chrome?.close()
  server?.close()
  server?.closeAllConnections()
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
process.exitCode = hasProblem ? 1 : 0
