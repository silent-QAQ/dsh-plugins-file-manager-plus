/**
 * SQLite browsing and editing, plus plain-text read/write for `.sql` scripts.
 *
 * The driver is Node's built-in `node:sqlite`, loaded on first use so a
 * deployment that never opens a database pays nothing for it.
 *
 * A database is opened read-only unless the request explicitly asks for a
 * write AND the deployment allows database writes. Reads are additionally
 * capped by a row limit, and every returned value is converted to a
 * JSON-safe form (BigInt and binary values included) so the response never
 * fails to serialise.
 */
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { FmError, require_ } from './errors.js'
import { resolveInside } from './paths.js'

/** Bytes of a text file this API will read or replace. */
const MAX_TEXT_BYTES = 8 * 1024 * 1024

let sqliteModule

/**
 * Load `node:sqlite` once.
 * @returns {Promise<typeof import('node:sqlite')>} The module namespace.
 * @throws {FmError} `sqlite-unavailable` when this Node build has no built-in driver.
 */
async function sqlite() {
  sqliteModule ??= import('node:sqlite').catch(error => {
    throw new FmError('sqlite-unavailable', `SQLite is unavailable in this runtime: ${error.message}`, 501)
  })
  return sqliteModule
}

/**
 * Open one database file.
 * @param {string} path - Absolute database path.
 * @param {boolean} writable - Whether the caller may write.
 * @returns {Promise<any>} A `DatabaseSync` handle that the caller must close.
 * @throws {FmError} `not-found`, `sqlite-unavailable`.
 */
async function openDatabase(path, writable) {
  const info = await stat(path).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new FmError('not-found', 'database file does not exist', 404)
  const { DatabaseSync } = await sqlite()
  try {
    return new DatabaseSync(path, { readOnly: !writable })
  } catch (error) {
    throw new FmError('database-error', `cannot open database: ${error.message}`, 422)
  }
}

/**
 * Convert one driver value into something JSON can carry.
 * @param {unknown} value - Value from a SQLite row.
 * @returns {unknown} A JSON-safe value.
 */
function jsonSafe(value) {
  if (typeof value === 'bigint') {
    // Integers come back as BigInt so no row loses precision; a value a JSON
    // number can carry exactly is published as one, anything larger as text.
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString()
  }
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString('base64'), bytes: value.byteLength }
  return value
}

/**
 * Confirm the path names a SQLite database by its header.
 * @param {string} path - Absolute file path.
 * @returns {Promise<void>} Resolves when the header matches.
 * @throws {FmError} `not-a-database` when the file does not start with the SQLite magic.
 */
async function assertSqliteHeader(path) {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(16)
    await handle.read(buffer, 0, 16, 0)
    if (buffer.subarray(0, 15).toString('latin1') !== 'SQLite format 3') {
      throw new FmError('not-a-database', 'file is not a SQLite database', 415)
    }
  } finally {
    await handle.close()
  }
}

/**
 * Describe a database: its tables and views.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Database path inside the workspace.
 * @returns {Promise<{ path: string, tables: { name: string, kind: string }[], size: number }>} The catalogue.
 * @throws {FmError} `not-found`, `not-a-database`, `sqlite-unavailable`.
 */
export async function databaseInfo(root, target) {
  const path = resolveInside(root, target, 'path')
  await assertSqliteHeader(path)
  const db = await openDatabase(path, false)
  try {
    const rows = db.prepare("select name, type from sqlite_master where type in ('table','view') order by name").all()
    const info = await stat(path)
    return {
      path,
      tables: rows.map(row => ({ name: String(row.name), kind: String(row.type) })),
      size: info.size,
    }
  } finally {
    db.close()
  }
}

/** SQL types a table may be created with (anything else is refused, not interpolated). */
const COLUMN_TYPES = new Set(['TEXT', 'INTEGER', 'REAL', 'BLOB', 'NUMERIC', 'BOOLEAN', 'DATE', 'DATETIME', 'JSON'])

/** A default value this API will put into DDL: literals, not expressions. */
const DEFAULT_LITERAL = /^(NULL|CURRENT_TIME|CURRENT_DATE|CURRENT_TIMESTAMP|-?\d+(\.\d+)?|'([^']|'')*')$/i

/**
 * Quote one SQL identifier.
 * @param {string} name - Identifier.
 * @returns {string} The double-quoted form.
 */
function quoteIdent(name) {
  return `"${String(name).split('"').join('""')}"`
}

/**
 * Require a usable identifier.
 * @param {unknown} value - Candidate.
 * @param {string} field - Field name for the message.
 * @returns {string} The identifier.
 * @throws {FmError} `bad-request`.
 */
function requireName(value, field) {
  require_(typeof value === 'string' && value.trim() !== '' && !value.includes('\0'), 'bad-request', `${field} is required`)
  return value
}

/**
 * Refuse a write when the deployment forbids database writes.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {void}
 * @throws {FmError} `writes-disabled`.
 */
function assertWrites(allowWrites) {
  if (!allowWrites) throw new FmError('writes-disabled', 'database writes are disabled for this deployment', 403)
}

/**
 * Normalize one value bound into a statement.
 * @param {unknown} value - Caller value.
 * @returns {string|number|null} A driver value.
 * @throws {FmError} `bad-request`.
 */
function normalizeValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number') {
    require_(Number.isFinite(value), 'bad-request', 'numbers must be finite')
    return value
  }
  if (typeof value === 'string') return value
  throw new FmError('bad-request', 'cell values must be strings, numbers, booleans, or null')
}

/**
 * Open a database and hand it to a unit of work, always closing it.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Database path inside the workspace.
 * @param {boolean} writable - Whether the work may mutate the file.
 * @param {(db: any, path: string) => Promise<any>|any} work - The work.
 * @returns {Promise<any>} Whatever the work returned.
 */
async function withDatabase(root, target, writable, work) {
  const path = resolveInside(root, target, 'path')
  await assertSqliteHeader(path)
  const db = await openDatabase(path, writable)
  try {
    return await work(db, path)
  } catch (error) {
    if (error instanceof FmError) throw error
    throw new FmError('database-error', error.message, 422)
  } finally {
    db.close()
  }
}

/**
 * Whether a name is a table or a view.
 * @param {any} db - Open database.
 * @param {string} table - Table name.
 * @returns {string|undefined} `table`, `view`, or undefined when absent.
 */
function tableKind(db, table) {
  const row = db.prepare("select type from sqlite_master where name = ? and type in ('table','view')").get(table)
  return row === undefined ? undefined : String(row.type)
}

/**
 * One table's columns.
 * @param {any} db - Open database.
 * @param {string} table - Table name.
 * @returns {{ name: string, type: string, notNull: boolean, defaultValue?: string, primaryKey: boolean }[]} Columns.
 */
function columnsOf(db, table) {
  return db.prepare(`pragma table_info(${quoteIdent(table)})`).all().map(row => ({
    name: String(row.name),
    type: String(row.type ?? ''),
    notNull: Number(row.notnull) !== 0,
    ...(row.dflt_value === null ? {} : { defaultValue: String(row.dflt_value) }),
    primaryKey: Number(row.pk) > 0,
  }))
}

/**
 * Whether a table exposes `rowid` (a view and a WITHOUT ROWID table do not).
 * @param {any} db - Open database.
 * @param {string} table - Table name.
 * @returns {boolean} True when `rowid` is addressable.
 */
function hasRowid(db, table) {
  try {
    db.prepare(`select rowid from ${quoteIdent(table)} limit 0`)
    return true
  } catch {
    return false
  }
}

/**
 * Describe one table: shape, total, and one page of rows.
 *
 * The grid is what most people want from a database: a page it can scroll, a
 * column it can sort, and a key it can address one row by. `rowid` is published
 * when the table has one, which is what lets a row be edited or deleted without
 * knowing the schema.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Database path inside the workspace.
 * @param {string} table - Table or view name.
 * @param {{ limit?: number, offset?: number, orderBy?: string, direction?: string }} [options] - Paging and ordering.
 * @returns {Promise<object>} The page.
 * @throws {FmError} `bad-request`, `not-found`, `database-error`, `not-a-database`.
 */
export async function databaseTable(root, target, table, options = {}) {
  requireName(table, 'table')
  const limit = Math.max(1, Math.min(500, Number.isFinite(options.limit) ? Math.trunc(options.limit) : 100))
  const offset = Math.max(0, Number.isFinite(options.offset) ? Math.trunc(options.offset) : 0)
  return await withDatabase(root, target, false, db => {
    const kind = tableKind(db, table)
    if (kind === undefined) throw new FmError('not-found', `no table named "${table}"`, 404)
    const columns = columnsOf(db, table)
    const rowid = hasRowid(db, table)
    const quoted = quoteIdent(table)
    const sortColumn = columns.some(column => column.name === options.orderBy) ? options.orderBy : undefined
    const direction = String(options.direction).toLowerCase() === 'desc' ? 'DESC' : 'ASC'
    const order = sortColumn === undefined
      ? (rowid ? ' order by rowid' : '')
      : ` order by ${quoteIdent(sortColumn)} ${direction}`
    const select = `${rowid ? 'select rowid as "__fm_rowid__", ' : 'select '}* from ${quoted}${order} limit ? offset ?`
    const statement = db.prepare(select)
    statement.setReadBigInts(true)
    const names = statement.columns().map(column => column.name)
    const rows = statement.all(limit, offset).map(row => names.map(name => jsonSafe(row[name])))
    const total = Number(db.prepare(`select count(*) as n from ${quoted}`).get().n)
    return {
      table,
      kind,
      columns,
      rowid,
      names,
      rows,
      total,
      limit,
      offset,
      ...(sortColumn === undefined ? {} : { orderBy: sortColumn, direction }),
    }
  })
}

/**
 * Address one row by `rowid` when the caller has one, else by primary key.
 * @param {any} db - Open database.
 * @param {string} table - Table name.
 * @param {Record<string, unknown>} key - `{ rowid }` or a primary-key map.
 * @returns {{ sql: string, params: (string|number|null)[] }} A WHERE clause.
 * @throws {FmError} `no-key`, `bad-request`.
 */
function keyClause(db, table, key) {
  if (key === null || typeof key !== 'object') throw new FmError('bad-request', 'key is required', 400)
  if ('rowid' in key) {
    if (!hasRowid(db, table)) throw new FmError('no-key', 'this table has no rowid to address a row by', 409)
    return { sql: 'rowid = ?', params: [normalizeValue(key.rowid)] }
  }
  const primary = columnsOf(db, table).filter(column => column.primaryKey)
  if (primary.length === 0) {
    throw new FmError('no-key', 'this table has no primary key; edit it through SQL', 409)
  }
  for (const column of primary) {
    require_(key[column.name] !== undefined, 'bad-request', `primary key "${column.name}" is required to address the row`)
  }
  return {
    sql: primary.map(column => `${quoteIdent(column.name)} = ?`).join(' and '),
    params: primary.map(column => normalizeValue(key[column.name])),
  }
}

/**
 * Insert one row.
 * @param {object} request - `{ root, path, table, values }`.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {Promise<{ inserted: number, rowid?: unknown }>} The insertion.
 * @throws {FmError} `writes-disabled`, `bad-request`, `not-found`, `database-error`.
 */
export async function databaseInsert(request, allowWrites) {
  assertWrites(allowWrites)
  const table = requireName(request.table, 'table')
  require_('values' in request, 'bad-request', 'values are required')
  const entries = Object.entries(request.values ?? {})
  return await withDatabase(request.root, request.path, true, db => {
    if (tableKind(db, table) === undefined) throw new FmError('not-found', `no table named "${table}"`, 404)
    const sql = entries.length === 0
      ? `insert into ${quoteIdent(table)} default values`
      : `insert into ${quoteIdent(table)} (${entries.map(([name]) => quoteIdent(name)).join(', ')}) values (${entries.map(() => '?').join(', ')})`
    const result = db.prepare(sql).run(...entries.map(([, value]) => normalizeValue(value)))
    return { inserted: Number(result.changes), rowid: jsonSafe(result.lastInsertRowid) }
  })
}

/**
 * Update one row.
 * @param {object} request - `{ root, path, table, key, values }`.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {Promise<{ updated: number }>} The change count.
 * @throws {FmError} `writes-disabled`, `no-key`, `bad-request`, `database-error`.
 */
export async function databaseUpdate(request, allowWrites) {
  assertWrites(allowWrites)
  const table = requireName(request.table, 'table')
  const entries = Object.entries(request.values ?? {})
  require_(entries.length > 0, 'bad-request', 'values are required')
  return await withDatabase(request.root, request.path, true, db => {
    if (tableKind(db, table) !== 'table') throw new FmError('not-a-table', 'only a table can be edited', 409)
    const where = keyClause(db, table, request.key)
    const sql = `update ${quoteIdent(table)} set ${entries.map(([name]) => `${quoteIdent(name)} = ?`).join(', ')} where ${where.sql}`
    const result = db.prepare(sql).run(...entries.map(([, value]) => normalizeValue(value)), ...where.params)
    return { updated: Number(result.changes) }
  })
}

/**
 * Delete one row.
 * @param {object} request - `{ root, path, table, key }`.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {Promise<{ deleted: number }>} The change count.
 * @throws {FmError} `writes-disabled`, `no-key`, `bad-request`, `database-error`.
 */
export async function databaseDelete(request, allowWrites) {
  assertWrites(allowWrites)
  const table = requireName(request.table, 'table')
  return await withDatabase(request.root, request.path, true, db => {
    if (tableKind(db, table) !== 'table') throw new FmError('not-a-table', 'only a table can be edited', 409)
    const where = keyClause(db, table, request.key)
    const result = db.prepare(`delete from ${quoteIdent(table)} where ${where.sql}`).run(...where.params)
    return { deleted: Number(result.changes) }
  })
}

/**
 * Create a table from column descriptions.
 * @param {object} request - `{ root, path, table, columns }`.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {Promise<{ table: string, columns: object[] }>} The new table.
 * @throws {FmError} `writes-disabled`, `bad-request`, `exists`, `database-error`.
 */
export async function databaseCreateTable(request, allowWrites) {
  assertWrites(allowWrites)
  const table = requireName(request.table, 'table')
  const columns = Array.isArray(request.columns) ? request.columns : []
  require_(columns.length > 0, 'bad-request', 'a table needs at least one column')
  const definitions = columns.map(column => {
    const name = requireName(column?.name, 'column name')
    const type = String(column?.type ?? 'TEXT').toUpperCase()
    require_(COLUMN_TYPES.has(type), 'bad-request', `unsupported column type "${type}"`)
    const parts = [`${quoteIdent(name)} ${type}`]
    if (column?.primaryKey === true) parts.push('primary key')
    if (column?.notNull === true) parts.push('not null')
    const fallback = column?.defaultValue
    if (fallback !== undefined && fallback !== null && String(fallback).trim() !== '') {
      const text = String(fallback).trim()
      require_(DEFAULT_LITERAL.test(text), 'bad-request', `default "${text}" is not a literal this API accepts`)
      parts.push(`default ${text}`)
    }
    return parts.join(' ')
  })
  return await withDatabase(request.root, request.path, true, db => {
    if (tableKind(db, table) !== undefined) throw new FmError('exists', `"${table}" already exists`, 409)
    db.exec(`create table ${quoteIdent(table)} (${definitions.join(', ')})`)
    return { table, columns: columnsOf(db, table) }
  })
}

/**
 * Drop or rename a table (or drop a view).
 * @param {object} request - `{ root, path, table, action, to }`.
 * @param {boolean} allowWrites - Deployment switch.
 * @returns {Promise<{ table: string, action: string, to?: string }>} What was done.
 * @throws {FmError} `writes-disabled`, `bad-request`, `not-found`, `database-error`.
 */
export async function databaseAlterTable(request, allowWrites) {
  assertWrites(allowWrites)
  const table = requireName(request.table, 'table')
  const action = String(request.action ?? '')
  return await withDatabase(request.root, request.path, true, db => {
    const kind = tableKind(db, table)
    if (kind === undefined) throw new FmError('not-found', `no table named "${table}"`, 404)
    if (action === 'drop') {
      db.exec(`drop ${kind === 'view' ? 'view' : 'table'} ${quoteIdent(table)}`)
      return { table, action }
    }
    if (action === 'rename') {
      require_(kind === 'table', 'not-a-table', 'only a table can be renamed', 409)
      const to = requireName(request.to, 'new name')
      if (tableKind(db, to) !== undefined) throw new FmError('exists', `"${to}" already exists`, 409)
      db.exec(`alter table ${quoteIdent(table)} rename to ${quoteIdent(to)}`)
      return { table, action, to }
    }
    throw new FmError('bad-request', `unknown table action "${action}"`)
  })
}

/**
 * Run one SQL statement and return its rows or its change count.
 * @param {object} request - The query.
 * @param {string} request.root - Absolute workspace root.
 * @param {string} request.path - Database path inside the workspace.
 * @param {string} request.sql - One statement.
 * @param {unknown[]} [request.params] - Bound parameters.
 * @param {boolean} [request.write] - Allow a mutating statement.
 * @param {number} limit - Row cap for a result set.
 * @param {boolean} allowWrites - Whether the deployment permits database writes.
 * @returns {Promise<{ columns: string[], rows: unknown[][], changes: number, truncated: boolean }>} The result.
 * @throws {FmError} `bad-request`, `writes-disabled`, `database-error`, `not-a-database`.
 */
export async function databaseQuery(request, limit, allowWrites) {
  require_(typeof request.sql === 'string' && request.sql.trim() !== '', 'bad-request', 'sql is required')
  require_(!request.sql.includes('\0'), 'bad-request', 'sql contains a NUL byte')
  const write = request.write === true
  if (write && !allowWrites) {
    throw new FmError('writes-disabled', 'database writes are disabled for this deployment', 403)
  }
  const params = Array.isArray(request.params) ? request.params.map(value => {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value
    if (typeof value === 'object' && value !== null && typeof value.base64 === 'string') {
      return new Uint8Array(Buffer.from(value.base64, 'base64'))
    }
    throw new FmError('bad-request', 'parameters must be strings, numbers, booleans, null, or byte blobs')
  }) : []
  const path = resolveInside(request.root, request.path, 'path')
  await assertSqliteHeader(path)
  const db = await openDatabase(path, write)
  try {
    const statement = db.prepare(request.sql)
    statement.setReadBigInts(true)
    const columns = statement.columns().map(column => column.name)
    if (columns.length === 0) {
      const result = statement.run(...params)
      return { columns: [], rows: [], changes: Number(result.changes), truncated: false }
    }
    const rows = []
    let truncated = false
    for (const row of statement.iterate(...params)) {
      if (rows.length >= limit) { truncated = true; break }
      rows.push(Object.values(row).map(jsonSafe))
    }
    return { columns, rows, changes: 0, truncated }
  } catch (error) {
    throw new FmError('database-error', error.message, 422)
  } finally {
    db.close()
  }
}

/**
 * Read a UTF-8 text file (typically a `.sql` script).
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Path inside the workspace.
 * @returns {Promise<{ path: string, text: string, size: number }>} The text.
 * @throws {FmError} `not-found`, `too-large`, `not-text`.
 */
export async function readText(root, target) {
  const path = resolveInside(root, target, 'path')
  const info = await stat(path).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new FmError('not-found', 'file does not exist', 404)
  if (info.size > MAX_TEXT_BYTES) {
    throw new FmError('too-large', `file is larger than ${MAX_TEXT_BYTES} bytes`, 413)
  }
  const bytes = await readFile(path)
  if (bytes.includes(0)) throw new FmError('not-text', 'file is binary', 415)
  return { path, text: bytes.toString('utf8'), size: info.size }
}

/**
 * Replace a file's contents with UTF-8 text.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Path inside the workspace.
 * @param {string} text - New contents.
 * @param {boolean} create - Create the file when it does not exist.
 * @returns {Promise<{ path: string, size: number }>} The written file.
 * @throws {FmError} `bad-request`, `too-large`, `not-found`.
 */
export async function writeText(root, target, text, create) {
  require_(typeof text === 'string', 'bad-request', 'text is required')
  const bytes = Buffer.from(text, 'utf8')
  if (bytes.length > MAX_TEXT_BYTES) {
    throw new FmError('too-large', `content is larger than ${MAX_TEXT_BYTES} bytes`, 413)
  }
  const path = resolveInside(root, target, 'path')
  const info = await stat(path).catch(() => undefined)
  if (info === undefined) {
    if (!create) throw new FmError('not-found', 'file does not exist', 404)
  } else if (!info.isFile()) {
    throw new FmError('not-a-file', 'path is not a regular file', 400)
  }
  await writeFile(path, bytes)
  return { path, size: bytes.length }
}
