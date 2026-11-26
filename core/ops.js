/**
 * File mutations behind the file manager: create, rename, copy, move, delete.
 *
 * Every entry validates both ends against the workspace root first, refuses to
 * touch the root itself, and never overwrites an existing destination unless
 * the caller asked for it. Copy and move are directory-aware: a directory is
 * copied recursively, and a move that crosses a device boundary falls back to
 * copy-then-delete instead of failing.
 */
import { cp, lstat, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { FmError, require_ } from './errors.js'
import { assertNotNested, resolveInside, resolveInsideMutable } from './paths.js'

/**
 * Reject a new name that is not exactly one path segment.
 * @param {string} name - Client-supplied name.
 * @returns {void}
 * @throws {FmError} `bad-name` when it is empty, `.`, `..`, or contains a separator.
 */
function assertSegment(name) {
  require_(typeof name === 'string' && name !== '', 'bad-name', 'name is required')
  if (name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')) {
    throw new FmError('bad-name', 'name must be a single path segment', 400)
  }
}

/**
 * Report whether a path exists, without following a broken symlink into an error.
 * @param {string} path - Absolute path.
 * @returns {Promise<boolean>} Whether anything exists at the path.
 */
async function exists(path) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

/**
 * Create one directory.
 * @param {string} root - Absolute workspace root.
 * @param {string} dir - Existing parent directory.
 * @param {string} name - One path segment.
 * @returns {Promise<{ path: string }>} The created directory.
 * @throws {FmError} `bad-name`, `exists`, or `outside-root`.
 */
export async function createDirectory(root, dir, name) {
  assertSegment(name)
  const parent = resolveInside(root, dir, 'dir')
  const target = join(parent, name)
  if (await exists(target)) throw new FmError('exists', `"${name}" already exists`, 409)
  await mkdir(target)
  return { path: target }
}

/**
 * Rename one entry in place.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Entry to rename; it must not be the root.
 * @param {string} name - New name, one path segment.
 * @returns {Promise<{ path: string }>} The renamed path.
 * @throws {FmError} `bad-name`, `exists`, `outside-root`, or `root-immutable`.
 */
export async function renameEntry(root, target, name) {
  assertSegment(name)
  const source = resolveInsideMutable(root, target)
  const destination = join(resolveInside(root, `${source}/..`, 'path'), name)
  if (await exists(destination)) throw new FmError('exists', `"${name}" already exists`, 409)
  await rename(source, destination)
  return { path: destination }
}

/**
 * Copy entries into one destination directory.
 * @param {string} root - Absolute workspace root.
 * @param {string[]} sources - Entries to copy.
 * @param {string} destination - Existing destination directory.
 * @param {{ overwrite?: boolean, sourceRoot?: string }} options - Whether an existing
 *   destination entry may be replaced, and an alternative root the SOURCES are
 *   fenced against (cross-project paste: the source lives in another Session's
 *   workspace, which the caller has already validated).
 * @returns {Promise<{ copied: number, paths: string[] }>} The created paths.
 * @throws {FmError} `bad-request`, `exists`, `recursive`, or `outside-root`.
 */
export async function copyEntries(root, sources, destination, options = {}) {
  const sourceRoot = options.sourceRoot ?? root
  const directory = resolveInside(root, destination, 'destination')
  const info = await stat(directory).catch(() => undefined)
  if (info === undefined || !info.isDirectory()) {
    throw new FmError('not-directory', `destination "${destination}" is not a directory`, 400)
  }
  const list = requireList(sources)
  const created = []
  for (const source of list) {
    const from = resolveInsideMutable(sourceRoot, source, 'source')
    const to = join(directory, basename(from))
    assertNotNested(from, to)
    if (!options.overwrite && await exists(to)) {
      throw new FmError('exists', `"${basename(from)}" already exists in the destination`, 409)
    }
    await cp(from, to, { recursive: true, force: options.overwrite === true, errorOnExist: options.overwrite !== true })
    created.push(to)
  }
  return { copied: created.length, paths: created }
}

/**
 * Move entries into one destination directory.
 *
 * A rename that cannot cross a device boundary falls back to a recursive copy
 * followed by removing the source.
 * @param {string} root - Absolute workspace root.
 * @param {string[]} sources - Entries to move.
 * @param {string} destination - Existing destination directory.
 * @param {{ overwrite?: boolean, sourceRoot?: string }} options - Whether an existing
 *   destination entry may be replaced, and an alternative root the SOURCES are
 *   fenced against (cross-project cut: the source lives in another Session's
 *   workspace, which the caller has already validated).
 * @returns {Promise<{ moved: number, paths: string[] }>} The published paths.
 * @throws {FmError} Same failures as {@link copyEntries}.
 */
export async function moveEntries(root, sources, destination, options = {}) {
  const sourceRoot = options.sourceRoot ?? root
  const directory = resolveInside(root, destination, 'destination')
  const info = await stat(directory).catch(() => undefined)
  if (info === undefined || !info.isDirectory()) {
    throw new FmError('not-directory', `destination "${destination}" is not a directory`, 400)
  }
  const list = requireList(sources)
  const published = []
  for (const source of list) {
    const from = resolveInsideMutable(sourceRoot, source, 'source')
    const to = join(directory, basename(from))
    assertNotNested(from, to)
    if (from === directory) throw new FmError('recursive', 'cannot move a directory into itself', 409)
    if (!options.overwrite && await exists(to)) {
      throw new FmError('exists', `"${basename(from)}" already exists in the destination`, 409)
    }
    if (options.overwrite && await exists(to)) await rm(to, { recursive: true, force: true })
    try {
      await rename(from, to)
    } catch (error) {
      if (error?.code !== 'EXDEV') throw error
      await cp(from, to, { recursive: true })
      await rm(from, { recursive: true, force: true })
    }
    published.push(to)
  }
  return { moved: published.length, paths: published }
}

/**
 * Delete entries permanently.
 * @param {string} root - Absolute workspace root.
 * @param {string[]} targets - Entries to delete; none may be the root.
 * @returns {Promise<{ removed: number, paths: string[] }>} The deleted paths.
 * @throws {FmError} `outside-root` or `root-immutable`.
 */
export async function removeEntries(root, targets) {
  const list = requireList(targets)
  const removed = []
  for (const target of list) {
    const absolute = resolveInsideMutable(root, target)
    await rm(absolute, { recursive: true, force: true })
    removed.push(absolute)
  }
  return { removed: removed.length, paths: removed }
}

/**
 * Remove an empty directory, so a mis-click is recoverable without recursion.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - The directory.
 * @returns {Promise<{ path: string }>} The removed path.
 * @throws {FmError} `not-empty` when the directory still has entries.
 */
export async function removeEmptyDirectory(root, target) {
  const absolute = resolveInsideMutable(root, target)
  const children = await readdir(absolute).catch(() => [])
  if (children.length > 0) throw new FmError('not-empty', 'directory is not empty', 409)
  await rmdir(absolute)
  return { path: absolute }
}

/**
 * Validate the `sources` field of a bulk operation.
 * @param {unknown} sources - Client-supplied list.
 * @returns {string[]} A non-empty list of paths.
 * @throws {FmError} `bad-request` when the field is empty or not a list.
 */
function requireList(sources) {
  require_(Array.isArray(sources) && sources.length > 0, 'bad-request', 'at least one path is required')
  return sources
}

/**
 * Measure a path's kind and size, for the client's right-hand details.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Path to measure.
 * @returns {Promise<{ path: string, isDir: boolean, size?: number, mtimeMs: number }>} Its metadata.
 */
export async function statEntry(root, target) {
  const absolute = resolveInside(root, target)
  const info = await lstat(absolute).catch(() => undefined)
  if (info === undefined) throw new FmError('not-found', `"${target}" does not exist`, 404)
  return {
    path: absolute,
    isDir: info.isDirectory(),
    ...info.isDirectory() ? {} : { size: info.size },
    mtimeMs: info.mtimeMs,
  }
}
