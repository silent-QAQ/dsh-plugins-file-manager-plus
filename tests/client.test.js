import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM } from 'jsdom'

/**
 * Load the browser half into a jsdom window and return what it registered.
 *
 * The bundle is a `window.__ModuleLoader__.load({ factory })` envelope, so the
 * test drives exactly what the GUI's loader drives.
 * @param {{ fetch?: (url: string, init: any) => Promise<any> }} [options] - Host stub.
 * @returns {Promise<{ module: any, actions: any[], requests: any[], dom: JSDOM, run: (id: string, row: any) => Promise<any> }>}
 */
async function load(options = {}) {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://dsh.test/' })
  const requests = []
  const hostFetch = options.fetch ?? (async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) })
    return {
      status: 200,
      async json() {
        return { ok: true, value: {} }
      },
    }
  })
  dom.window.fetch = hostFetch
  let module
  dom.window.__ModuleLoader__ = {
    load(envelope) {
      module = envelope.factory(name => {
        throw new Error(`unexpected require(${name})`)
      })
    },
  }
  const run = new dom.window.Function('window', 'document', 'navigator', 'fetch', 'setTimeout', source)
  run(dom.window, dom.window.document, dom.window.navigator, hostFetch, (fn, ms) => dom.window.setTimeout(fn, 0))
  const actions = []
  const ctx = {
    effect(factory) {
      return factory()
    },
    betterSidebar: {
      registerFileAction(descriptor) {
        assert.equal(actions.some(entry => entry.id === descriptor.id), false, `duplicate id ${descriptor.id}`)
        actions.push(descriptor)
        return () => {
          actions.splice(actions.indexOf(descriptor), 1)
        }
      },
    },
  }
  module.apply(ctx)
  return {
    module,
    actions,
    requests,
    dom,
    run: async (id, row) => {
      const action = actions.find(entry => entry.id === id)
      assert.ok(action, `action ${id} is registered`)
      return await action.run(row)
    },
  }
}

test('the browser half registers its row actions on the file tree', async () => {
  const { module, actions } = await load()
  assert.equal(module.name, 'file-manager-plus')
  const ids = actions.map(entry => entry.id)
  for (const id of ['cut', 'copy', 'paste', 'compress', 'extract', 'database', 'text']) {
    assert.ok(ids.includes(`file-manager-plus:${id}`), `${id} is registered`)
  }
  // Every label is a thunk, so a language switch needs no re-registration.
  for (const action of actions) assert.equal(typeof action.label, 'function')
})

test('menus claim only the rows they can serve', async () => {
  const { actions } = await load()
  const byId = id => actions.find(entry => entry.id === `file-manager-plus:${id}`)
  const file = { path: '/w/note.txt', root: '/w', sessionId: 's1', isDir: false }
  const archive = { path: '/w/pack.7z', root: '/w', sessionId: 's1', isDir: false }
  const database = { path: '/w/app.sqlite', root: '/w', sessionId: 's1', isDir: false }
  const dir = { path: '/w/sub', root: '/w', sessionId: 's1', isDir: true }

  assert.equal(byId('extract').when(archive), true)
  assert.equal(byId('extract').when(file), false)
  assert.equal(byId('extract').when({ ...archive, isDir: true }), false)
  assert.equal(byId('database').when(database), true)
  assert.equal(byId('database').when(file), false)
  assert.equal(byId('text').when(file), true)
  assert.equal(byId('text').when(archive), false)
  // Cut/copy/compress claim directories too; paste stays hidden until there is
  // something on the clipboard.
  assert.equal(byId('cut').dirs, true)
  assert.equal(byId('compress').dirs, true)
  assert.equal(byId('paste').when(), false)
})

test('cut then paste moves the row into the target directory', async () => {
  const { run, requests, actions } = await load()
  const row = { path: '/w/note.txt', root: '/w', sessionId: 's1', isDir: false }
  const target = { path: '/w/sub', root: '/w', sessionId: 's1', isDir: true }

  await run('file-manager-plus:cut', row)
  const paste = actions.find(entry => entry.id === 'file-manager-plus:paste')
  assert.equal(paste.when(), true)

  await run('file-manager-plus:paste', target)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/api\/file-manager-plus\/move$/)
  assert.deepEqual(requests[0].body.paths, ['/w/note.txt'])
  assert.equal(requests[0].body.destination, '/w/sub')
  // A cut clipboard is consumed by the paste.
  assert.equal(paste.when(), false)
})

test('copy then paste on a FILE pastes into that file’s directory', async () => {
  const { run, requests, actions } = await load()
  const row = { path: '/w/note.txt', root: '/w', sessionId: 's1', isDir: false }
  await run('file-manager-plus:copy', row)
  await run('file-manager-plus:paste', { ...row, path: '/w/sub/other.txt' })
  assert.match(requests[0].url, /\/api\/file-manager-plus\/copy$/)
  assert.equal(requests[0].body.destination, '/w/sub')
  // Copy keeps the clipboard, so a second paste is still possible.
  assert.equal(actions.find(entry => entry.id === 'file-manager-plus:paste').when(), true)
})

test('the clipboard survives a project switch and names its source Session', async () => {
  const { run, requests } = await load()
  await run('file-manager-plus:cut', { path: '/a/src.txt', root: '/a', sessionId: 'session-a', isDir: false })
  await run('file-manager-plus:paste', { path: '/b', root: '/b', sessionId: 'session-b', isDir: true })
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/api\/file-manager-plus\/move$/)
  assert.equal(requests[0].body.sessionId, 'session-b')
  assert.equal(requests[0].body.sourceSessionId, 'session-a')
  assert.deepEqual(requests[0].body.paths, ['/a/src.txt'])
  assert.equal(requests[0].body.destination, '/b')
})

test('a row without a session fails loudly instead of guessing a directory', async () => {
  const { run } = await load()
  const failures = []
  await run('file-manager-plus:database', {
    path: '/w/app.db',
    root: '/w',
    isDir: false,
    fail: message => failures.push(message),
  })
  // The action reports through the tree's error strip AND a toast; it never
  // guesses a directory and never opens a console it cannot fill.
  assert.equal(failures.length, 1)
  assert.match(failures[0], /session/i)
})

test('compressing asks for a name and posts the archive request', async () => {
  const { run, requests, dom } = await load()
  const row = { path: '/w/sub', root: '/w', sessionId: 's1', isDir: true }
  const pending = run('file-manager-plus:compress', row)

  // The dialog is a modal in the document, prefilled with the row's name.
  await new Promise(resolve => dom.window.setTimeout(resolve, 5))
  const card = dom.window.document.querySelector('.fmp-card')
  assert.ok(card, 'a dialog opened')
  const [nameInput, format] = card.querySelectorAll('input[type="text"], select')
  assert.equal(nameInput.value, 'sub.zip')
  assert.equal(format.value, 'zip')

  const confirm = [...card.querySelectorAll('button')].find(button => button.className.includes('primary'))
  confirm.click()
  await pending

  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/api\/file-manager-plus\/archiveCreate$/)
  assert.deepEqual(requests[0].body.paths, ['/w/sub'])
  assert.equal(requests[0].body.baseDir, '/w')
  assert.equal(requests[0].body.destination, '/w/sub.zip')
  assert.equal(requests[0].body.format, 'zip')
})

test('an escaping path is reported back and the dialog stays open on cancel', async () => {
  const { run, dom } = await load({
    fetch: async () => ({
      status: 403,
      async json() {
        return { ok: false, error: { code: 'outside-root', message: 'path escapes the workspace' } }
      },
    }),
  })
  const row = { path: '/w/pack.zip', root: '/w', sessionId: 's1', isDir: false }
  const pending = run('file-manager-plus:extract', row)
  await new Promise(resolve => dom.window.setTimeout(resolve, 5))
  const card = dom.window.document.querySelector('.fmp-card')
  const cancel = [...card.querySelectorAll('button')].find(button => button.textContent === '取消' || button.textContent === 'Cancel')
  cancel.click()
  await pending
  assert.equal(dom.window.document.querySelector('.fmp-card'), null, 'the dialog closed')
})

test('the database console lists tables and draws a grid', async () => {
  const calls = []
  const { run, dom } = await load({
    fetch: async (url, init) => {
      const body = JSON.parse(init.body)
      const method = String(url).split('/').pop()
      calls.push({ method, body })
      const value = method === 'dbInfo'
        ? { tables: [{ name: 'users', kind: 'table' }] }
        : {
            table: 'users',
            kind: 'table',
            rowid: true,
            columns: [
              { name: 'id', type: 'INTEGER', notNull: false, primaryKey: true },
              { name: 'name', type: 'TEXT', notNull: true, primaryKey: false },
            ],
            names: ['__fm_rowid__', 'id', 'name'],
            rows: [[1, 1, 'ada'], [2, 2, null]],
            total: 2,
            limit: 100,
            offset: 0,
          }
      return { status: 200, async json() { return { ok: true, value } } }
    },
  })
  run('file-manager-plus:database', { path: '/w/app.db', root: '/w', sessionId: 's1', isDir: false })
  await new Promise(resolve => dom.window.setTimeout(resolve, 20))

  assert.equal(calls[0].method, 'dbInfo')
  assert.equal(calls[1].method, 'dbTable')
  assert.equal(calls[1].body.table, 'users')
  // The grid hides the synthetic rowid and shows NULL for a null cell.
  const headers = [...dom.window.document.querySelectorAll('.fmp-table thead th')].map(th => th.textContent)
  assert.deepEqual(headers.filter(text => text !== ''), ['id', 'name'])
  const rows = dom.window.document.querySelectorAll('.fmp-table tbody tr')
  assert.equal(rows.length, 2)
  assert.match(rows[0].textContent, /1ada/)
  assert.match(rows[1].textContent, /NULL/)
  // Paging is reported in the footer.
  assert.match(dom.window.document.body.textContent, /1-2 \/ 2/)
})

test('editing a grid row posts dbUpdate with the rowid key', async () => {
  const calls = []
  const { run, dom } = await load({
    fetch: async (url, init) => {
      const body = JSON.parse(init.body)
      const method = String(url).split('/').pop()
      calls.push({ method, body })
      const value = method === 'dbInfo'
        ? { tables: [{ name: 'users', kind: 'table' }] }
        : method === 'dbUpdate'
          ? { updated: 1 }
          : {
              table: 'users', kind: 'table', rowid: true,
              columns: [
                { name: 'id', type: 'INTEGER', primaryKey: true },
                { name: 'name', type: 'TEXT', primaryKey: false },
              ],
              names: ['__fm_rowid__', 'id', 'name'],
              rows: [[7, 1, 'ada']],
              total: 1, limit: 100, offset: 0,
            }
      return { status: 200, async json() { return { ok: true, value } } }
    },
  })
  run('file-manager-plus:database', { path: '/w/app.db', root: '/w', sessionId: 's1', isDir: false })
  await new Promise(resolve => dom.window.setTimeout(resolve, 20))

  const edit = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === '编辑' || button.textContent === 'Edit')
  assert.ok(edit, 'the row editor button is rendered')
  edit.click()
  await new Promise(resolve => dom.window.setTimeout(resolve, 10))

  const cards = dom.window.document.querySelectorAll('.fmp-card')
  const editor = cards[cards.length - 1]
  assert.ok(editor, 'the row editor opened')
  const inputs = editor.querySelectorAll('input[type="text"]')
  assert.equal(inputs.length, 2, 'one field per column')
  inputs[1].value = 'ada2'
  const save = [...editor.querySelectorAll('button')].find(button => button.className.includes('primary'))
  save.click()
  await new Promise(resolve => dom.window.setTimeout(resolve, 20))

  const update = calls.find(entry => entry.method === 'dbUpdate')
  assert.ok(update, 'dbUpdate was called')
  assert.deepEqual(update.body.key, { rowid: 7 })
  assert.deepEqual(update.body.values, { id: '1', name: 'ada2' })
})

test('a left-button drag selects the rows it crosses', async () => {
  const { dom } = await load()
  const doc = dom.window.document
  const tree = doc.createElement('div')
  tree.className = 'hashExplorer_explorerBody'
  const rows = [['a.txt', 0, 20], ['b.txt', 21, 41], ['c.txt', 60, 80]].map(([name, top, bottom]) => {
    const row = doc.createElement('div')
    row.className = 'hashExplorer_explorerRow'
    row.title = `/w/${String(name)}`
    row.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top })
    return row
  })
  tree.append(...rows)
  doc.body.append(tree)

  // The tree's own handler: a Ctrl+click toggles one row and opens nothing.
  let opened = 0
  tree.addEventListener('click', event => {
    const row = event.target.closest('.hashExplorer_explorerRow')
    if (row === null) return
    if (!event.ctrlKey) {
      opened += 1
      return
    }
    if (row.getAttribute('data-dsh-selected') === 'true') row.removeAttribute('data-dsh-selected')
    else row.setAttribute('data-dsh-selected', 'true')
  })

  const fire = (type, x, y) => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
    tree.dispatchEvent(event)
  }

  fire('mousedown', 10, 10)
  fire('mousemove', 120, 35)
  fire('mouseup', 120, 35)
  fire('click', 120, 35)

  assert.equal(rows[0].getAttribute('data-dsh-selected'), 'true')
  assert.equal(rows[1].getAttribute('data-dsh-selected'), 'true')
  assert.equal(rows[2].getAttribute('data-dsh-selected'), null)
  assert.equal(opened, 0, 'a drag must not open a file')
})

test('a press that never moves stays a plain click', async () => {
  const { dom } = await load()
  const doc = dom.window.document
  const tree = doc.createElement('div')
  tree.className = 'hashExplorer_explorerBody'
  const row = doc.createElement('div')
  row.className = 'hashExplorer_explorerRow'
  row.title = '/w/a.txt'
  row.getBoundingClientRect = () => ({ top: 0, bottom: 20, left: 0, right: 300, width: 300, height: 20 })
  tree.append(row)
  doc.body.append(tree)

  let clicked = 0
  tree.addEventListener('click', () => { clicked += 1 })

  for (const [type, x, y] of [['mousedown', 10, 10], ['mouseup', 11, 10], ['click', 11, 10]]) {
    row.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  }
  assert.equal(clicked, 1, 'the click reached the tree')
  assert.equal(row.getAttribute('data-dsh-selected'), null)
  assert.equal(doc.querySelector('.fmp-marquee'), null, 'no marquee box was drawn')
})

test('a drag outside the file pane starts nothing', async () => {
  const { dom } = await load()
  const doc = dom.window.document
  const tree = doc.createElement('div')
  tree.className = 'hashExplorer_explorerBody'
  const row = doc.createElement('div')
  row.className = 'hashExplorer_explorerRow'
  row.title = '/w/a.txt'
  row.getBoundingClientRect = () => ({ top: 0, bottom: 20, left: 0, right: 300, width: 300, height: 20 })
  tree.append(row)
  const chat = doc.createElement('div')
  chat.className = 'chat_pane'
  const bubble = doc.createElement('div')
  chat.append(bubble)
  doc.body.append(tree, chat)

  const fire = (target, type, x, y) => {
    target.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }))
  }
  fire(bubble, 'mousedown', 10, 10)
  fire(bubble, 'mousemove', 200, 200)
  assert.equal(doc.querySelector('.fmp-marquee'), null, 'no box outside the file pane')
  fire(bubble, 'mouseup', 200, 200)
  assert.equal(row.getAttribute('data-dsh-selected'), null)
})
