// 對話框上方的小動物。動畫寫在 SVG 裡，不用計時器，才不會一直重畫上方 UI。
// 內容必須是固定字串：圖一變，動畫就會從頭播放。

/** 和「詳情」按鈕一樣高，上方 UI 才不會變高。 */
export const HEIGHT = 28

const BODY = '#c96f52'
const EYE = '#2b2320'
const POLE = '#8a5a2b'
const NET = '#aed4ff'
const RIM = '#4f7590'
const MESH = '#6f9cc6'
const OPENING = '#d3e8ff'
const BUG = '#6cc04a'
const BUG_DARK = '#3f8a3a'
const BUG_FACE = '#a5e07a'
const BUG_TIP = '#f6c445'
const BLUSH = '#ff9eae'
const SHINE = '#ffffff'

const rect = (x: number, y: number, width: number, height: number, fill: string, id = '') =>
  `<rect${id && ` class="${id}"`} x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`

// 放不下時整個隱藏。沒有 `viewBox`，所以百分比和 `@media` 看的都是實際寬度。
const svg = (style: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${HEIGHT}" shape-rendering="crispEdges"><style>${style}@media (max-width:109px){.all{display:none}}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style><g class="all">${body}</g></svg>`

const TORSO = rect(8, 11, 21, 12, BODY) + rect(3, 16, 5, 4, BODY) + rect(29, 12, 3, 3, BODY)
const LEGS = [9, 14, 20, 25].map((x, n) => rect(x, 22, 3, 6, BODY, n % 2 ? 'b' : 'a')).join('')

const NET_COLORS: Record<string, string> = { R: RIM, O: OPENING, N: NET, M: MESH, P: POLE, Y: BUG_TIP }

// 捕蟲網：斜的網口朝前，網袋往後上方飄，木桿握在背上。每個字是一個像素，左上角在 (-5, 1)。
const NET_UP = [
  '.RRRMNNNMNNNMN',
  'ROOORMNMNMNMNMNM',
  'ROOOORMNNNMNNNMNN',
  'ROOOOORMNMNMNMNMN',
  '.ROOOORNMNNNMNNNM',
  '.ROOOOORNMNMNMNM',
  '..ROOOORNNMNNN',
  '...ROOORNMN',
  '....RRRPP',
  '.......PPPPP',
  '.........PPPYPP',
  '............YPPPP',
]
const NET_DOWN = [
  '',
  '...........MNMN',
  '.........NMNNNMN',
  '.......MNMNMNMNMN',
  '.....NNNMNNNMNNNM',
  '....NMNMNMNMNMNMN',
  '..RRRRMNNNMNNNMN',
  '.ROOOORRNMNMNMN',
  'ROOOOOOORNNNM',
  'ROOOOOOOORN',
  '.ROOOOOOORPPPPP',
  '..RRRRRRRPPPPYPPPP',
]

/** 同一列相鄰的同色像素合成一塊。 */
const net = (id: string, rows: string[]) =>
  `<g class="${id}">${rows
    .flatMap((row, y) => [...row.matchAll(/([A-Z])\1*/g)].map(run => rect(run.index - 5, y + 1, run[0].length, 1, NET_COLORS[run[0][0]!]!)))
    .join('')}</g>`

const bugEye = (x: number) => rect(x, 22, 2, 3, EYE) + rect(x, 22, 1, 1, SHINE)

// 蟲子寬 12、高 10，臉朝左：淺色圓臉、大眼睛、腮紅和微笑，背上是有斑點的殼。
const INSECT =
  [2, 4, 7, 9].map((x, n) => rect(x, 26, 1, 2, BUG_DARK, n % 2 ? 'b' : 'a')).join('') +
  '<g class="bob">' +
  rect(7, 20, 2, 7, BUG) + rect(9, 21, 2, 6, BUG) + rect(11, 23, 1, 3, BUG) +
  rect(10, 23, 1, 1, BUG_DARK) + rect(10, 25, 1, 1, BUG_DARK) +
  rect(2, 20, 6, 7, BUG_FACE) + rect(1, 21, 8, 5, BUG_FACE) +
  rect(1, 18, 1, 1, BUG_TIP) + rect(6, 18, 1, 1, BUG_TIP) + rect(2, 19, 1, 1, BUG_DARK) + rect(5, 19, 1, 1, BUG_DARK) +
  `<g class="eye wink">${bugEye(2)}${bugEye(6)}</g>` +
  rect(1, 25, 1, 1, BLUSH) + rect(8, 25, 1, 1, BLUSH) + rect(4, 25, 2, 1, EYE) +
  '</g>'

/**
 * 拿著網子追蟲。蟲子一直在前面 4px；跑到底時從小動物頭上跳過去，小動物轉身往回追。
 * 小動物寬 34，蟲子寬 12，所以兩者每一趟都跑「整個寬度減 66px」，速度相同。
 */
export const RUNNING = svg(
  '.go{transform:translateX(calc(100% - 50px));animation:go 10s linear infinite}' +
    '@keyframes go{0%{transform:translateX(calc(100% - 50px))}46%,50%{transform:translateX(16px)}96%,to{transform:translateX(calc(100% - 50px))}}' +
    '.turn{transform-origin:17px 0;animation:turn 10s step-end infinite}' +
    '@keyframes turn{48%{transform:scaleX(-1)}98%{transform:none}}' +
    '.flee{transform:translateX(calc(100% - 66px));animation:flee 10s linear infinite}' +
    '@keyframes flee{0%{transform:translateX(calc(100% - 66px))}46%{transform:translateX(0)}50%{transform:translateX(54px)}96%{transform:translateX(calc(100% - 12px))}to{transform:translateX(calc(100% - 66px))}}' +
    '.hop{animation:hop 10s linear infinite}' +
    '@keyframes hop{0%,46%{transform:none}47%,49%{transform:translateY(-15px)}48%{transform:translateY(-17px)}50%,96%{transform:none}97%,99%{transform:translateY(-15px)}98%{transform:translateY(-17px)}to{transform:none}}' +
    '.face{transform-origin:6px 0;animation:turn 10s step-end infinite}' +
    '.a,.b,.bob{animation:step .32s step-end infinite}.b{animation-delay:-.16s}' +
    '@keyframes step{50%{transform:translateY(-1px)}}' +
    '.up{animation:swing .96s step-end infinite}.down{opacity:0;animation:strike .96s step-end infinite}' +
    '@keyframes swing{50%{opacity:0}}@keyframes strike{50%{opacity:1}}' +
    '.eye{animation:blink 3.2s step-end infinite}@keyframes blink{95%{opacity:0}}.wink{animation-delay:-1.3s}',
  `<g class="go"><g class="turn">${LEGS}<g class="bob">${TORSO}${rect(11, 14, 2, 3, EYE, 'eye')}${rect(22, 14, 2, 3, EYE, 'eye')}${net('up', NET_UP)}${net('down', NET_DOWN)}</g></g></g>` +
    `<g class="flee"><g class="hop"><g class="face">${INSECT}</g></g></g>`,
)

const z = (x: number, y: number, size: number, id: string) =>
  `<path class="z ${id}" d="M${x} ${y}h${size}l-${size} ${size}h${size}" fill="none" stroke="#8a8a8a" stroke-width="1.5" shape-rendering="auto"/>`

/** 趴在右邊打瞌睡，也就是開始跑的位置。 */
export const SLEEPING = svg(
  '.at{transform:translateX(calc(100% - 50px))}' +
    '.breath{transform-origin:0 28px;animation:breath 3.6s steps(3) infinite alternate}@keyframes breath{to{transform:scaleY(.9)}}' +
    '.z{animation:z 3.6s steps(12) infinite}.z2{animation-delay:-1.8s}' +
    '@keyframes z{0%{opacity:0;transform:translateY(3px)}30%,60%{opacity:1}100%{opacity:0;transform:translateY(-3px)}}',
  `<g class="at"><g class="breath">${rect(8, 16, 21, 12, BODY)}${rect(3, 22, 5, 4, BODY)}${rect(29, 24, 4, 3, BODY)}${rect(10, 21, 4, 1, EYE)}${rect(21, 21, 4, 1, EYE)}</g>${z(7, 8, 4, 'z1')}${z(1, 4, 3, 'z2')}</g>`,
)
