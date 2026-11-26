/**
 * Browser half of File Manager Plus.
 *
 * This half owns NO panel of its own: it extends the file tree that already
 * lives in the right Sidebar. Every capability arrives as a row-menu entry
 * (`ctx.betterSidebar.registerFileAction`) — cut, copy, paste, compress,
 * extract, open a database, edit a text file — and the two heavyweight
 * surfaces (a SQL console and a text editor) open as self-contained overlays
 * drawn with plain DOM, so the plugin needs no slot, no tab type, and no
 * `react-dom`.
 *
 * All real work happens in the Host half over `/api/file-manager-plus/<method>`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-file-manager-plus',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports

    /* ---------------- copy ---------------- */

    const NS = 'fileManagerPlus'
    const API = 'api/file-manager-plus'

    const zh = {
      'action.cut': '剪切',
      'action.copy': '复制',
      'action.paste': '粘贴到此处',
      'action.pasteHint': '粘贴到「{target}」',
      'action.compress': '压缩为压缩包…',
      'action.extract': '解压到此处',
      'action.extractTo': '解压到…',
      'action.database': '打开数据库',
      'action.text': '编辑这个文件',
      'clipboard.cut': '已剪切 {name}',
      'clipboard.copy': '已复制 {name}',
      'clipboard.cutMany': '已剪切 {count} 项',
      'clipboard.copyMany': '已复制 {count} 项',
      'clipboard.empty': '剪贴板是空的',
      'done.paste': '已粘贴 {count} 项到 {target}',
      'done.compress': '已生成 {name}',
      'done.extract': '已解压 {count} 项到 {target}',
      'done.save': '已保存 {name}',
      'error.title': '操作失败',
      'error.what': '{what}：{message}',
      'opening': '正在打开 {name}…',
      'dialog.compress.title': '压缩「{name}」',
      'dialog.compress.name': '压缩包文件名',
      'dialog.compress.format': '格式',
      'dialog.compress.overwrite': '覆盖同名压缩包',
      'dialog.extract.title': '解压「{name}」',
      'dialog.extract.destination': '解压到（相对工作区根目录）',
      'dialog.extract.overwrite': '覆盖同名文件',
      'dialog.ok': '确定',
      'dialog.cancel': '取消',
      'dialog.required': '请填写这一项',
      'panel.close': '关闭',
      'db.total': '共 {count} 行',
      'db.view': '视图',
      'db.tabData': '数据',
      'db.tabSchema': '结构',
      'db.newRow': '新增行',
      'db.editRow': '编辑',
      'db.deleteRow': '删除',
      'db.deleteRowConfirm': '删除选中的这一行？',
      'db.newTable': '新建表',
      'db.dropTable': '删除表',
      'db.renameTable': '重命名',
      'db.dropConfirm': '删除表 {table}？其中的数据会一起消失，且无法恢复。',
      'db.dropped': '已删除 {table}',
      'db.renamed': '已重命名为 {table}',
      'db.inserted': '已新增 1 行',
      'db.updated': '已保存',
      'db.deleted': '已删除 1 行',
      'db.noKey': '这张表既没有 rowid 也没有主键，只能通过 SQL 修改。',
      'db.columnName': '列名',
      'db.type': '类型',
      'db.default': '默认值',
      'db.columns': '列（至少一列）',
      'db.tableName': '表名',
      'db.addColumn': '添加一列',
      'db.perPage': '行/页',
      'db.advanced': '高级：SQL',
      'db.title': '数据库管理',
      'db.tables': '表与视图',
      'db.refresh': '刷新',
      'db.sql': 'SQL（可多选执行；写操作会立即生效）',
      'db.run': '执行',
      'db.running': '执行中…',
      'db.empty': '数据库里还没有表',
      'db.pick': '选择左侧的表，或直接写一条 SQL。',
      'db.rows': '{count} 行',
      'db.elapsed': '{ms} ms',
      'db.noTables': '这个文件看起来不是 SQLite 数据库，或者还没有任何表。',
      'editor.title': '编辑',
      'editor.save': '保存',
      'editor.saved': '已保存',
      'editor.dirty': '未保存',
      'editor.tooLarge': '文件太大，无法在此编辑。',
      'needSession': '这个文件树没有绑定会话，无法确定工作区目录。',
      'async.hint': '正在处理…',
    }

    const en = {
      'action.cut': 'Cut',
      'action.copy': 'Copy',
      'action.paste': 'Paste here',
      'action.pasteHint': 'Paste into "{target}"',
      'action.compress': 'Compress to archive…',
      'action.extract': 'Extract here',
      'action.extractTo': 'Extract to…',
      'action.database': 'Open database',
      'action.text': 'Edit this file',
      'clipboard.cut': 'Cut {name}',
      'clipboard.copy': 'Copied {name}',
      'clipboard.cutMany': 'Cut {count} item(s)',
      'clipboard.copyMany': 'Copied {count} item(s)',
      'clipboard.empty': 'The clipboard is empty',
      'done.paste': 'Pasted {count} item(s) into {target}',
      'done.compress': 'Created {name}',
      'done.extract': 'Extracted {count} item(s) into {target}',
      'done.save': 'Saved {name}',
      'error.title': 'Action failed',
      'error.what': '{what}: {message}',
      'opening': 'Opening {name}…',
      'dialog.compress.title': 'Compress "{name}"',
      'dialog.compress.name': 'Archive name',
      'dialog.compress.format': 'Format',
      'dialog.compress.overwrite': 'Overwrite an existing archive',
      'dialog.extract.title': 'Extract "{name}"',
      'dialog.extract.destination': 'Destination (relative to the workspace root)',
      'dialog.extract.overwrite': 'Overwrite existing files',
      'dialog.ok': 'OK',
      'dialog.cancel': 'Cancel',
      'dialog.required': 'This field is required',
      'panel.close': 'Close',
      'db.total': '{count} rows',
      'db.view': 'view',
      'db.tabData': 'Data',
      'db.tabSchema': 'Schema',
      'db.newRow': 'New row',
      'db.editRow': 'Edit',
      'db.deleteRow': 'Delete',
      'db.deleteRowConfirm': 'Delete this row?',
      'db.newTable': 'New table',
      'db.dropTable': 'Drop table',
      'db.renameTable': 'Rename',
      'db.dropConfirm': 'Drop table {table}? All of its data goes with it, permanently.',
      'db.dropped': 'Dropped {table}',
      'db.renamed': 'Renamed to {table}',
      'db.inserted': 'Added one row',
      'db.updated': 'Saved',
      'db.deleted': 'Deleted one row',
      'db.noKey': 'This table has neither a rowid nor a primary key, so rows can only be changed through SQL.',
      'db.columnName': 'Column',
      'db.type': 'Type',
      'db.default': 'Default',
      'db.columns': 'Columns (at least one)',
      'db.tableName': 'Table name',
      'db.addColumn': 'Add a column',
      'db.perPage': 'per page',
      'db.advanced': 'Advanced: SQL',
      'db.title': 'Database',
      'db.tables': 'Tables and views',
      'db.refresh': 'Refresh',
      'db.sql': 'SQL (one statement; writes apply immediately)',
      'db.run': 'Run',
      'db.running': 'Running…',
      'db.empty': 'This database has no tables yet',
      'db.pick': 'Pick a table on the left, or write SQL.',
      'db.rows': '{count} rows',
      'db.elapsed': '{ms} ms',
      'db.noTables': 'This file does not look like a SQLite database, or has no tables.',
      'editor.title': 'Edit',
      'editor.save': 'Save',
      'editor.saved': 'Saved',
      'editor.dirty': 'Unsaved',
      'editor.tooLarge': 'This file is too large to edit here.',
      'needSession': 'This file tree has no session, so the workspace directory is unknown.',
      'async.hint': 'Working…',
    }

    const chinese = typeof navigator === 'object' && /^zh/i.test(String(navigator.language ?? ''))
    const table = chinese ? zh : en
    /**
     * Localize one key.
     * @param {string} key - Dictionary key.
     * @returns {string} The copy, or the key itself.
     */
    const t = key => table[key] ?? zh[key] ?? key
    /**
     * Localize one key and fill its `{placeholders}`.
     * @param {string} key - Dictionary key.
     * @param {Record<string, unknown>} values - Placeholder values.
     * @returns {string} The filled copy.
     */
    const tf = (key, values) => t(key).replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole))

    /* ---------------- host API ---------------- */

    const carrier = typeof globalThis.__DSH_TRANSPORT__ === 'object' && globalThis.__DSH_TRANSPORT__ !== null
      ? globalThis.__DSH_TRANSPORT__.fetch
      : undefined

    /** Error carrying the Host's `code`, so callers can branch on it. */
    class HostError extends Error {
      constructor(code, message) {
        super(message)
        this.code = code
      }
    }

    /**
     * Call one Host method.
     * @param {string} method - Method name.
     * @param {Record<string, unknown>} payload - Arguments, including `sessionId`.
     * @returns {Promise<any>} The resolved value.
     * @throws {HostError} With the Host's code and message.
     */
    async function call(method, payload) {
      const url = new URL(`${API}/${method}`, document.baseURI)
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }
      const response = carrier === undefined ? await fetch(url, init) : await carrier(url.href, init)
      let body
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
      if (body !== undefined && body !== null && body.ok === true) return body.value
      const error = body !== undefined && body !== null && body.error !== undefined ? body.error : undefined
      if (error !== undefined) throw new HostError(String(error.code ?? 'error'), String(error.message ?? 'request failed'))
      throw new HostError(`http-${String(response.status)}`, `HTTP ${String(response.status)}`)
    }

    /* ---------------- paths (browser side) ---------------- */

    const ARCHIVE_RE = /\.(zip|7z|rar|tar|tgz|tbz2?|txz|tar\.gz|tar\.bz2|tar\.xz|cab|iso)$/i
    const DATABASE_RE = /\.(db|db3|sqlite|sqlite3)$/i
    const TEXT_RE = /\.(sql|txt|md|markdown|json|jsonl|js|mjs|cjs|ts|tsx|jsx|css|html|htm|yml|yaml|toml|ini|cfg|conf|env|log|csv|tsv|xml|sh|bash|py|rs|go|java|kt|c|h|cpp|hpp)$/i

    /** @param {string} path - Absolute path. @returns {string} */
    const baseName = path => path.slice(path.lastIndexOf('/') + 1)
    /** @param {string} path - Absolute path. @returns {string} */
    const parentOf = path => {
      const at = path.lastIndexOf('/')
      return at <= 0 ? '/' : path.slice(0, at)
    }
    /** @param {string} path - Absolute path. @returns {string} */
    const withoutArchiveExt = path => path.replace(ARCHIVE_RE, '')
    /** @param {string} name - Archive name. @returns {'zip'|'7z'|'tar.gz'|undefined} */
    const formatOfName = name => {
      const lower = name.toLowerCase()
      if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz'
      if (lower.endsWith('.zip')) return 'zip'
      if (lower.endsWith('.7z')) return '7z'
      return undefined
    }
    /** @param {number} bytes - Byte count. @returns {string} */
    const humanSize = bytes => {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return ''
      if (bytes < 1024) return `${String(bytes)} B`
      const units = ['KiB', 'MiB', 'GiB', 'TiB']
      let value = bytes / 1024
      let unit = 0
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit += 1
      }
      return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`
    }

    /* ---------------- clipboard ---------------- */

    /** The rows the user cut or copied: they may live in another project. */
    let clipboard

    /** Selector for one tree row (the class is a CSS-module hash, prefix kept). */
    const ROW_SELECTOR = '[class*="explorerRow"]'
    /** Selector for the ONLY pane drag selection may start in: the file tree body. */
    const TREE_BODY_SELECTOR = '[class*="_explorerBody"]'

    /**
     * The rows the menu action should act on.
     *
     * The tree keeps its own multi-selection and VSCode's right-click rule: a
     * right-click INSIDE the selection keeps the whole batch. The registry hands
     * one `path`, so the batch is read back from the rows themselves.
     * @param {{ path: string, root?: string }} row - The clicked row.
     * @returns {string[]} Absolute paths, the clicked row first.
     */
    function selectionOf(row) {
      const paths = []
      const root = typeof row.root === 'string' ? row.root.replace(/\/+$/, '') : ''
      for (const element of document.querySelectorAll('[data-dsh-selected="true"]')) {
        const path = element.title
        if (typeof path !== 'string' || path === '') continue
        if (root !== '' && !path.startsWith(`${root}/`)) continue
        paths.push(path)
      }
      return paths.includes(row.path) ? paths : [row.path]
    }

    /* ---------------- DOM plumbing ---------------- */

    const CSS = `
      .fmp-layer { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center;
        background: color-mix(in srgb, #000 45%, transparent); font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .fmp-card { display: flex; flex-direction: column; width: min(1080px, 92vw); max-height: 86vh; border-radius: 12px;
        background: var(--fmp-surface, #ffffff); color: var(--fmp-ink, #1b1d21); box-shadow: 0 24px 64px rgba(0,0,0,.35);
        border: 1px solid rgba(127,127,127,.22); overflow: hidden; }
      .fmp-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid rgba(127,127,127,.18); }
      .fmp-title { font-weight: 600; font-size: 13px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .fmp-x { border: 0; background: transparent; color: inherit; font-size: 16px; line-height: 1; cursor: pointer; padding: 4px 8px; border-radius: 6px; }
      .fmp-x:hover { background: rgba(127,127,127,.16); }
      .fmp-body { flex: 1; min-height: 0; display: flex; gap: 0; }
      .fmp-col { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
      .fmp-side { width: 210px; border-right: 1px solid rgba(127,127,127,.18); overflow: auto; padding: 6px; }
      .fmp-main { flex: 1; padding: 8px 10px; gap: 8px; }
      .fmp-btn { border: 1px solid rgba(127,127,127,.32); background: transparent; color: inherit; border-radius: 7px;
        padding: 5px 11px; font: inherit; cursor: pointer; }
      .fmp-btn:hover:not(:disabled) { background: rgba(127,127,127,.14); }
      .fmp-btn:disabled { opacity: .5; cursor: default; }
      .fmp-btn.primary { background: #3b6ef6; border-color: #3b6ef6; color: #fff; }
      .fmp-btn.primary:hover:not(:disabled) { background: #2f5fe0; }
      .fmp-row { display: flex; align-items: center; gap: 8px; }
      .fmp-item { display: block; width: 100%; text-align: left; border: 0; background: transparent; color: inherit;
        font: inherit; padding: 5px 8px; border-radius: 6px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .fmp-item:hover { background: rgba(127,127,127,.14); }
      .fmp-item[data-active="1"] { background: rgba(59,110,246,.16); }
      .fmp-ta { width: 100%; flex: 1; min-height: 120px; resize: none; box-sizing: border-box; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
        padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(127,127,127,.3); background: rgba(127,127,127,.06); color: inherit; }
      .fmp-scroll { overflow: auto; min-height: 0; flex: 1; border: 1px solid rgba(127,127,127,.2); border-radius: 8px; }
      .fmp-table { border-collapse: collapse; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; width: max-content; min-width: 100%; }
      .fmp-table th, .fmp-table td { text-align: left; padding: 4px 10px; border-bottom: 1px solid rgba(127,127,127,.16); white-space: pre; }
      .fmp-table th { position: sticky; top: 0; background: var(--fmp-surface, #fff); font-weight: 600; }
      .fmp-status { font-size: 12px; opacity: .78; min-height: 18px; }
      .fmp-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
      .fmp-field > span { font-size: 12px; opacity: .8; }
      .fmp-field input[type="text"], .fmp-field select { font: inherit; padding: 6px 9px; border-radius: 7px;
        border: 1px solid rgba(127,127,127,.32); background: rgba(127,127,127,.06); color: inherit; }
      .fmp-check { display: flex; align-items: center; gap: 7px; font-size: 12px; margin-bottom: 12px; }
      .fmp-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
      .fmp-toast-wrap { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 2147483100;
        display: flex; flex-direction: column; gap: 8px; align-items: center; pointer-events: none; }
      .fmp-toast { max-width: 70vw; padding: 8px 14px; border-radius: 10px; font: 13px/1.4 system-ui, -apple-system, sans-serif;
        color: #fff; background: rgba(24,26,30,.94); box-shadow: 0 8px 24px rgba(0,0,0,.28); }
      .fmp-toast[data-kind="error"] { background: #c8372d; }
      [data-fmp-hit] { outline: 1px solid #3b6ef6; outline-offset: -1px; }
      .fmp-marquee { position: fixed; z-index: 2147482900; pointer-events: none; border: 1px solid #3b6ef6;
        background: rgba(59,110,246,.14); border-radius: 2px; }
    `

    let styleDone = false
    /** Install the stylesheet once. @returns {void} */
    function ensureStyle() {
      if (styleDone || typeof document !== 'object') return
      styleDone = true
      const tag = document.createElement('style')
      tag.id = 'file-manager-plus-style'
      tag.textContent = CSS
      document.head.append(tag)
    }

    /**
     * Create one element.
     * @param {string} tag - Tag name.
     * @param {Record<string, any>} [props] - Attributes; `style` may be a string.
     * @param {Array<Node|string|null|undefined>} [children] - Children.
     * @returns {HTMLElement} The element.
     */
    function el(tag, props = {}, children = []) {
      const node = document.createElement(tag)
      for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === null) continue
        if (key === 'class') node.className = String(value)
        else if (key === 'text') node.textContent = String(value)
        else if (key === 'on') {
          for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler)
        } else if (key in node) node[key] = value
        else node.setAttribute(key, String(value))
      }
      for (const child of children) {
        if (child === undefined || child === null) continue
        node.append(typeof child === 'string' ? document.createTextNode(child) : child)
      }
      return node
    }

    /**
     * Whether a value is an element, without `instanceof` (which lies across
     * realms: the tree may live in a different frame's constructor graph).
     * @param {unknown} node - Candidate node.
     * @returns {boolean} True for element nodes.
     */
    const isElement = node => node !== null && typeof node === 'object' && node.nodeType === 1

    /** Toasts, bottom-centre, non-blocking. */
    function toast(message, kind = 'info', ms = 2400) {
      if (typeof document !== 'object') return
      ensureStyle()
      let wrap = document.querySelector('.fmp-toast-wrap')
      if (wrap === null) {
        wrap = el('div', { class: 'fmp-toast-wrap' })
        document.body.append(wrap)
      }
      const pill = el('div', { class: 'fmp-toast', 'data-kind': kind, text: message })
      wrap.append(pill)
      setTimeout(() => {
        pill.remove()
        if (wrap !== null && wrap.childElementCount === 0) wrap.remove()
      }, ms)
    }

    /**
     * Open one modal card.
     * @param {{ title: string, body: () => HTMLElement, footer?: () => HTMLElement, width?: string }} spec - Card shape.
     * @returns {{ card: HTMLElement, close: () => void }} The mounted card.
     */
    function modal(spec) {
      ensureStyle()
      const close = () => {
        layer.remove()
        document.removeEventListener('keydown', onKey, true)
      }
      const onKey = event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }
      const title = el('div', { class: 'fmp-title', text: spec.title })
      const head = el('div', { class: 'fmp-head' }, [
        title,
        el('button', { class: 'fmp-x', type: 'button', title: t('panel.close'), text: '✕', on: { click: close } }),
      ])
      const body = spec.body()
      const card = el('div', { class: 'fmp-card' }, spec.footer === undefined ? [head, body] : [head, body, spec.footer()])
      if (spec.width !== undefined) card.style.width = spec.width
      const layer = el('div', {
        class: 'fmp-layer',
        on: {
          mousedown: event => {
            if (event.target === layer) close()
          },
        },
      }, [card])
      document.body.append(layer)
      document.addEventListener('keydown', onKey, true)
      return { card, close }
    }

    /**
     * Ask for a few fields.
     * @param {string} title - Dialog title.
     * @param {Array<{key: string, label: string, type?: 'text'|'select'|'checkbox', value?: string|boolean, options?: Array<{value: string, label: string}>}>} fields - Fields.
     * @returns {Promise<Record<string, any>|undefined>} Values, or undefined when cancelled.
     */
    function ask(title, fields) {
      return new Promise(resolve => {
        let settled = false
        const finish = values => {
          if (settled) return
          settled = true
          handle.close()
          resolve(values)
        }
        const controls = fields.map(field => {
          if (field.type === 'select') {
            const select = el('select', {}, [])
            for (const option of field.options ?? []) {
              select.append(el('option', { value: option.value, text: option.label }))
            }
            select.value = String(field.value ?? '')
            return { field, node: select }
          }
          if (field.type === 'checkbox') {
            const box = el('input', { type: 'checkbox' })
            box.checked = field.value === true
            return { field, node: box }
          }
          const input = el('input', { type: 'text' })
          input.value = String(field.value ?? '')
          return { field, node: input }
        })
        const rows = controls.map(control => el('label', { class: 'fmp-field' }, [
          el('span', { text: control.field.label }),
          control.node,
        ]))
        const error = el('div', { class: 'fmp-status', style: 'color:#c8372d' })
        const submit = () => {
          const values = {}
          for (const control of controls) {
            const { field, node } = control
            if (field.type === 'checkbox') values[field.key] = node.checked
            else {
              const value = String(node.value).trim()
              if (value === '' && field.type !== 'select') {
                error.textContent = t('dialog.required')
                node.focus()
                return
              }
              values[field.key] = value
            }
          }
          finish(values)
        }
        // Every control is a plain button: a real <form> would submit—and reload
        // the page—the moment a `type=submit` button were clicked.
        const body = el('div', { class: 'fmp-col fmp-main', style: 'padding:16px 18px' }, [
          ...rows,
          error,
          el('div', { class: 'fmp-actions' }, [
            el('button', { class: 'fmp-btn', type: 'button', text: t('dialog.cancel'), on: { click: () => finish(undefined) } }),
            el('button', { class: 'fmp-btn primary', type: 'button', text: t('dialog.ok'), on: { click: submit } }),
          ]),
        ])
        const handle = modal({ title, body: () => body, width: 'min(460px, 92vw)' })
        for (const control of controls) {
          if (control.field.type === 'select' || control.field.type === 'checkbox') continue
          control.node.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          })
        }
        const first = controls[0]?.node
        if (first !== undefined) {
          setTimeout(() => {
            first.focus()
            if (first.select !== undefined) first.select()
          }, 30)
        }
      })
    }

    /**
     * Render a result set.
     * @param {{ columns?: string[], rows?: any[][] }} table - Host table result.
     * @returns {HTMLElement} The scrollable grid.
     */
    function renderTable(table) {
      const columns = table.columns ?? []
      const rows = table.rows ?? []
      const head = el('tr', {}, columns.map(column => el('th', { text: column })))
      const body = rows.map(row => el('tr', {}, row.map(cell => el('td', { text: cell === null ? 'NULL' : String(cell) }))))
      const grid = el('table', { class: 'fmp-table' }, [el('thead', {}, [head]), el('tbody', {}, body)])
      return el('div', { class: 'fmp-scroll' }, [grid])
    }

    /* ---------------- database console ---------------- */

    /**
     * The columns a grid shows: everything except the synthetic rowid.
     * @param {{ names: string[], rowid: boolean }} page - One page.
     * @returns {{ index: number, name: string }[]} Visible columns and their row index.
     */
    function visibleColumns(page) {
      return page.names
        .map((name, index) => ({ index, name }))
        .filter(column => column.name !== '__fm_rowid__')
    }

    /**
     * Render one cell for display.
     * @param {unknown} value - JSON-safe cell value.
     * @returns {string} Display text.
     */
    function cellText(value) {
      if (value === null || value === undefined) return 'NULL'
      if (typeof value === 'object' && value !== null && 'base64' in value) return `[BLOB ${String(value.bytes ?? 0)} B]`
      return String(value)
    }

    /**
     * The key that addresses one row.
     * @param {any} page - The page the row came from.
     * @param {unknown[]} row - The row.
     * @returns {Record<string, unknown>|undefined} A key the Host accepts, or undefined.
     */
    function keyOf(page, row) {
      if (page.rowid === true) {
        const at = page.names.indexOf('__fm_rowid__')
        return at === -1 ? undefined : { rowid: row[at] }
      }
      const primary = (page.columns ?? []).filter(column => column.primaryKey)
      if (primary.length === 0) return undefined
      const key = {}
      for (const column of primary) {
        const at = page.names.indexOf(column.name)
        if (at === -1) return undefined
        key[column.name] = row[at]
      }
      return key
    }

    /**
     * Ask one yes/no question.
     * @param {string} title - Dialog title.
     * @param {string} message - Body copy.
     * @param {string} okLabel - Confirm label.
     * @returns {Promise<boolean>} True when confirmed.
     */
    function confirmDialog(title, message, okLabel) {
      return new Promise(resolve => {
        let settled = false
        const finish = value => {
          if (settled) return
          settled = true
          handle.close()
          resolve(value)
        }
        const body = el('div', { class: 'fmp-col fmp-main', style: 'padding:16px 18px' }, [
          el('div', { class: 'fmp-status', style: 'white-space:pre-wrap', text: message }),
          el('div', { class: 'fmp-actions' }, [
            el('button', { class: 'fmp-btn', type: 'button', text: t('dialog.cancel'), on: { click: () => finish(false) } }),
            el('button', { class: 'fmp-btn primary', type: 'button', text: okLabel, on: { click: () => finish(true) } }),
          ]),
        ])
        const handle = modal({ title, body: () => body, width: 'min(440px, 92vw)' })
      })
    }

    /**
     * Edit (or add) one row through a form built from the table's own schema.
     * @param {object} spec - Dialog shape.
     * @param {'insert'|'edit'} spec.mode - Which write to perform.
     * @param {any} spec.page - The page being shown.
     * @param {unknown[]|undefined} spec.row - The row for `edit`.
     * @param {(payload: { values: Record<string, unknown>, key?: Record<string, unknown> }) => Promise<void>} spec.submit - The write.
     * @returns {void}
     */
    function openRowEditor({ mode, page, row, submit }) {
      const columns = (page.columns ?? []).filter(column => column.name !== '__fm_rowid__')
      const controls = columns.map(column => {
        const at = page.names.indexOf(column.name)
        const current = mode === 'edit' && at !== -1 && row !== undefined ? row[at] : null
        const isNull = current === null || current === undefined
        const input = el('input', { type: 'text', placeholder: column.type })
        input.value = isNull ? '' : cellText(current)
        input.disabled = isNull && mode === 'edit'
        const nullBox = el('input', { type: 'checkbox' })
        nullBox.checked = isNull && mode === 'edit'
        nullBox.addEventListener('change', () => {
          input.disabled = nullBox.checked
          if (nullBox.checked) input.value = ''
        })
        const line = el('label', { class: 'fmp-field' }, [
          el('span', { text: `${column.name}${column.primaryKey ? ' · PK' : ''}${column.notNull ? ' · NOT NULL' : ''}${column.type !== '' ? ` · ${column.type}` : ''}` }),
          el('div', { class: 'fmp-row' }, [input, nullBox, el('span', { class: 'fmp-status', text: 'NULL' })]),
        ])
        return { column, input, nullBox, line }
      })
      const error = el('div', { class: 'fmp-status', style: 'color:#c8372d' })
      const save = el('button', {
        class: 'fmp-btn primary',
        type: 'button',
        text: t('editor.save'),
        on: {
          click: () => {
            const values = {}
            for (const control of controls) {
              if (control.nullBox.checked) values[control.column.name] = null
              else values[control.column.name] = control.input.value
            }
            save.disabled = true
            error.textContent = ''
            const key = mode === 'edit' && row !== undefined ? keyOf(page, row) : undefined
            void submit({ values, key }).then(() => handle.close()).catch(failure => {
              save.disabled = false
              error.textContent = failure instanceof Error ? failure.message : String(failure)
            })
          },
        },
      })
      const body = el('div', { class: 'fmp-col fmp-main', style: 'padding:14px 18px;overflow:auto' }, [
        ...controls.map(control => control.line),
        error,
        el('div', { class: 'fmp-actions' }, [
          el('button', { class: 'fmp-btn', type: 'button', text: t('dialog.cancel'), on: { click: () => handle.close() } }),
          save,
        ]),
      ])
      const title = mode === 'insert' ? `${t('db.newRow')} · ${page.table}` : `${t('db.editRow')} · ${page.table}`
      const handle = modal({ title, body: () => body, width: 'min(520px, 94vw)' })
    }

    /**
     * Create a table by describing its columns.
     * @param {(columns: object[], name: string) => Promise<void>} submit - The write.
     * @returns {void}
     */
    function openCreateTable(submit) {
      const nameInput = el('input', { type: 'text', placeholder: 'people' })
      const rowsHost = el('div', { class: 'fmp-col', style: 'gap:8px' })
      const error = el('div', { class: 'fmp-status', style: 'color:#c8372d' })
      const addField = () => {
        const columnName = el('input', { type: 'text', placeholder: t('db.columnName') })
        const typeSelect = el('select', {}, [
          el('option', { value: 'TEXT', text: 'TEXT' }),
          el('option', { value: 'INTEGER', text: 'INTEGER' }),
          el('option', { value: 'REAL', text: 'REAL' }),
          el('option', { value: 'BLOB', text: 'BLOB' }),
          el('option', { value: 'BOOLEAN', text: 'BOOLEAN' }),
          el('option', { value: 'DATETIME', text: 'DATETIME' }),
        ])
        const pk = el('input', { type: 'checkbox', title: 'PRIMARY KEY' })
        const notNull = el('input', { type: 'checkbox', title: 'NOT NULL' })
        const remove = el('button', { class: 'fmp-btn', type: 'button', text: '✕', on: { click: () => line.remove() } })
        const line = el('div', { class: 'fmp-row' }, [
          columnName,
          typeSelect,
          el('span', { class: 'fmp-status', text: 'PK' }),
          pk,
          el('span', { class: 'fmp-status', text: 'NOT NULL' }),
          notNull,
          remove,
        ])
        rowsHost.append(line)
      }
      addField()
      const create = el('button', {
        class: 'fmp-btn primary',
        type: 'button',
        text: t('db.newTable'),
        on: {
          click: () => {
            const columns = []
            for (const line of rowsHost.children) {
              const inputs = line.querySelectorAll('input[type="text"], select')
              const checks = line.querySelectorAll('input[type="checkbox"]')
              const name = inputs[0].value.trim()
              if (name === '') continue
              columns.push({
                name,
                type: inputs[1].value,
                primaryKey: checks[0].checked,
                notNull: checks[1].checked,
              })
            }
            if (nameInput.value.trim() === '' || columns.length === 0) {
              error.textContent = t('dialog.required')
              return
            }
            create.disabled = true
            void submit(columns, nameInput.value.trim()).then(() => handle.close()).catch(failure => {
              create.disabled = false
              error.textContent = failure instanceof Error ? failure.message : String(failure)
            })
          },
        },
      })
      const body = el('div', { class: 'fmp-col fmp-main', style: 'padding:14px 18px;overflow:auto' }, [
        el('label', { class: 'fmp-field' }, [el('span', { text: t('db.tableName') }), nameInput]),
        el('div', { class: 'fmp-status', text: t('db.columns') }),
        rowsHost,
        el('div', { class: 'fmp-row', style: 'margin-top:10px' }, [
          el('button', { class: 'fmp-btn', type: 'button', text: t('db.addColumn'), on: { click: addField } }),
        ]),
        error,
        el('div', { class: 'fmp-actions' }, [
          el('button', { class: 'fmp-btn', type: 'button', text: t('dialog.cancel'), on: { click: () => handle.close() } }),
          create,
        ]),
      ])
      const handle = modal({ title: t('db.newTable'), body: () => body, width: 'min(560px, 94vw)' })
    }

    /**
     * Open the database console for one file.
     *
     * Visual first: pick a table, page through it, sort it, edit one row, add
     * one row, create/rename/drop tables — all from the grid. SQL is still
     * there, collapsed under "高级", for what a grid cannot express.
     * @param {string} sessionId - Owning Session.
     * @param {string} path - Absolute database path.
     * @returns {void}
     */
    function openDatabase(sessionId, path) {
      const state = {
        tables: [],
        table: undefined,
        kind: 'table',
        tab: 'data',
        limit: 100,
        offset: 0,
        orderBy: undefined,
        direction: 'asc',
        page: undefined,
        sql: '',
      }

      const sidebar = el('div', { class: 'fmp-col fmp-side' })
      const header = el('div', { class: 'fmp-row', style: 'padding:8px 10px;border-bottom:1px solid rgba(127,127,127,.18)' })
      const content = el('div', { class: 'fmp-scroll' })
      const status = el('div', { class: 'fmp-status', style: 'padding:4px 10px' })
      const sqlPanel = el('div', { class: 'fmp-col', style: 'padding:8px 10px;border-top:1px solid rgba(127,127,127,.18);gap:6px' })
      const sqlArea = el('textarea', { class: 'fmp-ta', style: 'min-height:70px', spellcheck: false, placeholder: 'select * from …' })
      const sqlRun = el('button', { class: 'fmp-btn', type: 'button', text: t('db.run') })
      const sqlToggle = el('button', { class: 'fmp-btn', type: 'button', text: t('db.advanced') })

      const api = (method, payload) => call(method, { sessionId, path, ...payload })

      const fail = error => {
        status.textContent = error instanceof Error ? error.message : String(error)
        status.style.color = '#c8372d'
        if (typeof console === 'object') console.error('[file-manager-plus]', error)
      }
      const ok = message => {
        status.textContent = message
        status.style.color = ''
      }

      /** Render the table list. */
      const renderSidebar = () => {
        const items = state.tables.map(entry => el('button', {
          class: 'fmp-item',
          type: 'button',
          'data-active': entry.name === state.table ? '1' : '0',
          title: `${entry.name} (${entry.kind})`,
          text: entry.name,
          on: { click: () => void openTable(entry.name) },
        }))
        sidebar.replaceChildren(
          ...items,
          el('button', {
            class: 'fmp-btn',
            type: 'button',
            style: 'margin:8px 6px 4px',
            text: `＋ ${t('db.newTable')}`,
            on: { click: () => openCreateTable(async (columns, name) => { await api('dbCreateTable', { table: name, columns }); await loadInfo(name) }) },
          }),
        )
        if (state.tables.length === 0) {
          sidebar.insertBefore(el('div', { class: 'fmp-status', style: 'padding:8px 6px', text: t('db.empty') }), sidebar.firstChild)
        }
      }

      /** Render the toolbar for the active table. */
      const renderHeader = () => {
        const count = state.page === undefined ? '' : tf('db.total', { count: state.page.total })
        const name = state.table === undefined ? t('db.pick') : `${state.table}${state.kind === 'view' ? ` · ${t('db.view')}` : ''}`
        const tabButton = (id, label) => el('button', {
          class: 'fmp-btn',
          type: 'button',
          'data-active': state.tab === id ? '1' : '0',
          style: state.tab === id ? 'border-color:#3b6ef6;color:#3b6ef6' : '',
          text: label,
          on: {
            click: () => {
              state.tab = id
              render()
            },
          },
        })
        const actions = []
        if (state.table !== undefined && state.kind === 'table') {
          actions.push(el('button', {
            class: 'fmp-btn',
            type: 'button',
            text: `＋ ${t('db.newRow')}`,
            on: { click: () => openRowEditor({ mode: 'insert', page: state.page, submit: insertRow }) },
          }))
          actions.push(el('button', {
            class: 'fmp-btn',
            type: 'button',
            text: t('db.renameTable'),
            on: {
              click: async () => {
                const to = await askInput(t('db.renameTable'), t('db.tableName'), state.table)
                if (to === undefined || to === state.table) return
                try {
                  await api('dbAlterTable', { table: state.table, action: 'rename', to })
                  await loadInfo(to)
                  ok(tf('db.renamed', { table: to }))
                } catch (error) {
                  fail(error)
                }
              },
            },
          }))
          actions.push(el('button', {
            class: 'fmp-btn',
            type: 'button',
            text: t('db.dropTable'),
            on: {
              click: async () => {
                if (!await confirmDialog(t('db.dropTable'), tf('db.dropConfirm', { table: state.table }), t('db.dropTable'))) return
                try {
                  await api('dbAlterTable', { table: state.table, action: 'drop' })
                  await loadInfo()
                  ok(tf('db.dropped', { table: state.page?.table ?? '' }))
                } catch (error) {
                  fail(error)
                }
              },
            },
          }))
        }
        header.replaceChildren(
          el('div', { class: 'fmp-title', text: name }),
          el('div', { class: 'fmp-status', text: count }),
          ...(state.table === undefined ? [] : [tabButton('data', t('db.tabData')), tabButton('schema', t('db.tabSchema'))]),
          ...actions,
        )
      }

      /** Render the data grid for the current page. */
      const renderData = () => {
        const page = state.page
        if (page === undefined) {
          content.replaceChildren(el('div', { class: 'fmp-status', style: 'padding:12px', text: t('db.pick') }))
          return
        }
        const columns = visibleColumns(page)
        const head = el('tr', {}, [
          ...columns.map(column => {
            const sorted = page.orderBy === column.name
            const arrow = sorted ? (page.direction === 'desc' ? ' ▼' : ' ▲') : ''
            return el('th', {
              text: `${column.name}${arrow}`,
              title: column.name,
              style: 'cursor:pointer',
              on: {
                click: () => {
                  state.orderBy = column.name
                  state.direction = sorted && page.direction === 'asc' ? 'desc' : 'asc'
                  void loadPage()
                },
              },
            })
          }),
          el('th', { text: '' }),
        ])
        const body = page.rows.map(row => el('tr', {}, [
          ...columns.map(column => el('td', {
            text: cellText(row[column.index]),
            title: cellText(row[column.index]),
            style: row[column.index] === null ? 'opacity:.5' : '',
          })),
          el('td', {}, state.kind === 'view' ? [] : [
            el('button', {
              class: 'fmp-btn',
              type: 'button',
              style: 'padding:2px 8px',
              text: t('db.editRow'),
              on: { click: () => openRowEditor({ mode: 'edit', page, row, submit: values => updateRow(page, row, values) }) },
            }),
            el('button', {
              class: 'fmp-btn',
              type: 'button',
              style: 'padding:2px 8px;margin-left:6px',
              text: t('db.deleteRow'),
              on: { click: () => void removeRow(page, row) },
            }),
          ]),
        ]))
        const grid = el('table', { class: 'fmp-table' }, [el('thead', {}, [head]), el('tbody', {}, body)])
        const from = page.total === 0 ? 0 : page.offset + 1
        const to = Math.min(page.offset + page.rows.length, page.total)
        const pager = el('div', { class: 'fmp-row', style: 'padding:6px 10px' }, [
          el('div', { class: 'fmp-status', text: `${String(from)}-${String(to)} / ${String(page.total)}` }),
          el('button', {
            class: 'fmp-btn',
            type: 'button',
            text: '←',
            disabled: state.offset === 0,
            on: { click: () => { state.offset = Math.max(0, state.offset - state.limit); void loadPage() } },
          }),
          el('button', {
            class: 'fmp-btn',
            type: 'button',
            text: '→',
            disabled: state.offset + state.limit >= page.total,
            on: { click: () => { state.offset += state.limit; void loadPage() } },
          }),
          el('select', {
            on: {
              change: event => {
                state.limit = Number(event.target.value)
                state.offset = 0
                void loadPage()
              },
            },
          }, [50, 100, 200].map(size => {
            const option = el('option', { value: String(size), text: `${String(size)} ${t('db.perPage')}` })
            option.selected = size === state.limit
            return option
          })),
        ])
        content.replaceChildren(el('div', { class: 'fmp-col', style: 'min-height:0' }, [grid]), pager)
        content.firstChild.style.overflow = 'auto'
      }

      /** Render the schema view. */
      const renderSchema = () => {
        const page = state.page
        if (page === undefined) {
          content.replaceChildren()
          return
        }
        const head = el('tr', {}, [
          el('th', { text: t('db.columnName') }),
          el('th', { text: t('db.type') }),
          el('th', { text: 'PK' }),
          el('th', { text: 'NOT NULL' }),
          el('th', { text: t('db.default') }),
        ])
        const body = (page.columns ?? []).map(column => el('tr', {}, [
          el('td', { text: column.name }),
          el('td', { text: column.type === '' ? '—' : column.type }),
          el('td', { text: column.primaryKey ? '✓' : '' }),
          el('td', { text: column.notNull ? '✓' : '' }),
          el('td', { text: column.defaultValue ?? '' }),
        ]))
        content.replaceChildren(el('table', { class: 'fmp-table' }, [el('thead', {}, [head]), el('tbody', {}, body)]))
      }

      /** Render everything that depends on state. */
      const render = () => {
        renderHeader()
        if (state.tab === 'schema') renderSchema()
        else renderData()
      }

      /** Reload the catalogue and select a table. */
      const loadInfo = async (select) => {
        try {
          const info = await api('dbInfo')
          state.tables = info.tables ?? []
          renderSidebar()
          const next = select ?? state.table ?? state.tables[0]?.name
          if (next !== undefined) await openTable(next)
          else render()
        } catch (error) {
          fail(error)
        }
      }

      /** Open one table and show its first page. */
      const openTable = async (name) => {
        state.table = name
        state.offset = 0
        state.orderBy = undefined
        state.direction = 'asc'
        renderSidebar()
        await loadPage()
      }

      /** Load the page currently described by state. */
      const loadPage = async () => {
        if (state.table === undefined) return
        status.textContent = t('async.hint')
        try {
          state.page = await api('dbTable', {
            table: state.table,
            limit: state.limit,
            offset: state.offset,
            orderBy: state.orderBy,
            direction: state.direction,
          })
          state.kind = state.page.kind ?? 'table'
          if (state.page.orderBy !== undefined) state.orderBy = state.page.orderBy
          ok('')
          render()
        } catch (error) {
          state.page = undefined
          render()
          fail(error)
        }
      }

      /** Write one new row and refresh the grid. */
      const insertRow = async ({ values }) => {
        await api('dbInsert', { table: state.table, values })
        await loadPage()
        ok(t('db.inserted'))
      }

      /** Write one edited row and refresh the grid. */
      const updateRow = async (page, row, { values, key }) => {
        if (key === undefined) throw new Error(t('db.noKey'))
        await api('dbUpdate', { table: page.table, key, values })
        await loadPage()
        ok(t('db.updated'))
      }

      /** Delete one row after confirmation. */
      const removeRow = async (page, row) => {
        const key = keyOf(page, row)
        if (key === undefined) {
          fail(new Error(t('db.noKey')))
          return
        }
        if (!await confirmDialog(t('db.deleteRow'), t('db.deleteRowConfirm'), t('db.deleteRow'))) return
        try {
          await api('dbDelete', { table: page.table, key })
          await loadPage()
          ok(t('db.deleted'))
        } catch (error) {
          fail(error)
        }
      }

      sqlToggle.addEventListener('click', () => {
        const open = sqlPanel.dataset.open === '1'
        sqlPanel.dataset.open = open ? '0' : '1'
        sqlArea.style.display = open ? 'none' : ''
        sqlRun.style.display = open ? 'none' : ''
        sqlArea.focus()
      })
      sqlRun.addEventListener('click', async () => {
        const text = sqlArea.value.trim()
        if (text === '') return
        sqlRun.disabled = true
        status.textContent = t('db.running')
        try {
          const result = await api('dbQuery', { sql: text, write: !/^\s*select/i.test(text) })
          if (Array.isArray(result.columns) && result.columns.length > 0) {
            content.replaceChildren(renderTable(result))
            ok(tf('db.rows', { count: result.rows?.length ?? 0 }))
          } else {
            ok(`${result.message ?? 'ok'} · ${String(result.changes ?? 0)}`)
            await loadInfo(state.table)
          }
        } catch (error) {
          fail(error)
        } finally {
          sqlRun.disabled = false
        }
      })

      const left = el('div', { class: 'fmp-col', style: 'width:200px;min-width:200px;border-right:1px solid rgba(127,127,127,.18);min-height:0' }, [
        el('div', { class: 'fmp-status', style: 'padding:8px 10px 2px', text: t('db.tables') }),
        sidebar,
      ])
      const right = el('div', { class: 'fmp-col', style: 'flex:1;min-width:0;min-height:0' }, [
        header,
        content,
        status,
        el('div', { class: 'fmp-row', style: 'padding:0 10px 6px' }, [sqlToggle]),
        sqlPanel,
      ])
      sqlPanel.append(sqlArea, el('div', { class: 'fmp-row' }, [sqlRun]))
      sqlPanel.dataset.open = '0'
      sqlArea.style.display = 'none'
      sqlRun.style.display = 'none'

      modal({
        title: `${t('db.title')} · ${baseName(path)}`,
        body: () => el('div', { class: 'fmp-body' }, [left, right]),
        width: 'min(1180px, 95vw)',
      })
      toast(tf('opening', { name: baseName(path) }))
      void loadInfo()
    }

    /**
     * Ask for one short piece of text.
     * @param {string} title - Dialog title.
     * @param {string} label - Field label.
     * @param {string} [value] - Initial value.
     * @returns {Promise<string|undefined>} The trimmed text, or undefined when cancelled.
     */
    async function askInput(title, label, value) {
      const answers = await ask(title, [{ key: 'value', label, type: 'text', value: value ?? '' }])
      return answers === undefined ? undefined : answers.value
    }

    /* ---------------- text editor ---------------- */

    /**
     * Open the text editor for one file.
     * @param {string} sessionId - Owning Session.
     * @param {string} path - Absolute file path.
     * @returns {void}
     */
    function openText(sessionId, path) {
      const area = el('textarea', { class: 'fmp-ta', spellcheck: false })
      const status = el('div', { class: 'fmp-status' })
      const save = el('button', { class: 'fmp-btn primary', type: 'button', text: t('editor.save') })
      let original = ''

      save.addEventListener('click', async () => {
        save.disabled = true
        status.textContent = t('async.hint')
        try {
          await call('writeText', { sessionId, path, text: area.value })
          original = area.value
          status.textContent = t('editor.saved')
          toast(tf('done.save', { name: baseName(path) }))
        } catch (error) {
          status.textContent = error.message
          toast(error.message, 'error', 5000)
        } finally {
          save.disabled = false
        }
      })

      area.addEventListener('input', () => {
        status.textContent = area.value === original ? '' : t('editor.dirty')
      })

      const body = el('div', { class: 'fmp-col fmp-main' }, [area, el('div', { class: 'fmp-row' }, [save, status])])
      modal({ title: `${t('editor.title')} · ${baseName(path)}`, body: () => body })
      toast(tf('opening', { name: baseName(path) }))
      status.textContent = t('async.hint')
      void call('readText', { sessionId, path }).then(result => {
        area.value = result.text ?? ''
        original = area.value
        status.textContent = typeof result.size === 'number' ? humanSize(result.size) : ''
      }).catch(error => {
        status.textContent = error.message
        toast(error.message, 'error', 5000)
      })
    }

    /* ---------------- actions ---------------- */

    /**
     * Run one action's work with feedback at both ends.
     *
     * A person clicking a menu row must never be left guessing: the toast says
     * the action started, and any failure — thrown or rejected — lands in the
     * tree's own error strip AND a toast, instead of only a status line inside a
     * dialog that may never have opened.
     * @param {{ fail?: (message: string) => void }} row - The row the action ran for.
     * @param {string} what - Human label of the action, for the message.
     * @param {() => Promise<any>|any} work - The work.
     * @returns {Promise<void>}
     */
    async function attempt(row, what, work) {
      try {
        await work()
      } catch (error) {
        const message = error !== null && typeof error === 'object' && 'message' in error ? String(error.message) : String(error)
        const text = tf('error.what', { what, message })
        if (typeof console === 'object') console.error('[file-manager-plus]', what, error)
        toast(text, 'error', 6000)
        if (typeof row?.fail === 'function') row.fail(text)
      }
    }

    /**
     * Resolve the Session an action runs for.
     * @param {any} row - The file action row.
     * @returns {string} The session id.
     * @throws {HostError} When the tree has none.
     */
    function sessionOf(row) {
      const id = row?.sessionId
      if (typeof id === 'string' && id !== '') return id
      throw new HostError('no-session', t('needSession'))
    }

    /**
     * Compress one row.
     * @param {any} row - The file action row.
     * @returns {Promise<void>}
     */
    async function compress(row) {
      const sessionId = sessionOf(row)
      const name = baseName(row.path)
      const suffix = row.isDir ? '' : ''
      const answers = await ask(tf('dialog.compress.title', { name }), [
        { key: 'name', label: t('dialog.compress.name'), type: 'text', value: `${name}${suffix}.zip` },
        {
          key: 'format',
          label: t('dialog.compress.format'),
          type: 'select',
          value: 'zip',
          options: [
            { value: 'zip', label: 'ZIP' },
            { value: '7z', label: '7Z' },
            { value: 'tar.gz', label: 'TAR.GZ' },
          ],
        },
        { key: 'overwrite', label: t('dialog.compress.overwrite'), type: 'checkbox', value: false },
      ])
      if (answers === undefined) return
      const parent = parentOf(row.path)
      const destination = `${parent === '/' ? '' : parent}/${answers.name}`
      const value = await call('archiveCreate', {
        sessionId,
        baseDir: parent === '/' ? '' : parent,
        paths: [row.path],
        destination,
        format: answers.format,
        overwrite: answers.overwrite === true,
      })
      toast(tf('done.compress', { name: answers.name }))
      return value
    }

    /**
     * Extract one archive.
     * @param {any} row - The file action row.
     * @returns {Promise<void>}
     */
    async function extract(row) {
      const sessionId = sessionOf(row)
      const name = baseName(row.path)
      const suggested = withoutArchiveExt(row.path)
      const answers = await ask(tf('dialog.extract.title', { name }), [
        { key: 'destination', label: t('dialog.extract.destination'), type: 'text', value: suggested },
        { key: 'overwrite', label: t('dialog.extract.overwrite'), type: 'checkbox', value: false },
      ])
      if (answers === undefined) return
      const result = await call('archiveExtract', {
        sessionId,
        path: row.path,
        destination: answers.destination,
        overwrite: answers.overwrite === true,
      })
      toast(tf('done.extract', { count: result.extracted ?? 0, target: answers.destination }))
    }

    /**
     * Paste the clipboard into a directory.
     *
     * The clipboard deliberately outlives a project switch: `sourceSessionId`
     * tells the Host which workspace the sources live in, and the Host re-reads
     * that Session's `cwd` itself before it touches anything.
     * @param {any} row - The file action row.
     * @returns {Promise<void>}
     */
    async function paste(row) {
      const sessionId = sessionOf(row)
      const target = row.isDir ? row.path : parentOf(row.path)
      const pending = clipboard
      if (pending === undefined) {
        toast(t('clipboard.empty'), 'error')
        return
      }
      const method = pending.mode === 'cut' ? 'move' : 'copy'
      const result = await call(method, {
        sessionId,
        sourceSessionId: pending.sessionId,
        paths: pending.paths,
        destination: target,
        overwrite: false,
      })
      if (pending.mode === 'cut') clipboard = undefined
      toast(tf('done.paste', { count: result.copied ?? result.moved ?? pending.paths.length, target: baseName(target) || target }))
    }

    /**
     * Put the current selection on the clipboard.
     * @param {'cut'|'copy'} mode - What a later paste does.
     * @param {any} row - The clicked row.
     * @returns {void}
     */
    function remember(mode, row) {
      const paths = selectionOf(row)
      let sessionId
      try {
        sessionId = sessionOf(row)
      } catch {
        sessionId = undefined
      }
      clipboard = { mode, paths, sessionId }
      const many = paths.length > 1
      toast(many
        ? tf(mode === 'cut' ? 'clipboard.cutMany' : 'clipboard.copyMany', { count: paths.length })
        : tf(mode === 'cut' ? 'clipboard.cut' : 'clipboard.copy', { name: baseName(paths[0] ?? row.path) }))
    }

    /**
     * Build the descriptors registered into the file tree's row menu.
     * @param {() => void} [refresh] - Unused hook kept for symmetry.
     * @returns {Array<object>} Descriptors.
     */
    function descriptors() {
      return [
        {
          id: 'file-manager-plus:cut',
          label: () => t('action.cut'),
          order: 40,
          dirs: true,
          run(row) {
            return attempt(row, t('action.cut'), () => remember('cut', row))
          },
        },
        {
          id: 'file-manager-plus:copy',
          label: () => t('action.copy'),
          order: 41,
          dirs: true,
          run(row) {
            return attempt(row, t('action.copy'), () => remember('copy', row))
          },
        },
        {
          id: 'file-manager-plus:paste',
          label: () => t('action.paste'),
          order: 42,
          dirs: true,
          when: () => clipboard !== undefined,
          run(row) {
            return attempt(row, t('action.paste'), () => paste(row))
          },
        },
        {
          id: 'file-manager-plus:compress',
          label: () => t('action.compress'),
          order: 43,
          dirs: true,
          run(row) {
            return attempt(row, t('action.compress'), () => compress(row))
          },
        },
        {
          id: 'file-manager-plus:extract',
          label: () => t('action.extract'),
          order: 44,
          when: row => !row.isDir && ARCHIVE_RE.test(row.path),
          run(row) {
            return attempt(row, t('action.extract'), () => extract(row))
          },
        },
        {
          id: 'file-manager-plus:database',
          label: () => t('action.database'),
          order: 45,
          when: row => !row.isDir && DATABASE_RE.test(row.path),
          run(row) {
            return attempt(row, t('action.database'), () => {
              openDatabase(sessionOf(row), row.path)
            })
          },
        },
        {
          id: 'file-manager-plus:text',
          label: () => t('action.text'),
          order: 46,
          when: row => !row.isDir && TEXT_RE.test(row.path),
          run(row) {
            return attempt(row, t('action.text'), () => {
              openText(sessionOf(row), row.path)
            })
          },
        },
      ]
    }


    /* ---------------- marquee selection ---------------- */

    /**
     * Add left-button drag selection to the file tree.
     *
     * The tree belongs to another plugin's React tree, so this never rewrites
     * its state: a drag draws its own box, hit-tests the rows that are on
     * screen, and then replays the DIFFERENCE as Ctrl+clicks — the exact gesture
     * the tree already handles for toggling one row. A press that never moves
     * stays a plain click, so select, open, expand and the row menu keep working
     * untouched. Ctrl/Cmd or Shift held at press time adds to the selection.
     * @returns {() => void} Disposer.
     */
    function installMarquee() {
      if (typeof document !== 'object') return () => {}
      /** @type {{ tree: Element, x0: number, y0: number, additive: boolean, active: boolean, hits: Set<Element> }|undefined} */
      let drag
      /** @type {HTMLElement|undefined} */
      let box
      /** @type {number|undefined} */
      let swallowTimer

      /**
       * The tree container a point belongs to: the nearest ancestor that holds
       * rows.
       * @param {EventTarget|null} node - Event target.
       * @returns {Element|undefined} The container.
       */
      const treeOf = node => {
        if (!isElement(node) || typeof node.closest !== 'function') return undefined
        // Confined to the file pane on purpose: the file tree renders its rows
        // inside `*_explorerBody`, so a drag in the conversation, the task
        // board, the console or an editor never resolves to a tree here — and
        // therefore never starts a selection. '文件' is the only pane this
        // plugin extends.
        const body = node.closest(TREE_BODY_SELECTOR)
        if (body === null) return undefined
        if (body.querySelector(ROW_SELECTOR) === null) return undefined
        return body
      }

      /**
       * Drop everything a drag left behind.
       * @returns {void}
       */
      const reset = () => {
        if (box !== undefined) {
          box.remove()
          box = undefined
        }
        if (drag !== undefined) {
          for (const row of drag.hits) row.removeAttribute('data-fmp-hit')
          drag = undefined
        }
        document.documentElement.style.userSelect = ''
      }

      /**
       * Build the Ctrl+click that toggles one row inside its own realm.
       * @param {Element} row - The row to click.
       * @returns {Event} A bubbling, cancellable click carrying ctrlKey.
       */
      const ctrlClick = row => {
        const view = row.ownerDocument?.defaultView
        const Ctor = view?.MouseEvent
        if (typeof Ctor === 'function') {
          return new Ctor('click', { bubbles: true, cancelable: true, ctrlKey: true })
        }
        const event = row.ownerDocument.createEvent('MouseEvents')
        event.initMouseEvent('click', true, true, view ?? null, 0, 0, 0, 0, 0, true, false, false, false, 0, null)
        return event
      }

      /**
       * Replay the drag's result through the tree's own selection handler.
       * @param {{ tree: Element, additive: boolean, hits: Set<Element> }} state - The finished drag.
       * @returns {void}
       */
      const commit = state => {
        const wanted = new Set([...state.hits].map(row => row.title))
        for (const row of state.tree.querySelectorAll(ROW_SELECTOR)) {
          const selected = row.getAttribute('data-dsh-selected') === 'true'
          const want = state.additive ? selected || wanted.has(row.title) : wanted.has(row.title)
          if (want !== selected) {
            // ctrlKey makes `handleActivate` take the toggle-and-return branch:
            // nothing opens, and the row's own selection state is the only thing
            // that changes. The event is built from the row's own view so it works
            // across realms (an editor frame, a jsdom harness).
            row.dispatchEvent(ctrlClick(row))
          }
        }
      }

      /**
       * Keep the click a drag would otherwise fire from reaching the tree.
       * @returns {void}
       */
      const swallowNextClick = () => {
        const swallow = event => {
          event.preventDefault()
          event.stopPropagation()
        }
        document.addEventListener('click', swallow, { capture: true, once: true })
        if (swallowTimer !== undefined) clearTimeout(swallowTimer)
        // A release that never produces a click must not leave the guard armed
        // for the user's NEXT click.
        swallowTimer = setTimeout(() => {
          document.removeEventListener('click', swallow, { capture: true })
          swallowTimer = undefined
        }, 300)
      }

      /** @param {MouseEvent} event - mousedown. @returns {void} */
      const onDown = event => {
        if (event.button !== 0) return
        const target = event.target
        if (isElement(target) && typeof target.closest === 'function' && target.closest('input, textarea, select') !== null) return
        const tree = treeOf(target)
        if (tree === undefined) return
        drag = {
          tree,
          x0: event.clientX,
          y0: event.clientY,
          additive: event.ctrlKey || event.metaKey || event.shiftKey,
          active: false,
          hits: new Set(),
        }
      }

      /** @param {MouseEvent} event - mousemove. @returns {void} */
      const onMove = event => {
        if (drag === undefined) return
        const dx = event.clientX - drag.x0
        const dy = event.clientY - drag.y0
        if (!drag.active) {
          // A click that wobbles a pixel is still a click.
          if (dx * dx + dy * dy < 36) return
          drag.active = true
          ensureStyle()
          box = el('div', { class: 'fmp-marquee' })
          document.body.append(box)
          document.documentElement.style.userSelect = 'none'
        }
        if (box === undefined) return
        const left = Math.min(drag.x0, event.clientX)
        const top = Math.min(drag.y0, event.clientY)
        const width = Math.abs(dx)
        const height = Math.abs(dy)
        box.style.left = `${String(left)}px`
        box.style.top = `${String(top)}px`
        box.style.width = `${String(width)}px`
        box.style.height = `${String(height)}px`
        for (const row of drag.tree.querySelectorAll(ROW_SELECTOR)) {
          const rect = row.getBoundingClientRect()
          const hit = rect.bottom > top && rect.top < top + height && rect.right > left && rect.left < left + width
          if (hit && !drag.hits.has(row)) {
            drag.hits.add(row)
            row.setAttribute('data-fmp-hit', '1')
          } else if (!hit && drag.hits.has(row)) {
            drag.hits.delete(row)
            row.removeAttribute('data-fmp-hit')
          }
        }
      }

      /** @param {MouseEvent} event - mouseup. @returns {void} */
      const onUp = event => {
        if (drag === undefined) return
        const state = drag
        const dragged = state.active
        if (dragged) {
          event.preventDefault()
          // Commit first: the guard below swallows the NEXT click, which must be
          // the one the browser fires for this release — not the synthetic
          // Ctrl+clicks that carry the selection change.
          commit(state)
          swallowNextClick()
        }
        reset()
      }

      const onBlur = () => reset()

      document.addEventListener('mousedown', onDown, true)
      window.addEventListener('mousemove', onMove, true)
      window.addEventListener('mouseup', onUp, true)
      window.addEventListener('blur', onBlur)
      return () => {
        document.removeEventListener('mousedown', onDown, true)
        window.removeEventListener('mousemove', onMove, true)
        window.removeEventListener('mouseup', onUp, true)
        window.removeEventListener('blur', onBlur)
        reset()
      }
    }

    /* ---------------- entry ---------------- */

    /**
     * Register the row actions on the file tree that owns them.
     * @param {import('@deepseek-ai/cordis').Context} ctx - Client plugin context.
     * @returns {void}
     */
    function apply(ctx) {
      ctx.effect(() => {
        const service = ctx.betterSidebar
        if (service === undefined || typeof service.registerFileAction !== 'function') {
          // No file tree to extend: stay installed (the Host API is still there),
          // but say so once instead of failing silently.
          if (typeof console === 'object') {
            console.warn('[file-manager-plus] dsh-better-sidebar is not available, so no row actions were registered')
          }
          return () => {}
        }
        const disposers = descriptors().map(descriptor => service.registerFileAction(descriptor))
        return () => {
          for (const dispose of disposers) dispose()
        }
      }, 'file-manager-plus: file actions')

      ctx.effect(() => installMarquee(), 'file-manager-plus: marquee selection')
    }

    module.exports = { name: 'file-manager-plus', inject: ['betterSidebar'], apply, NS }
    return module.exports
  },
})
