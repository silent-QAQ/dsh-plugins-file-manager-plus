import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { zipSync } from 'fflate'
import { createArchive, extractArchive, inspectArchive } from '../core/archive.js'
import { databaseInfo, databaseQuery, databaseTable, readText, writeText } from '../core/db.js'
import { FmError } from '../core/errors.js'
import { listDirectory } from '../core/listing.js'
import { copyEntries, createDirectory, moveEntries, removeEntries, renameEntry } from '../core/ops.js'
import { resolveArchiveEntry, resolveInside, resolveInsideMutable } from '../core/paths.js'

const limits = {
  maxEntries: 200,
  maxTotalBytes: 64 * 1024 * 1024,
  maxArchiveBytes: 64 * 1024 * 1024,
  maxDepth: 16,
}

/**
 * Make a scratch workspace with a few files.
 * @returns {Promise<{ root: string, cleanup: () => Promise<void> }>} The workspace and its disposer.
 */
async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'fm-plus-'))
  await mkdir(join(root, 'docs'))
  await writeFile(join(root, 'a.txt'), 'alpha')
  await writeFile(join(root, 'docs', 'b.txt'), 'beta')
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('paths reject anything outside the workspace root', async () => {
  const { root, cleanup } = await workspace()
  try {
    assert.equal(resolveInside(root, 'a.txt'), join(root, 'a.txt'))
    assert.equal(resolveInside(root, '.'), root)
    assert.throws(() => resolveInside(root, '../escape'), error => error instanceof FmError && error.code === 'outside-root')
    assert.throws(() => resolveInside(root, '/etc/passwd'), error => error.code === 'outside-root')
    assert.throws(() => resolveInsideMutable(root, ''), error => error.code === 'root-immutable')
    assert.throws(() => resolveInside(root, 'a\0b'), error => error.code === 'bad-request')
  } finally {
    await cleanup()
  }
})

test('archive member names cannot escape the destination', () => {
  assert.equal(resolveArchiveEntry('/tmp/dest', 'sub/file.txt'), '/tmp/dest/sub/file.txt')
  assert.throws(() => resolveArchiveEntry('/tmp/dest', '../evil.txt'), error => error.code === 'bad-archive-entry')
  assert.throws(() => resolveArchiveEntry('/tmp/dest', '/etc/passwd'), error => error.code === 'bad-archive-entry')
  assert.throws(() => resolveArchiveEntry('/tmp/dest', 'C:/windows/x'), error => error.code === 'bad-archive-entry')
  assert.throws(() => resolveArchiveEntry('/tmp/dest', 'a/../../b'), error => error.code === 'bad-archive-entry')
})

test('listing orders directories first and reports sizes', async () => {
  const { root, cleanup } = await workspace()
  try {
    await writeFile(join(root, 'z.txt'), 'zz')
    const listing = await listDirectory(root, '', limits)
    assert.deepEqual(listing.entries.map(entry => entry.name), ['docs', 'a.txt', 'z.txt'])
    assert.equal(listing.entries[0].isDir, true)
    assert.equal(listing.entries[1].size, 5)
    assert.equal(listing.parent, null)
    assert.equal(listing.rel, '')
    const nested = await listDirectory(root, 'docs', limits)
    assert.equal(nested.parent, '')
    assert.equal(nested.entries[0].path, join(root, 'docs', 'b.txt'))
    await assert.rejects(listDirectory(root, '../..', limits), error => error.code === 'outside-root')
  } finally {
    await cleanup()
  }
})

test('mutations create, rename, copy, move and delete inside the workspace', async () => {
  const { root, cleanup } = await workspace()
  try {
    await createDirectory(root, 'docs', 'new')
    assert.ok((await stat(join(root, 'docs', 'new'))).isDirectory())
    await assert.rejects(createDirectory(root, 'docs', 'new'), error => error.code === 'exists')
    await assert.rejects(createDirectory(root, '', 'a/b'), error => error.code === 'bad-name')

    await renameEntry(root, 'a.txt', 'renamed.txt')
    assert.equal(await readFile(join(root, 'renamed.txt'), 'utf8'), 'alpha')

    const copied = await copyEntries(root, ['renamed.txt'], 'docs')
    assert.equal(copied.copied, 1)
    assert.equal(await readFile(join(root, 'docs', 'renamed.txt'), 'utf8'), 'alpha')
    await assert.rejects(copyEntries(root, ['renamed.txt'], 'docs'), error => error.code === 'exists')

    const moved = await moveEntries(root, ['docs/renamed.txt'], 'docs/new')
    assert.equal(moved.moved, 1)
    assert.equal(await readFile(join(root, 'docs', 'new', 'renamed.txt'), 'utf8'), 'alpha')

    const removed = await removeEntries(root, ['docs/new'])
    assert.equal(removed.removed, 1)
    await assert.rejects(removeEntries(root, ['.']), error => error.code === 'root-immutable')
  } finally {
    await cleanup()
  }
})

test('zip roundtrip: create, inspect, extract', async () => {
  const { root, cleanup } = await workspace()
  try {
    const created = await createArchive({
      root,
      baseDir: root,
      paths: [join(root, 'docs'), join(root, 'a.txt')],
      destination: join(root, 'bundle.zip'),
      format: 'zip',
    }, limits)
    assert.equal(created.files, 2)
    assert.ok(created.bytes > 0)

    const inspected = await inspectArchive({ root, path: join(root, 'bundle.zip') }, limits)
    assert.equal(inspected.format, 'zip')
    assert.deepEqual(inspected.entries.map(entry => entry.name).sort(), ['a.txt', 'docs/b.txt'])

    await extractArchive({ root, path: join(root, 'bundle.zip'), destination: join(root, 'out') }, limits)
    assert.equal(await readFile(join(root, 'out', 'a.txt'), 'utf8'), 'alpha')
    assert.equal(await readFile(join(root, 'out', 'docs', 'b.txt'), 'utf8'), 'beta')
    await assert.rejects(
      extractArchive({ root, path: join(root, 'bundle.zip'), destination: join(root, 'out') }, limits),
      error => error.code === 'exists',
    )
  } finally {
    await cleanup()
  }
})

test('a zip holding a traversal member writes nothing outside the destination', async () => {
  const { root, cleanup } = await workspace()
  try {
    await writeFile(join(root, 'evil.zip'), Buffer.from(zipSync({ '../escaped.txt': new Uint8Array([65]) })))
    await assert.rejects(
      extractArchive({ root, path: join(root, 'evil.zip'), destination: join(root, 'safe') }, limits),
      error => error.code === 'bad-archive-entry',
    )
    await assert.rejects(stat(join(root, 'escaped.txt')), error => error.code === 'ENOENT')
  } finally {
    await cleanup()
  }
})

test('tar.gz and 7z roundtrips', async () => {
  const { root, cleanup } = await workspace()
  try {
    await createArchive({
      root,
      baseDir: root,
      paths: [join(root, 'docs')],
      destination: join(root, 'bundle.tar.gz'),
      format: 'tar.gz',
    }, limits)
    await extractArchive({ root, path: join(root, 'bundle.tar.gz'), destination: join(root, 'untar') }, limits)
    assert.equal(await readFile(join(root, 'untar', 'docs', 'b.txt'), 'utf8'), 'beta')

    const seven = await createArchive({
      root,
      baseDir: root,
      paths: [join(root, 'docs')],
      destination: join(root, 'bundle.7z'),
      format: '7z',
    }, limits)
    assert.ok(seven.bytes > 0)
    const inspected = await inspectArchive({ root, path: join(root, 'bundle.7z') }, limits)
    assert.equal(inspected.format, '7z')
    assert.ok(inspected.entries.some(entry => entry.name.endsWith('b.txt')))
    await extractArchive({ root, path: join(root, 'bundle.7z'), destination: join(root, 'un7z') }, limits)
    const entries = await readdir(join(root, 'un7z', 'docs'))
    assert.deepEqual(entries, ['b.txt'])
  } finally {
    await cleanup()
  }
})

test('sqlite: catalogue, read query, write gate', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const { root, cleanup } = await workspace()
  try {
    const path = join(root, 'app.db')
    const db = new DatabaseSync(path)
    db.exec('create table notes (id integer primary key, body text)')
    db.prepare('insert into notes (body) values (?)').run('hello')
    db.close()

    const info = await databaseInfo(root, path)
    assert.deepEqual(info.tables, [{ name: 'notes', kind: 'table' }])

    const read = await databaseQuery({ root, path, sql: 'select id, body from notes' }, 100, true)
    assert.deepEqual(read.columns, ['id', 'body'])
    assert.deepEqual(read.rows, [[1, 'hello']])

    const table = await databaseTable(root, path, 'notes', 10)
    assert.equal(table.total, 1)

    await assert.rejects(
      databaseQuery({ root, path, sql: 'insert into notes (body) values (?)', params: ['x'], write: true }, 100, false),
      error => error.code === 'writes-disabled',
    )

    const written = await databaseQuery({ root, path, sql: 'insert into notes (body) values (?)', params: ['world'], write: true }, 100, true)
    assert.equal(written.changes, 1)

    const after = await databaseQuery({ root, path, sql: 'select count(*) as n from notes' }, 100, true)
    assert.deepEqual(after.rows, [[2]])

    await writeFile(join(root, 'script.sql'), 'select 1;')
    assert.equal((await readText(root, join(root, 'script.sql'))).text, 'select 1;')
    await writeText(root, join(root, 'script.sql'), 'select 2;', false)
    assert.equal((await readFile(join(root, 'script.sql'), 'utf8')), 'select 2;')

    await writeFile(join(root, 'not-a-db.txt'), 'plain text')
    await assert.rejects(databaseInfo(root, join(root, 'not-a-db.txt')), error => error.code === 'not-a-database')
  } finally {
    await cleanup()
  }
})

test('the database can be managed without typing SQL', async () => {
  const { databaseTable, databaseInsert, databaseUpdate, databaseDelete, databaseCreateTable, databaseAlterTable, databaseInfo } =
    await import('../core/db.js')
  const root = await mkdtemp(join(tmpdir(), 'fm-dbadmin-'))
  const file = join(root, 'app.db')
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const seed = new DatabaseSync(file)
    seed.exec("create table people (id integer primary key, name text not null, age integer)")
    seed.exec("insert into people (name, age) values ('ada', 36), ('bob', 41), ('cy', 25)")
    seed.close()

    const info = await databaseInfo(root, 'app.db')
    assert.deepEqual(info.tables.map(entry => entry.name), ['people'])

    // The grid: one page, ordered, with the schema it needs to render a form.
    const page = await databaseTable(root, 'app.db', 'people', { limit: 2, offset: 0, orderBy: 'name', direction: 'desc' })
    assert.equal(page.total, 3)
    assert.equal(page.rowid, true)
    assert.equal(page.names[0], '__fm_rowid__')
    assert.deepEqual(page.rows.map(row => row[2]), ['cy', 'bob'])
    assert.deepEqual(page.columns.map(column => column.name), ['id', 'name', 'age'])
    assert.equal(page.columns[0].primaryKey, true)

    const second = await databaseTable(root, 'app.db', 'people', { limit: 2, offset: 2, orderBy: 'name', direction: 'desc' })
    assert.deepEqual(second.rows.map(row => row[2]), ['ada'])

    // Insert through the visual API, then edit the inserted row by rowid.
    const inserted = await databaseInsert({ root, path: 'app.db', table: 'people', values: { name: 'dee', age: 30 } }, true)
    assert.equal(inserted.inserted, 1)
    const updated = await databaseUpdate({
      root, path: 'app.db', table: 'people', key: { rowid: inserted.rowid }, values: { age: 31, name: 'dee2' },
    }, true)
    assert.equal(updated.updated, 1)
    const afterEdit = await databaseTable(root, 'app.db', 'people', { limit: 10, orderBy: 'id' })
    const dee = afterEdit.rows.find(row => row[2] === 'dee2')
    assert.equal(dee[3], 31)

    // Delete by primary key works for a table without a rowid address in hand.
    const removed = await databaseDelete({ root, path: 'app.db', table: 'people', key: { id: dee[1] } }, true)
    assert.equal(removed.deleted, 1)
    assert.equal((await databaseTable(root, 'app.db', 'people', { limit: 10 })).total, 3)

    // Schema work: create, rename, drop.
    const created = await databaseCreateTable({
      root,
      path: 'app.db',
      table: 'notes',
      columns: [
        { name: 'id', type: 'INTEGER', primaryKey: true },
        { name: 'body', type: 'TEXT', notNull: true, defaultValue: "'(empty)'" },
      ],
    }, true)
    assert.equal(created.table, 'notes')
    await databaseAlterTable({ root, path: 'app.db', table: 'notes', action: 'rename', to: 'notes2' }, true)
    assert.deepEqual((await databaseInfo(root, 'app.db')).tables.map(entry => entry.name), ['notes2', 'people'])
    await databaseAlterTable({ root, path: 'app.db', table: 'notes2', action: 'drop' }, true)
    assert.deepEqual((await databaseInfo(root, 'app.db')).tables.map(entry => entry.name), ['people'])

    // Guards: writes off, unknown table, non-literal default, missing key.
    await assert.rejects(() => databaseInsert({ root, path: 'app.db', table: 'people', values: { name: 'x' } }, false), /disabled/)
    await assert.rejects(() => databaseTable(root, 'app.db', 'nope', {}), /no table/)
    await assert.rejects(() => databaseCreateTable({
      root, path: 'app.db', table: 'bad', columns: [{ name: 'x', type: 'TEXT', defaultValue: "'; drop table people; --" }],
    }, true), /literal/)
    await assert.rejects(() => databaseUpdate({ root, path: 'app.db', table: 'people', key: {}, values: { age: 1 } }, true), /primary key/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
