import { expect, test } from 'claude-code/testing'

import { MAX_SOURCE, pictureFrom, rasterLimit, targetFrom } from './picture'

const svg = (attributes: string, body = '<path d="M0 0h9"/>') => `<svg ${attributes}>${body}</svg>`
const NS = 'xmlns="http://www.w3.org/2000/svg"'
const sourceOf = (text: string) => pictureFrom('svg', text).source
const reasonOf = (text: string) => pictureFrom('svg', text).reason

test('點陣圖包成靠右、等比例、高 28px 的 SVG', () => {
  const { source } = pictureFrom('gif', 'R0lGODlhAQAB')
  expect(source).toContain('width="100%" height="28"')
  expect(source).toContain('preserveAspectRatio="xMaxYMid meet"')
  expect(source).toContain('href="data:image/gif;base64,R0lGODlhAQAB"')
})

test('依內容判斷格式', () => {
  const heads = { png: 'iVBORw0KGgoAAAAN', gif: 'R0lGODlhAQABAIAA', jpg: '/9j/4AAQSkZJRgAB', jpeg: '/9j/4AAQSkZJRgAB', webp: 'UklGRl4BAABXRUJQVlA4' } as const
  for (const [kind, data] of Object.entries(heads)) {
    expect(pictureFrom(kind as 'png', data).source).toContain(`;base64,${data}`)
    for (const wrong of ['', 'PHN2Zz48L3N2Zz4=', kind === 'gif' ? heads.png : heads.gif]) expect(pictureFrom(kind as 'png', wrong).source).toBe(undefined)
  }
})

test('點陣圖剛好在上限時放得下，再大就放不下', () => {
  const data = (bytes: number) => 'R0lGODlh'.padEnd(Math.ceil(bytes / 3) * 4, 'A')
  const limit = rasterLimit('gif')
  expect(limit).toBeGreaterThan(95 * 1024)
  expect(pictureFrom('gif', data(limit)).source!.length <= MAX_SOURCE).toBe(true)
  expect(pictureFrom('gif', data(limit + 1)).reason).toContain('95 KB')
})

test('SVG 改寫最外層的標籤，不多包一層，動畫才會播放', () => {
  const source = sourceOf(`\uFEFF<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "a" "b">\n<!-- <svg> -->\n${svg(`${NS} width="84px" height='56' style="color:red" preserveAspectRatio="none"`)}\n`)!
  expect(source.startsWith('<svg ')).toBe(true)
  expect(source).toContain('viewBox="0 0 84 56"')
  expect(source).toContain('style="color:red;width:100%!important;height:28px!important"')
  expect(source.match(/preserveAspectRatio="[^"]*"/g)).toEqual(['preserveAspectRatio="xMaxYMid meet"'])
  expect(source.match(/ (?:width|height)=/g)!.length).toBe(2)
  expect(source).toContain('<path d="M0 0h9"/></svg>')
})

test('SVG 保留原本的 viewBox，並補上漏寫的 xmlns；兩者都沒有就無法等比例縮放', () => {
  expect(sourceOf(svg('viewBox="1 2 3 4" width="10mm"'))).toContain('viewBox="1 2 3 4"')
  expect(sourceOf(svg('viewBox="1 2 3 4"'))).toContain(NS)
  expect(sourceOf(svg(`${NS} width="1in" height="48"`))).toContain('viewBox="0 0 96 48"')
  for (const size of ['', 'width="100%" height="100%"', 'width="0" height="5"']) expect(reasonOf(svg(`${NS} ${size}`))).toContain('viewBox')
})

test('桌面版畫不出來的 SVG 都擋下來', () => {
  const root = `${NS} viewBox="0 0 9 9"`
  const bad = [
    '', 'hello', '<html></html>', `<svg ${root}>`, `<svg ${root}><g></svg>`, `<svg ${root}/><svg ${root}/>`,
    svg(root, '<path d=M0/>'), svg(root, '<path d="a" d="b"/>'), svg(root, '<text>a & b</text>'), svg(root, '<text>&nbsp;</text>'),
    svg(root, '<use xlink:href="#a"/>'), svg(root, '<!-- a -- b -->'), svg(root, '1 < 2'), svg('xmlns="http://www.w3.org/1999/xhtml" viewBox="0 0 9 9"'),
    `<!DOCTYPE svg [<!ENTITY a "b">]>${svg(root)}`,
    svg(root, '<style>@font-face{src:url(data:font/woff2;base64,AA)}</style>'), svg(root, '<font/>'), svg(root, '<image href="data:image/svg+xml,x"/>'),
  ]
  expect(bad.filter(text => sourceOf(text) !== undefined)).toEqual([])
  expect(bad.filter(text => !reasonOf(text))).toEqual([])
})

test('常見的正常寫法都能用', () => {
  const root = `${NS} viewBox="0 0 9 9"`
  const good = [
    `<svg ${root}/>`, svg(root, '<style><![CDATA[g > path{fill:red}]]></style><g ><path d="M0"\n fill = \'red\' /></g>'),
    svg(`${root} xmlns:xlink="http://www.w3.org/1999/xlink"`, '<use xlink:href="#a"/>'), svg(root, '<text xml:space="preserve">a &amp; &#160;&#xA0; > 中文</text>'),
    svg(root, '<image href="data:image/png;base64,AA"/>'), svg(root, '<svg><rect/></svg>'),
  ]
  expect(good.filter(text => sourceOf(text) === undefined)).toEqual([])
})

test('被追的目標包成貼齊底部的小圖；SVG 也包成圖片，樣式才不會影響主角', () => {
  expect(targetFrom('gif', 'R0lGODlhAQAB').source).toBe('<image width="18" height="14" y="14" preserveAspectRatio="xMidYMax meet" href="data:image/gif;base64,R0lGODlhAQAB"/>')
  const text = svg(`${NS} viewBox="0 0 9 9"`, '<style>.cls-1{fill:red}</style>')
  const { source } = targetFrom('svg', 'PHN2Zz4=', text)
  expect(source).toContain('href="data:image/svg+xml;base64,PHN2Zz4="')
  expect(source!.includes('cls-1')).toBe(false)
  expect(targetFrom('gif', 'iVBORw0KGgo').reason).toContain('GIF')
  expect(targetFrom('svg', 'AA', '<svg>').reason).toContain('SVG')
  // 主角會自動補上 xmlns，但包成圖片時不改內容，所以要自己寫。
  expect(targetFrom('svg', 'AA', svg('viewBox="0 0 9 9"')).reason).toContain('xmlns')
})
