// 對話框上方的小動物。動畫寫在 SVG 裡，不用計時器，才不會一直重畫上方 UI。
// 內容必須是固定字串：圖一變，動畫就會從頭播放。

/** 和「詳情」按鈕一樣高，上方 UI 才不會變高。 */
export const HEIGHT = 28

const BODY = '#c96f52'
const EYE = '#2b2320'
const POLE = '#a07a4a'
const NET = '#8fa6b8'
const BUG = '#4f9a5b'
const BUG_DARK = '#2f7a45'
const BUG_LEG = '#7f8a80'

const rect = (x: number, y: number, width: number, height: number, fill: string, id = '') =>
  `<rect${id && ` class="${id}"`} x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`

// 放不下時整個隱藏。沒有 `viewBox`，所以百分比和 `@media` 看的都是實際寬度。
const svg = (style: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${HEIGHT}" shape-rendering="crispEdges"><style>${style}@media (max-width:109px){.all{display:none}}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style><g class="all">${body}</g></svg>`

const TORSO = rect(8, 11, 21, 12, BODY) + rect(3, 16, 5, 4, BODY) + rect(29, 12, 3, 3, BODY)
const LEGS = [9, 14, 20, 25].map((x, n) => rect(x, 22, 3, 6, BODY, n % 2 ? 'b' : 'a')).join('')

/** 捕蟲網：桿子從背上往前伸，網子在 (x, y)。 */
const net = (id: string, x: number, y: number) =>
  `<g class="${id}"><path d="M14 12L${x + 8} ${y + 4}" stroke="${POLE}" stroke-width="2" shape-rendering="auto"/>` +
  `<rect x="${x + 0.5}" y="${y + 0.5}" width="8" height="7" fill="${NET}" fill-opacity=".3" stroke="${NET}"/>` +
  `<path d="M${x + 3.5} ${y + 1}v6M${x + 6.5} ${y + 1}v6M${x + 1} ${y + 4.5}h7" stroke="${NET}" stroke-width=".6"/></g>`

// 蟲子寬 10，頭朝左。
const INSECT =
  rect(2, 22, 7, 4, BUG) + rect(0, 23, 2, 2, BUG_DARK) + rect(5, 22, 1, 4, BUG_DARK) + rect(0, 21, 1, 2, BUG_LEG) +
  rect(3, 26, 1, 2, BUG_LEG, 'a') + rect(5, 26, 1, 2, BUG_LEG, 'b') + rect(7, 26, 1, 2, BUG_LEG, 'a')

/**
 * 拿著網子追蟲。蟲子一直在前面 4px；跑到底時從小動物頭上跳過去，小動物轉身往回追。
 * 小動物寬 34，蟲子寬 10，所以兩者每一趟都跑「整個寬度減 62px」，速度相同。
 */
export const RUNNING = svg(
  '.go{transform:translateX(calc(100% - 48px));animation:go 10s linear infinite}' +
    '@keyframes go{0%{transform:translateX(calc(100% - 48px))}46%,50%{transform:translateX(14px)}96%,to{transform:translateX(calc(100% - 48px))}}' +
    '.turn{transform-origin:17px 0;animation:turn 10s step-end infinite}' +
    '@keyframes turn{48%{transform:scaleX(-1)}98%{transform:none}}' +
    '.flee{transform:translateX(calc(100% - 62px));animation:flee 10s linear infinite}' +
    '@keyframes flee{0%{transform:translateX(calc(100% - 62px))}46%{transform:translateX(0)}50%{transform:translateX(52px)}96%{transform:translateX(calc(100% - 10px))}to{transform:translateX(calc(100% - 62px))}}' +
    '.hop{animation:hop 10s linear infinite}' +
    '@keyframes hop{0%,46%{transform:none}47%,49%{transform:translateY(-19px)}48%{transform:translateY(-21px)}50%,96%{transform:none}97%,99%{transform:translateY(-19px)}98%{transform:translateY(-21px)}to{transform:none}}' +
    '.face{transform-origin:5px 0;animation:turn 10s step-end infinite}' +
    '.a,.b,.bob{animation:step .32s step-end infinite}.b{animation-delay:-.16s}' +
    '@keyframes step{50%{transform:translateY(-1px)}}' +
    '.up{animation:swing .96s step-end infinite}.down{opacity:0;animation:strike .96s step-end infinite}' +
    '@keyframes swing{50%{opacity:0}}@keyframes strike{50%{opacity:1}}' +
    '.eye{animation:blink 3.2s step-end infinite}@keyframes blink{95%{opacity:0}}',
  `<g class="go"><g class="turn">${LEGS}<g class="bob">${TORSO}${rect(11, 14, 2, 3, EYE, 'eye')}${rect(22, 14, 2, 3, EYE, 'eye')}${net('up', 1, 1)}${net('down', -5, 6)}</g></g></g>` +
    `<g class="flee"><g class="hop"><g class="face">${INSECT}</g></g></g>`,
)

const z = (x: number, y: number, size: number, id: string) =>
  `<path class="z ${id}" d="M${x} ${y}h${size}l-${size} ${size}h${size}" fill="none" stroke="#8a8a8a" stroke-width="1.5" shape-rendering="auto"/>`

/** 趴在右邊打瞌睡，也就是開始跑的位置。 */
export const SLEEPING = svg(
  '.at{transform:translateX(calc(100% - 48px))}' +
    '.breath{transform-origin:0 28px;animation:breath 3.6s steps(3) infinite alternate}@keyframes breath{to{transform:scaleY(.9)}}' +
    '.z{animation:z 3.6s steps(12) infinite}.z2{animation-delay:-1.8s}' +
    '@keyframes z{0%{opacity:0;transform:translateY(3px)}30%,60%{opacity:1}100%{opacity:0;transform:translateY(-3px)}}',
  `<g class="at"><g class="breath">${rect(8, 16, 21, 12, BODY)}${rect(3, 22, 5, 4, BODY)}${rect(29, 24, 4, 3, BODY)}${rect(10, 21, 4, 1, EYE)}${rect(21, 21, 4, 1, EYE)}</g>${z(7, 8, 4, 'z1')}${z(1, 4, 3, 'z2')}</g>`,
)
