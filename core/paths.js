/**
 * Containment for every path the file manager API accepts.
 *
 * The browser sends paths that are absolute or relative to the session
 * workspace root. This module maps them to one absolute path and refuses
 * anything that lexically leaves that root, so the API can never be used to
 * read or write a directory outside the workspace the Session serves.
 *
 * Lexical containment is the whole guarantee here: a symlink inside the root
 * that points outside it is followed by the operating system, exactly as it is
 * for any other program the host user runs.
 */
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { FmError, require_ } from './errors.js'

/**
 * Resolve a client-supplied path under one workspace root.
 * @param {string} root - Absolute workspace root of the Session.
 * @param {string} target - Absolute path, or a path relative to `root`.
 * @param {string} [what] - Name of the field, used in the rejection sentence.
 * @returns {string} The absolute path, lexically normalised.
 * @throws {FmError} `bad-request` for unusable input, `outside-root` when it escapes.
 */
export function resolveInside(root, target, what = 'path') {
  require_(typeof target === 'string', 'bad-request', `${what} is required`)
  require_(!target.includes('\0'), 'bad-request', `${what} contains a NUL byte`)
  const base = resolve(root)
  if (target === '') return base
  const absolute = isAbsolute(target) ? resolve(target) : resolve(base, target)
  const rel = relative(base, absolute)
  if (rel === '') return absolute
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new FmError('outside-root', `${what} "${target}" is outside the workspace`, 403)
  }
  return absolute
}

/**
 * Resolve a directory that must exist and must not be the workspace root.
 * @param {string} root - Absolute workspace root.
 * @param {string} target - Client-supplied directory path.
 * @param {string} [what] - Name of the field, used in the rejection sentence.
 * @returns {string} The absolute directory path.
 * @throws {FmError} When the path escapes the root or is the root itself.
 */
export function resolveInsideMutable(root, target, what = 'path') {
  const absolute = resolveInside(root, target, what)
  if (absolute === resolve(root)) {
    throw new FmError('root-immutable', 'the workspace root itself cannot be changed', 409)
  }
  return absolute
}

/**
 * Refuse to place a copy or move inside the item being copied.
 * @param {string} source - Absolute source path.
 * @param {string} destination - Absolute destination path.
 * @returns {void}
 * @throws {FmError} `recursive` when the destination is the source or below it.
 */
export function assertNotNested(source, destination) {
  const rel = relative(source, destination)
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new FmError('recursive', `"${destination}" is inside the source being copied`, 409)
  }
}

/**
 * Normalise an archive member name and resolve it under a destination.
 *
 * Archive members are untrusted: an absolute path, a drive letter, a `..`
 * segment, or a NUL byte is refused instead of being silently rewritten, so a
 * crafted archive cannot write outside the directory the user chose.
 * @param {string} destination - Absolute extraction directory.
 * @param {string} name - Member name as stored in the archive.
 * @returns {string} Absolute member path inside `destination`.
 * @throws {FmError} `bad-archive-entry` for any unsafe member name.
 */
export function resolveArchiveEntry(destination, name) {
  const raw = String(name).replace(/\\/g, '/')
  if (raw === '' || raw.includes('\0')) throw new FmError('bad-archive-entry', `refused archive entry "${name}"`)
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new FmError('bad-archive-entry', `refused absolute archive entry "${name}"`)
  }
  const segments = raw.split('/').filter(segment => segment !== '' && segment !== '.')
  if (segments.length === 0) throw new FmError('bad-archive-entry', `refused empty archive entry "${name}"`)
  if (segments.includes('..')) throw new FmError('bad-archive-entry', `refused traversal archive entry "${name}"`)
  const base = resolve(destination)
  const absolute = resolve(base, ...segments)
  const rel = relative(base, absolute)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new FmError('bad-archive-entry', `refused archive entry "${name}"`)
  }
  return absolute
}
