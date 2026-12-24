// 對話框上方的小動物。動畫寫在 SVG 裡，不用計時器，才不會一直重畫上方 UI。
// 內容必須是固定字串：圖一變，動畫就會從頭播放。

/** 和「詳情」按鈕一樣高，上方 UI 才不會變高。 */
export const HEIGHT = 28

const BODY = '#c96f52'
const EYE = '#2b2320'

const rect = (x: number, y: number, width: number, height: number, fill: string, id = '') =>
  `<rect${id && ` class="${id}"`} x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`

// 放不下時整隻隱藏。沒有 `viewBox`，所以百分比和 `@media` 看的都是實際寬度。
const svg = (style: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${HEIGHT}" shape-rendering="crispEdges"><style>${style}@media (max-width:71px){.all{display:none}}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style><g class="all">${body}</g></svg>`

// 上面留 1px，跑步時往上跳才不會被切掉。
const LETTER = rect(13, 1, 17, 9, '#a9aaa0') + rect(14, 2, 15, 7, '#eeeee6') + rect(20, 4, 3, 3, '#c94b4b') + rect(19, 10, 5, 1, BODY)
const TORSO = rect(8, 11, 21, 12, BODY) + rect(3, 16, 5, 4, BODY) + rect(29, 12, 3, 3, BODY)
const LEGS = [9, 14, 20, 25].map((x, n) => rect(x, 22, 3, 6, BODY, n % 2 ? 'b' : 'a')).join('')

/** 頂著信封，從右邊跑到左邊，再轉身跑回來。 */
export const RUNNING = svg(
  '.go{transform:translateX(calc(100% - 34px));animation:go 10s linear infinite}' +
    '@keyframes go{50%{transform:translateX(0)}}' +
    '.turn{transform-origin:17px 0;animation:turn 10s step-end infinite}' +
    '@keyframes turn{50%{transform:scaleX(-1)}}' +
    '.a,.b,.bob{animation:step .32s step-end infinite}.b{animation-delay:-.16s}' +
    '@keyframes step{50%{transform:translateY(-1px)}}' +
    '.eye{animation:blink 3.2s step-end infinite}@keyframes blink{95%{opacity:0}}',
  `<g class="go"><g class="turn">${LEGS}<g class="bob">${LETTER}${TORSO}${rect(11, 14, 2, 3, EYE, 'eye')}${rect(22, 14, 2, 3, EYE, 'eye')}</g></g></g>`,
)

const z = (x: number, y: number, size: number, id: string) =>
  `<path class="z ${id}" d="M${x} ${y}h${size}l-${size} ${size}h${size}" fill="none" stroke="#8a8a8a" stroke-width="1.5" shape-rendering="auto"/>`

/** 趴在右邊打瞌睡，也就是開始跑的位置。 */
export const SLEEPING = svg(
  '.at{transform:translateX(calc(100% - 34px))}' +
    '.breath{transform-origin:0 28px;animation:breath 3.6s steps(3) infinite alternate}@keyframes breath{to{transform:scaleY(.9)}}' +
    '.z{animation:z 3.6s steps(12) infinite}.z2{animation-delay:-1.8s}' +
    '@keyframes z{0%{opacity:0;transform:translateY(3px)}30%,60%{opacity:1}100%{opacity:0;transform:translateY(-3px)}}',
  `<g class="at"><g class="breath">${rect(8, 16, 21, 12, BODY)}${rect(3, 22, 5, 4, BODY)}${rect(29, 24, 4, 3, BODY)}${rect(10, 21, 4, 1, EYE)}${rect(21, 21, 4, 1, EYE)}</g>${z(7, 8, 4, 'z1')}${z(1, 4, 3, 'z2')}</g>`,
)
