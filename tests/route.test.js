import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'

/**
 * Mount the plugin on a stand-in Cordis context and collect its routes.
 *
 * The plugin publishes through `connection.fetch.register`, the seam that
 * composes a route WITH the connection layer's browser-trust admission. That
 * admission (cookie, host, origin) belongs to the connection package and is
 * tested there; what is tested here is everything the plugin owns after it.
 * @param {string} root - Workspace root the fake Session reports.
 * @returns {{ routes: Map<string, any>, dispose: () => void }} Registered routes.
 */
function mount(root, extraSessions = {}) {
  const routes = new Map()
  let teardown
  const ctx = {
    effect(factory) {
      const dispose = factory()
      teardown = () => {
        if (typeof dispose === 'function') dispose()
      }
      return teardown
    },
    sessions: {
      get(sessionId) {
        if (sessionId === 'session-1') return { header: { cwd: root } }
        const cwd = extraSessions[sessionId]
        return typeof cwd === 'string' ? { header: { cwd } } : undefined
      },
    },
    connection: {
      fetch: {
        register(route) {
          assert.equal(routes.has(route.path), false, `duplicate route ${route.path}`)
          routes.set(route.path, route)
          return () => {
            routes.delete(route.path)
          }
        },
      },
    },
  }
  apply(ctx, { maxQueryRows: 50 })
  return { routes, dispose: () => teardown?.() }
}

/**
 * Call one method the way the browser half does.
 * @param {Map<string, any>} routes - Registered routes.
 * @param {string} method - Method name.
 * @param {object} payload - Request fields.
 * @param {{ contentType?: string, body?: string }} [options] - Raw overrides.
 * @returns {Promise<{ status: number, body: any }>} Status and parsed envelope.
 */
async function post(routes, method, payload, options = {}) {
  const route = routes.get(`/api/file-manager-plus/${method}`)
  assert.ok(route, `route for ${method} is registered`)
  assert.deepEqual(route.methods, ['POST'])
  const request = new Request(`http://dsh.internal/api/file-manager-plus/${method}`, {
    method: 'POST',
    headers: { 'content-type': options.contentType ?? 'application/json' },
    body: options.body ?? JSON.stringify(payload),
  })
  const response = await route.fetch(request)
  return { status: response.status, body: await response.json() }
}

test('every method is published as its own admitted route', () => {
  const { routes } = mount('/tmp')
  const methods = [...routes.keys()].map(path => path.split('/').pop())
  for (const method of ['root', 'list', 'stat', 'mkdir', 'rename', 'copy', 'move', 'remove', 'rmdir',
    'archiveCreate', 'archiveInspect', 'archiveExtract', 'readText', 'writeText', 'dbInfo', 'dbTable', 'dbQuery']) {
    assert.ok(methods.includes(method), `${method} is registered`)
  }
  assert.equal(methods.includes('constructor'), false)
})

test('the endpoint performs file, archive, and database work for one Session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fm-route-'))
  const { routes } = mount(root)
  try {
    await writeFile(join(root, 'note.txt'), 'hello')

    const listed = await post(routes, 'list', { sessionId: 'session-1', path: '' })
    assert.equal(listed.status, 200)
    assert.equal(listed.body.ok, true)
    assert.deepEqual(listed.body.value.entries.map(entry => entry.name), ['note.txt'])

    const made = await post(routes, 'mkdir', { sessionId: 'session-1', dir: '', name: 'sub' })
    assert.equal(made.status, 200)

    const copied = await post(routes, 'copy', { sessionId: 'session-1', paths: [join(root, 'note.txt')], destination: join(root, 'sub') })
    assert.equal(copied.status, 200)
    assert.equal(await readFile(join(root, 'sub', 'note.txt'), 'utf8'), 'hello')

    const archived = await post(routes, 'archiveCreate', {
      sessionId: 'session-1',
      baseDir: root,
      paths: [join(root, 'sub')],
      destination: join(root, 'pack.zip'),
      format: 'zip',
    })
    assert.equal(archived.status, 200)
    assert.equal(archived.body.value.files, 1)

    const extracted = await post(routes, 'archiveExtract', {
      sessionId: 'session-1',
      path: join(root, 'pack.zip'),
      destination: join(root, 'unpacked'),
    })
    assert.equal(extracted.status, 200)
    assert.equal(await readFile(join(root, 'unpacked', 'sub', 'note.txt'), 'utf8'), 'hello')

    const written = await post(routes, 'writeText', { sessionId: 'session-1', path: join(root, 'note.txt'), text: 'bye' })
    assert.equal(written.status, 200)
    assert.equal(await readFile(join(root, 'note.txt'), 'utf8'), 'bye')

    const removed = await post(routes, 'remove', { sessionId: 'session-1', paths: [join(root, 'sub')] })
    assert.equal(removed.status, 200)
    assert.equal(removed.body.value.removed, 1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the endpoint refuses malformed bodies, wrong types, and escaping requests', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fm-route-'))
  const { routes } = mount(root)
  try {
    const wrongType = await post(routes, 'list', {}, { contentType: 'text/plain' })
    assert.equal(wrongType.status, 415)

    const notJson = await post(routes, 'list', {}, { body: 'not json' })
    assert.equal(notJson.status, 400)
    assert.equal(notJson.body.error.code, 'bad-request')

    const notObject = await post(routes, 'list', {}, { body: '[1,2]' })
    assert.equal(notObject.status, 400)

    const escaping = await post(routes, 'list', { sessionId: 'session-1', path: '../..' })
    assert.equal(escaping.status, 403)
    assert.equal(escaping.body.error.code, 'outside-root')

    const anonymous = await post(routes, 'list', { sessionId: 'nope', path: '' })
    assert.equal(anonymous.status, 409)
    assert.equal(anonymous.body.error.code, 'no-session')
    // An unknown id must never widen into a process-wide default directory.
    const empty = await post(routes, 'root', { sessionId: 'nope' })
    assert.equal(empty.status, 409)

    const rootRemoval = await post(routes, 'remove', { sessionId: 'session-1', paths: [root] })
    assert.equal(rootRemoval.status, 409)
    assert.equal(rootRemoval.body.error.code, 'root-immutable')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a paste may read from another live Session and never from a dead id', async () => {
  const projectA = await mkdtemp(join(tmpdir(), 'fm-a-'))
  const projectB = await mkdtemp(join(tmpdir(), 'fm-b-'))
  const sessions = { 'session-2': projectB }
  const { routes } = mount(projectA, sessions)
  try {
    await writeFile(join(projectA, 'note.txt'), 'hello')

    // Copy across projects: the source is fenced by the SOURCE Session's cwd.
    const copied = await post(routes, 'copy', {
      sessionId: 'session-2',
      sourceSessionId: 'session-1',
      paths: [join(projectA, 'note.txt')],
      destination: projectB,
    })
    assert.equal(copied.status, 200)
    assert.equal(await readFile(join(projectB, 'note.txt'), 'utf8'), 'hello')
    assert.equal(await readFile(join(projectA, 'note.txt'), 'utf8'), 'hello')

    // Cut across projects removes the source (a second file, since the copy
    // above already owns the name in B — the default is still "never overwrite").
    await writeFile(join(projectA, 'cut.txt'), 'bye')
    const moved = await post(routes, 'move', {
      sessionId: 'session-2',
      sourceSessionId: 'session-1',
      paths: [join(projectA, 'cut.txt')],
      destination: projectB,
    })
    assert.equal(moved.status, 200)
    assert.equal(await readFile(join(projectB, 'cut.txt'), 'utf8'), 'bye')
    await assert.rejects(() => readFile(join(projectA, 'cut.txt')), /ENOENT/)

    // Pasting a file into its own directory is refused, not silently duplicated.
    const clash = await post(routes, 'copy', {
      sessionId: 'session-2',
      paths: [join(projectB, 'cut.txt')],
      destination: projectB,
    })
    assert.equal(clash.status, 409)
    assert.equal(clash.body.error.code, 'recursive')

    // A dead source Session is refused outright: the browser cannot name a
    // directory the Host has not been told about by a live Session.
    const dead = await post(routes, 'copy', {
      sessionId: 'session-2',
      sourceSessionId: 'gone',
      paths: ['/etc/hostname'],
      destination: projectB,
    })
    assert.equal(dead.status, 409)
    assert.equal(dead.body.error.code, 'no-session')

    // Nor can a source outside BOTH workspaces pass the fence.
    const outside = await post(routes, 'copy', {
      sessionId: 'session-2',
      sourceSessionId: 'session-1',
      paths: ['/etc/hostname'],
      destination: projectB,
    })
    assert.equal(outside.status, 403)
    assert.equal(outside.body.error.code, 'outside-root')
  } finally {
    await rm(projectA, { recursive: true, force: true })
    await rm(projectB, { recursive: true, force: true })
  }
})
