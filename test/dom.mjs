// 測試用的最小 DOM：只實作 web/ 用到的部分，不需要瀏覽器就能測試畫面內容和互動。
class Element {
  children = []
  parent = null
  attributes = {}
  listeners = {}
  scrollTop = 0
  scrollHeight = 0
  clientHeight = 0
  offsetWidth = 0

  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.dataset = {}
    this.style = { setProperty: (name, value) => (this.style[name] = value) }
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value)
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] = String(value)
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener
  }

  append(...items) {
    for (const item of items) {
      if (item instanceof Element) item.parent = this
      this.children.push(item)
    }
  }

  replaceChildren(...items) {
    for (const c of this.children) if (c instanceof Element) c.parent = null
    this.children = []
    this.append(...items)
  }

  contains(other) {
    for (let at = other; at; at = at.parent) if (at === this) return true
    return false
  }

  focus() {
    document.activeElement = this
  }

  get childElementCount() {
    return this.children.filter(c => c instanceof Element).length
  }

  get textContent() {
    return this.children.map(c => (c instanceof Element ? c.textContent : String(c))).join('')
  }

  *all() {
    for (const c of this.children) {
      if (!(c instanceof Element)) continue
      yield c
      yield* c.all()
    }
  }

  byKey(key) {
    return [...this.all()].find(e => e.dataset.key === key) ?? null
  }

  querySelector(selector) {
    return this.byKey(/^\[data-key="(.*)"\]$/.exec(selector)[1])
  }

  click() {
    this.focus()
    this.listeners.click({ target: this })
  }
}

export function installDom() {
  globalThis.document = { createElement: tag => new Element(tag), activeElement: null }
  globalThis.CSS = { escape: text => text }
  return new Element('div')
}
