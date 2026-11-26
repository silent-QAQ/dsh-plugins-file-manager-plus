/**
 * Directory listing for the file manager tree.
 *
 * One call answers one directory: its direct children, their kind, and enough
 * metadata for a row to show a size. The tree loads directories one level at a
 * time, so a workspace with a huge directory costs one listing per expansion
 * instead of a full walk.
 */
import { lstat, readdir, stat } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { FmError } from './errors.js'
import { resolveInside } from './paths.js'

/** Natural, case-insensitive ordering so `file2` precedes `file10`. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * List one directory inside the workspace.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Absolute or workspace-relative directory path.
 * @param {{ maxEntries: number }} limits - Deployment caps.
 * @returns {Promise<{ path: string, rel: string, parent: string | null, entries: object[], truncated: boolean }>}
 *   The listing; `entries` is ordered directories first, then by name.
 * @throws {FmError} `not-found`, `not-directory`, or `outside-root`.
 */
export async function listDirectory(root, target, limits) {
  const absolute = resolveInside(root, target)
  let info
  try {
    info = await lstat(absolute)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new FmError('not-found', `"${target}" does not exist`, 404)
    throw error
  }
  if (!info.isDirectory()) throw new FmError('not-directory', `"${target}" is not a directory`, 400)

  const dirents = await readdir(absolute, { withFileTypes: true })
  const kept = dirents.slice(0, limits.maxEntries)
  const entries = await Promise.all(kept.map(async (dirent) => {
    const path = join(absolute, dirent.name)
    const isSymlink = dirent.isSymbolicLink()
    let isDir = dirent.isDirectory()
    let size
    let broken = false
    if (isSymlink) {
      try {
        const followed = await stat(path)
        isDir = followed.isDirectory()
        size = followed.isDirectory() ? undefined : followed.size
      } catch {
        broken = true
        isDir = false
      }
    } else if (!isDir) {
      try {
        size = (await lstat(path)).size
      } catch {
        size = undefined
      }
    }
    return {
      name: dirent.name,
      path,
      rel: relative(root, path),
      isDir,
      isSymlink,
      broken,
      ...size === undefined ? {} : { size },
    }
  }))

  entries.sort((left, right) => {
    if (left.isDir !== right.isDir) return left.isDir ? -1 : 1
    return collator.compare(left.name, right.name)
  })

  const rel = relative(root, absolute)
  return {
    path: absolute,
    rel,
    parent: rel === '' ? null : relative(root, dirname(absolute)),
    entries,
    truncated: dirents.length > kept.length,
  }
}

/**
 * Name of the last segment of a path, for labelling a row.
 * @param {string} path - Any path.
 * @returns {string} The final segment.
 */
export function baseNameOf(path) {
  return basename(path)
}
