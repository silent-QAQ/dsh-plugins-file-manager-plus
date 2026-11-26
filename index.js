/**
 * File Manager Plus — the Host half.
 *
 * The plugin owns a family of JSON endpoints (`POST /api/file-manager-plus/<method>`)
 * published through `connection.fetch`, the seam that composes a route WITH the
 * connection layer's browser-trust admission. A raw `webServer` route would
 * carry no authentication of its own, so this half never mounts one. The
 * browser half posts every file operation here; this half resolves the
 * Session's workspace root, pins every path inside it, and performs the work
 * with `node:fs`.
 *
 * Capability lives in the plugin rather than in `@deepseek-ai/dsh-api-workspace-files`
 * on purpose: that service is documented as read-only, and a file manager
 * needs mutations, archive handling, and a SQLite driver — none of which the
 * existing Remote surface offers.
 */
import { FmError, messageOf, require_ } from './core/errors.js'
import { listDirectory } from './core/listing.js'
import { copyEntries, createDirectory, moveEntries, removeEmptyDirectory, removeEntries, renameEntry, statEntry } from './core/ops.js'
import { createArchive, extractArchive, inspectArchive } from './core/archive.js'
import {
  databaseAlterTable,
  databaseCreateTable,
  databaseDelete,
  databaseInfo,
  databaseInsert,
  databaseQuery,
  databaseTable,
  databaseUpdate,
  readText,
  writeText,
} from './core/db.js'

export const name = 'file-manager-plus'

/** Services this plugin needs before it may serve requests. */
export const inject = ['connection', 'sessions']

/** Deployment defaults, overridable from the plugin row's `config`. */
const DEFAULTS = {
  /** Entries one directory listing returns. */
  maxEntries: 4000,
  /** Members one archive may hold. */
  maxArchiveEntries: 20000,
  /** Bytes one archive file may occupy on disk. */
  maxArchiveBytes: 512 * 1024 * 1024,
  /** Bytes one archive may expand to, and one creation request may read. */
  maxTotalBytes: 1024 * 1024 * 1024,
  /** Directory nesting a creation request walks. */
  maxDepth: 32,
  /** Rows one SQL result may return. */
  maxQueryRows: 500,
  /** Whether SQL may mutate a database at all. */
  allowDatabaseWrites: true,
  /** Largest JSON body the endpoint accepts. */
  maxBodyBytes: 12 * 1024 * 1024,
}

/**
 * Answer one request with a JSON body.
 * @param {import('node:http').ServerResponse} response - The response to write.
 * @param {number} status - HTTP status.
 * @param {object} body - JSON-serialisable body.
 * @returns {void}
 */
function writeJson(response, status, body) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  response.end(payload)
}

/**
 * Wrap a result in the success envelope.
 * @param {import('node:http').ServerResponse} response - The response to write.
 * @param {unknown} value - The result.
 * @returns {void}
 */
function writeOk(response, value) {
  writeJson(response, 200, { ok: true, value })
}

/**
 * Wrap a failure in the error envelope.
 * @param {import('node:http').ServerResponse} response - The response to write.
 * @param {unknown} error - The thrown value.
 * @returns {void}
 */
function writeError(response, error) {
  if (error instanceof FmError) {
    writeJson(response, error.status, { ok: false, error: { code: error.code, message: error.message } })
    return
  }
  writeJson(response, 500, { ok: false, error: { code: 'internal', message: messageOf(error) } })
}

/**
 * Read a JSON request body, refusing anything above the configured cap.
 * @param {import('node:http').IncomingMessage} request - The request to read.
 * @param {number} limit - Maximum body bytes.
 * @returns {Promise<Record<string, unknown>>} The parsed body.
 * @throws {FmError} `bad-request` or `too-large`.
 */
async function readBody(request, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new FmError('too-large', 'request body is too large', 413)
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    require_(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed), 'bad-request', 'body must be an object')
    return parsed
  } catch (error) {
    if (error instanceof FmError) throw error
    throw new FmError('bad-request', `body is not JSON: ${messageOf(error)}`, 400)
  }
}

/**
 * Resolve the workspace root a request operates in.
 *
 * Only a LIVE Session names a workspace. There is deliberately no global
 * fallback: a request that names no running Session is refused, so the id in
 * the body — not a process-wide default — decides which directory is reachable.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {string} sessionId - Session the browser half belongs to.
 * @returns {string} The absolute workspace root.
 * @throws {FmError} `no-session` when the id names no live Session with a directory.
 */
function sessionRoot(ctx, sessionId) {
  require_(typeof sessionId === 'string' && sessionId !== '', 'bad-request', 'sessionId is required')
  const session = ctx.sessions?.get?.(sessionId)
  const cwd = session?.header?.cwd
  if (typeof cwd === 'string' && cwd !== '') return cwd
  throw new FmError('no-session', 'this Session has no workspace directory', 409)
}

/**
 * Resolve the root the SOURCES of a copy/move are fenced against.
 *
 * A clipboard survives a project switch, so a paste may name a source in a
 * different workspace. That is allowed only because the id names a LIVE
 * Session: the Host re-derives its `cwd` itself, so the browser can never name
 * an arbitrary directory. Without `sourceSessionId` the source root is the
 * target root, which is the plain same-project case.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {Record<string, any>} payload - Request body.
 * @returns {string} The absolute root the sources must live inside.
 * @throws {FmError} `no-session` when the named source Session is not live.
 */
function sourceRootOf(ctx, payload) {
  const target = sessionRoot(ctx, payload.sessionId)
  const sourceSessionId = payload.sourceSessionId
  if (typeof sourceSessionId !== 'string' || sourceSessionId === '' || sourceSessionId === payload.sessionId) return target
  return sessionRoot(ctx, sourceSessionId)
}

/**
 * Build the method table.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {typeof DEFAULTS} limits - Effective deployment limits.
 * @returns {Record<string, (payload: Record<string, any>) => Promise<unknown>>} Method handlers.
 */
function createApi(ctx, limits) {
  const root = payload => sessionRoot(ctx, payload.sessionId)
  return {
    /** Describe the workspace root a Session browses. */
    async root(payload) {
      return { path: root(payload) }
    },
    /** List one directory. */
    async list(payload) {
      return listDirectory(root(payload), payload.path ?? '', limits)
    },
    /** Metadata for one entry. */
    async stat(payload) {
      return statEntry(root(payload), payload.path)
    },
    /** Create a directory. */
    async mkdir(payload) {
      return createDirectory(root(payload), payload.dir ?? '', payload.name)
    },
    /** Rename an entry in place. */
    async rename(payload) {
      return renameEntry(root(payload), payload.path, payload.name)
    },
    /** Copy entries into a directory, possibly from another live Session's workspace. */
    async copy(payload) {
      return copyEntries(root(payload), payload.paths, payload.destination, {
        overwrite: payload.overwrite === true,
        sourceRoot: sourceRootOf(ctx, payload),
      })
    },
    /** Move entries into a directory, possibly from another live Session's workspace. */
    async move(payload) {
      return moveEntries(root(payload), payload.paths, payload.destination, {
        overwrite: payload.overwrite === true,
        sourceRoot: sourceRootOf(ctx, payload),
      })
    },
    /** Delete entries recursively. */
    async remove(payload) {
      return removeEntries(root(payload), payload.paths)
    },
    /** Delete one empty directory. */
    async rmdir(payload) {
      return removeEmptyDirectory(root(payload), payload.path)
    },
    /** Create an archive inside the workspace. */
    async archiveCreate(payload) {
      return createArchive({
        root: root(payload),
        baseDir: payload.baseDir ?? '',
        paths: payload.paths,
        destination: payload.destination,
        format: payload.format,
        overwrite: payload.overwrite === true,
      }, limits)
    },
    /** List an archive's members. */
    async archiveInspect(payload) {
      return inspectArchive({ root: root(payload), path: payload.path }, limits)
    },
    /** Extract an archive into a directory. */
    async archiveExtract(payload) {
      return extractArchive({
        root: root(payload),
        path: payload.path,
        destination: payload.destination,
        overwrite: payload.overwrite === true,
      }, limits)
    },
    /** Read a text file. */
    async readText(payload) {
      return readText(root(payload), payload.path)
    },
    /** Replace a text file. */
    async writeText(payload) {
      return writeText(root(payload), payload.path, payload.text, payload.create === true)
    },
    /** List a database's tables. */
    async dbInfo(payload) {
      return databaseInfo(root(payload), payload.path)
    },
    /** One page of a table, with its column metadata. */
    async dbTable(payload) {
      return databaseTable(root(payload), payload.path, payload.table, {
        limit: payload.limit ?? limits.maxQueryRows,
        offset: payload.offset ?? 0,
        orderBy: payload.orderBy,
        direction: payload.direction,
      })
    },
    /** Insert one row. */
    async dbInsert(payload) {
      return databaseInsert({ ...payload, root: root(payload) }, limits.allowDatabaseWrites)
    },
    /** Update one row addressed by rowid or primary key. */
    async dbUpdate(payload) {
      return databaseUpdate({ ...payload, root: root(payload) }, limits.allowDatabaseWrites)
    },
    /** Delete one row addressed by rowid or primary key. */
    async dbDelete(payload) {
      return databaseDelete({ ...payload, root: root(payload) }, limits.allowDatabaseWrites)
    },
    /** Create a table from column descriptions. */
    async dbCreateTable(payload) {
      return databaseCreateTable({ ...payload, root: root(payload) }, limits.allowDatabaseWrites)
    },
    /** Drop or rename a table. */
    async dbAlterTable(payload) {
      return databaseAlterTable({ ...payload, root: root(payload) }, limits.allowDatabaseWrites)
    },
    /** Run one SQL statement. */
    async dbQuery(payload) {
      return databaseQuery({ ...payload, root: root(payload) }, limits.maxQueryRows, limits.allowDatabaseWrites)
    },
  }
}

/**
 * Serialize one envelope as a JSON `Response`.
 * @param {number} status - HTTP status.
 * @param {object} body - JSON-serialisable envelope.
 * @returns {Response} The response the connection layer writes back.
 */
function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Read one JSON request body, refusing anything above the configured cap.
 * @param {Request} request - The incoming request.
 * @param {number} limit - Maximum body bytes.
 * @returns {Promise<Record<string, unknown>>} The parsed body.
 * @throws {FmError} `bad-request` or `too-large`.
 */
async function readJson(request, limit) {
  const text = await request.text()
  if (Buffer.byteLength(text) > limit) throw new FmError('too-large', 'request body is too large', 413)
  if (text === '') return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new FmError('bad-request', `body is not JSON: ${messageOf(error)}`, 400)
  }
  require_(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed), 'bad-request', 'body must be an object')
  return parsed
}

/** Methods a person drives by hand, logged on success as well as failure. */
const QUIET_METHODS = new Set(['dbInfo', 'dbTable', 'dbQuery', 'readText', 'writeText'])

/**
 * Build one route descriptor for a method.
 *
 * `connection.fetch.register` runs `connection.admit` (browser-trust cookie or
 * API credential) before `fetch` is ever called, so the handler starts from an
 * authenticated request and never re-implements that check.
 * @param {string} method - Method name, also the URL's last segment.
 * @param {(payload: Record<string, any>) => Promise<unknown>} handler - The method.
 * @param {typeof DEFAULTS} limits - Effective deployment limits.
 * @returns {object} The descriptor handed to `connection.fetch.register`.
 */
function routeOf(ctx, method, handler, limits) {
  return {
    path: `/api/file-manager-plus/${method}`,
    methods: ['POST'],
    requestBody: 'buffered',
    /**
     * Serve one call.
     * @param {Request} request - An admitted request.
     * @returns {Promise<Response>} The envelope.
     */
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        ctx.logger?.warn?.('file-manager-plus: %s refused, content-type is not JSON', method)
        return jsonResponse(415, { ok: false, error: { code: 'bad-request', message: 'content-type must be application/json' } })
      }
      try {
        const payload = await readJson(request, limits.maxBodyBytes)
        const value = await handler(payload)
        // The quiet methods are the ones a person drives by hand; one line each
        // makes "nothing happened" answerable from the Host log.
        if (QUIET_METHODS.has(method)) {
          ctx.logger?.info?.('file-manager-plus: %s ok for session %s path %s', method, String(payload.sessionId), String(payload.path ?? ''))
        }
        return jsonResponse(200, { ok: true, value })
      } catch (error) {
        const code = error instanceof FmError ? error.code : 'internal'
        ctx.logger?.warn?.('file-manager-plus: %s failed (%s): %s', method, code, messageOf(error))
        if (error instanceof FmError) {
          return jsonResponse(error.status, { ok: false, error: { code: error.code, message: error.message } })
        }
        return jsonResponse(500, { ok: false, error: { code: 'internal', message: messageOf(error) } })
      }
    },
  }
}

/**
 * Mount every method as its own admitted route.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {Partial<typeof DEFAULTS>} [config] - Deployment overrides from the plugin row.
 * @returns {void}
 */
export function apply(ctx, config = {}) {
  const limits = { ...DEFAULTS, ...config }
  const api = createApi(ctx, limits)
  for (const [method, handler] of Object.entries(api)) {
    ctx.effect(() => {
      const dispose = ctx.connection.fetch.register(routeOf(ctx, method, handler, limits))
      return () => {
        void dispose()
      }
    }, `file-manager-plus: /api/file-manager-plus/${method}`)
  }
}
