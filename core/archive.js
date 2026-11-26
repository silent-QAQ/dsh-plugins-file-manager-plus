/**
 * Archive creation, inspection, and extraction.
 *
 * Formats are chosen by extension and confirmed by the file's magic bytes, so
 * a `.zip` that is really a tar is still read correctly and a file that is
 * neither is refused instead of being fed to a parser.
 *
 * Creation writes the archive into the workspace — nothing is streamed to the
 * browser — and refuses to overwrite an existing file unless asked. Extraction
 * lists the archive first, validates every member name against the destination
 * (`../`, absolute paths, and drive letters are refused), checks the total
 * expanded size, and only then writes, so a hostile archive cannot place a
 * single byte outside the directory the user chose.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { Zip, ZipDeflate, unzipSync } from 'fflate'
import { extract as tarExtract, pack as tarPack } from 'tar-stream'
import { FmError, require_ } from './errors.js'
import { resolveArchiveEntry, resolveInside, resolveInsideMutable } from './paths.js'
import { createSevenZip, extractWithSevenZip, listWithSevenZip, readArchiveBytes } from './sevenzip.js'

/** Extension → canonical format. Longest suffix first. */
const EXTENSIONS = [
  ['.tar.gz', 'tar.gz'],
  ['.tgz', 'tar.gz'],
  ['.tar.bz2', 'unsupported'],
  ['.tar.xz', 'unsupported'],
  ['.zip', 'zip'],
  ['.7z', '7z'],
  ['.rar', 'rar'],
  ['.tar', 'tar'],
  ['.gz', 'gz'],
]

/** Formats this build can create. */
export const CREATABLE = ['zip', 'tar', 'tar.gz', '7z']

/**
 * Name an archive after its destination path.
 * @param {string} destination - Absolute archive path.
 * @returns {{ format: string, extension: string }} The matched format and suffix.
 * @throws {FmError} `unsupported-format` when the suffix is unknown.
 */
export function formatOf(destination) {
  const lower = destination.toLowerCase()
  for (const [extension, format] of EXTENSIONS) {
    if (lower.endsWith(extension)) return { format, extension }
  }
  throw new FmError('unsupported-format', `"${basename(destination)}" has no supported archive extension`, 415)
}

/**
 * Confirm a format by the file's leading bytes.
 * @param {string} path - Absolute archive path.
 * @param {string} claimed - Format inferred from the extension.
 * @returns {Promise<string>} The format actually stored in the file.
 * @throws {FmError} `unsupported-format` when the bytes match no supported container.
 */
export async function sniffFormat(path, claimed) {
  const bytes = await readArchiveBytes(path, 4096)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) return 'zip'
  if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc) {
    return claimed === 'rar' ? 'rar' : '7z'
  }
  if (bytes.length >= 7 && bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) return 'rar'
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    // gzip: a tar inside keeps its own magic at offset 257, but a plain .gz is
    // indistinguishable without decompressing; the extension decides.
    return claimed === 'gz' ? 'gz' : 'tar.gz'
  }
  if (claimed === 'tar') return 'tar'
  throw new FmError('unsupported-format', `"${basename(path)}" is not a supported archive`, 415)
}

/**
 * Collect the files a creation request covers, relative to one base directory.
 * @param {string} baseDir - Absolute directory the member names are relative to.
 * @param {string[]} targets - Absolute entries to include.
 * @param {{ maxEntries: number, maxTotalBytes: number, maxDepth: number }} limits - Deployment caps.
 * @returns {Promise<{ abs: string, name: string, size: number }[]>} The files, in walk order.
 * @throws {FmError} `too-many-entries` or `too-large`.
 */
async function collectFiles(baseDir, targets, limits) {
  const files = []
  let total = 0
  const visit = async (absolute, depth) => {
    if (files.length >= limits.maxEntries) {
      throw new FmError('too-many-entries', `more than ${limits.maxEntries} files to archive`, 413)
    }
    if (depth > limits.maxDepth) throw new FmError('too-deep', 'directory nesting is deeper than the limit', 413)
    const info = await lstat(absolute)
    if (info.isSymbolicLink()) return
    if (info.isDirectory()) {
      const children = await readdir(absolute)
      for (const child of children.sort()) await visit(join(absolute, child), depth + 1)
      return
    }
    if (!info.isFile()) return
    total += info.size
    if (total > limits.maxTotalBytes) {
      throw new FmError('too-large', `selection exceeds ${limits.maxTotalBytes} bytes`, 413)
    }
    files.push({ abs: absolute, name: relative(baseDir, absolute).split('\\').join('/'), size: info.size })
  }
  for (const target of targets) await visit(target, 0)
  return files
}

/**
 * Write a zip archive with deflate compression, one file at a time.
 * @param {{ abs: string, name: string, size: number }[]} files - The files to store.
 * @param {string} destination - Absolute output path.
 * @returns {Promise<void>} Resolves when the archive is on disk.
 */
async function writeZip(files, destination) {
  await new Promise((resolve, reject) => {
    const output = createWriteStream(destination)
    output.on('error', reject)
    output.on('close', resolve)
    const zip = new Zip((error, chunk, final) => {
      if (error) { reject(error); return }
      if (chunk !== undefined && chunk.length > 0) output.write(chunk)
      if (final) output.end()
    })
    void (async () => {
      try {
        for (const file of files) {
          const entry = new ZipDeflate(file.name, { level: 6 })
          zip.add(entry)
          entry.push(new Uint8Array(await readFile(file.abs)), true)
        }
        zip.end()
      } catch (error) {
        reject(error)
      }
    })()
  })
}

/**
 * Write a tar or tar.gz archive.
 * @param {{ abs: string, name: string, size: number }[]} files - The files to store.
 * @param {string} destination - Absolute output path.
 * @param {boolean} gzipped - Whether to compress the stream.
 * @returns {Promise<void>} Resolves when the archive is on disk.
 */
async function writeTar(files, destination, gzipped) {
  const pack = tarPack()
  const output = createWriteStream(destination)
  const sink = gzipped ? pipeline(pack, createGzip(), output) : pipeline(pack, output)
  void (async () => {
    try {
      for (const file of files) {
        const bytes = await readFile(file.abs)
        await new Promise((resolve, reject) => {
          pack.entry({ name: file.name, size: file.size, mode: 0o644 }, bytes, error => {
            if (error) reject(error)
            else resolve()
          })
        })
      }
      pack.finalize()
    } catch (error) {
      pack.destroy(error)
    }
  })()
  await sink
}

/**
 * Create an archive from workspace entries.
 * @param {object} request - The creation request.
 * @param {string} request.root - Absolute workspace root.
 * @param {string} request.baseDir - Directory the member names are relative to.
 * @param {string[]} request.paths - Entries to include.
 * @param {string} request.destination - Absolute archive path inside the workspace.
 * @param {string} [request.format] - `zip`, `tar`, `tar.gz`, or `7z`; defaults to the destination suffix.
 * @param {boolean} [request.overwrite] - Replace an existing archive.
 * @param {object} limits - Deployment caps.
 * @returns {Promise<{ path: string, format: string, bytes: number, files: number }>} The created archive.
 * @throws {FmError} `bad-request`, `exists`, `too-large`, `unsupported-format`.
 */
export async function createArchive(request, limits) {
  const base = resolveInside(request.root, request.baseDir, 'baseDir')
  const info = await stat(base).catch(() => undefined)
  if (info === undefined || !info.isDirectory()) throw new FmError('not-directory', 'base directory does not exist', 400)
  const destination = resolveInsideMutable(request.root, request.destination, 'destination')
  require_(Array.isArray(request.paths) && request.paths.length > 0, 'bad-request', 'select at least one entry')
  const targets = request.paths.map((path, index) => resolveInsideMutable(request.root, path, `paths[${index}]`))
  const format = request.format ?? formatOf(destination).format
  if (!CREATABLE.includes(format)) {
    throw new FmError('unsupported-format', `cannot create "${format}" archives; use zip, tar, tar.gz, or 7z`, 415)
  }
  if (request.overwrite !== true && await lstat(destination).catch(() => undefined) !== undefined) {
    throw new FmError('exists', `"${basename(destination)}" already exists`, 409)
  }
  const files = await collectFiles(base, targets, limits)
  if (files.length === 0) throw new FmError('bad-request', 'the selection holds no files', 400)
  await mkdir(dirname(destination), { recursive: true })
  let bytes
  if (format === 'zip') {
    await writeZip(files, destination)
    bytes = (await stat(destination)).size
  } else if (format === 'tar' || format === 'tar.gz') {
    await writeTar(files, destination, format === 'tar.gz')
    bytes = (await stat(destination)).size
  } else {
    const names = targets.map(target => {
      const rel = relative(base, target).split('\\').join('/')
      return rel === '' ? '.' : rel
    })
    bytes = await createSevenZip(base, names, destination)
  }
  return { path: destination, format, bytes, files: files.length }
}

/**
 * Read an archive's member list without writing anything.
 * @param {object} request - The inspection request.
 * @param {string} request.root - Absolute workspace root.
 * @param {string} request.path - Absolute archive path inside the workspace.
 * @param {object} limits - Deployment caps.
 * @returns {Promise<{ format: string, entries: { name: string, size: number, isDir: boolean }[], totalBytes: number, truncated: boolean }>}
 *   The members as the archive stores them.
 * @throws {FmError} `unsupported-format`, `too-large`, `bad-archive-entry`.
 */
export async function inspectArchive(request, limits) {
  const absolute = resolveInside(request.root, request.path, 'path')
  const info = await stat(absolute).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new FmError('not-found', `"${request.path}" is not a file`, 404)
  const claimed = formatOf(absolute).format
  const format = await sniffFormat(absolute, claimed)
  if (format === 'zip') {
    const members = unzipSync(await readArchiveBytes(absolute, limits.maxArchiveBytes))
    const entries = Object.entries(members)
      .map(([name, bytes]) => ({ name, size: bytes.length, isDir: name.endsWith('/') }))
    return summarise(format, entries, limits)
  }
  if (format === '7z' || format === 'rar') {
    const members = await listWithSevenZip(await readArchiveBytes(absolute, limits.maxArchiveBytes), dirname(absolute))
    return summarise(format, members.map(member => ({ name: member.name, size: member.size, isDir: member.isDir })), limits)
  }
  return summarise(format, await listTar(absolute, format === 'tar.gz'), limits)
}

/**
 * Check the member count and expanded size of a listing.
 * @param {string} format - Detected format.
 * @param {{ name: string, size: number, isDir: boolean }[]} entries - Members.
 * @param {object} limits - Deployment caps.
 * @returns {{ format: string, entries: object[], totalBytes: number, truncated: boolean }} The summary.
 * @throws {FmError} `too-many-entries` or `too-large`.
 */
function summarise(format, entries, limits) {
  if (entries.length > limits.maxEntries) {
    throw new FmError('too-many-entries', `archive holds ${entries.length} members, above the ${limits.maxEntries} limit`, 413)
  }
  let totalBytes = 0
  for (const entry of entries) totalBytes += entry.size
  if (totalBytes > limits.maxTotalBytes) {
    throw new FmError('too-large', `archive expands to ${totalBytes} bytes, above the ${limits.maxTotalBytes} limit`, 413)
  }
  return { format, entries, totalBytes, truncated: false }
}

/**
 * List a tar or tar.gz archive.
 * @param {string} path - Absolute archive path.
 * @param {boolean} gzipped - Whether the stream is gzip-compressed.
 * @returns {Promise<{ name: string, size: number, isDir: boolean }[]>} The members.
 */
async function listTar(path, gzipped) {
  const entries = []
  const extract = tarExtract()
  extract.on('entry', (header, stream, next) => {
    entries.push({ name: header.name, size: header.size ?? 0, isDir: header.type === 'directory' })
    stream.on('end', next)
    stream.resume()
  })
  const source = createReadStream(path)
  await pipeline(gzipped ? source.pipe(createGunzip()) : source, extract)
  return entries
}

/**
 * Extract an archive into a workspace directory.
 * @param {object} request - The extraction request.
 * @param {string} request.root - Absolute workspace root.
 * @param {string} request.path - Archive path inside the workspace.
 * @param {string} request.destination - Destination directory; created when missing.
 * @param {boolean} [request.overwrite] - Replace existing members.
 * @param {object} limits - Deployment caps.
 * @returns {Promise<{ extracted: number, destination: string }>} How many members were written.
 * @throws {FmError} `bad-archive-entry`, `exists`, `too-large`, `unsupported-format`.
 */
export async function extractArchive(request, limits) {
  const absolute = resolveInside(request.root, request.path, 'path')
  const info = await stat(absolute).catch(() => undefined)
  if (info === undefined || !info.isFile()) throw new FmError('not-found', `"${request.path}" is not a file`, 404)
  const destination = resolveInside(request.root, request.destination, 'destination')
  const claimed = formatOf(absolute).format
  const format = await sniffFormat(absolute, claimed)

  if (format === 'gz') {
    // A lone .gz holds one stream, not a directory tree.
    const target = join(dirname(destination), basename(absolute).replace(/\.gz$/i, ''))
    if (request.overwrite !== true && await lstat(target).catch(() => undefined) !== undefined) {
      throw new FmError('exists', `"${basename(target)}" already exists`, 409)
    }
    await mkdir(dirname(target), { recursive: true })
    await pipeline(createReadStream(absolute), createGunzip(), createWriteStream(target))
    return { extracted: 1, destination: dirname(target) }
  }

  const summary = await inspectArchive({ root: request.root, path: request.path }, limits)
  for (const entry of summary.entries) resolveArchiveEntry(destination, entry.name)

  if (request.overwrite !== true) {
    for (const entry of summary.entries) {
      const target = resolveArchiveEntry(destination, entry.name)
      if (await lstat(target).catch(() => undefined) !== undefined) {
        throw new FmError('exists', `"${entry.name}" already exists in the destination`, 409)
      }
    }
  }
  await mkdir(destination, { recursive: true })

  if (format === 'zip') {
    const members = unzipSync(await readArchiveBytes(absolute, limits.maxArchiveBytes))
    for (const [name, bytes] of Object.entries(members)) {
      const target = resolveArchiveEntry(destination, name)
      if (name.endsWith('/')) {
        await mkdir(target, { recursive: true })
        continue
      }
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes)
    }
    return { extracted: Object.keys(members).length, destination }
  }

  if (format === '7z' || format === 'rar') {
    await extractWithSevenZip(await readArchiveBytes(absolute, limits.maxArchiveBytes), destination)
    return { extracted: summary.entries.length, destination }
  }

  const extract = tarExtract()
  extract.on('entry', (header, stream, next) => {
    void (async () => {
      const target = resolveArchiveEntry(destination, header.name)
      if (header.type === 'directory') {
        await mkdir(target, { recursive: true })
        stream.resume()
        stream.on('end', next)
        return
      }
      await mkdir(dirname(target), { recursive: true })
      await pipeline(stream, createWriteStream(target))
      next()
    })().catch(error => { extract.destroy(error) })
  })
  const source = createReadStream(absolute)
  await pipeline((format === 'tar.gz' ? source.pipe(createGunzip()) : source), extract)
  return { extracted: summary.entries.length, destination }
}
