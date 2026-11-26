/**
 * 7z and RAR support through the bundled 7-Zip WebAssembly build.
 *
 * The archive tool runs inside its own in-memory filesystem. The directory the
 * operation needs is mounted read/write with Emscripten's NODEFS adapter, so
 * the tool reads and writes real files while every path it sees stays relative
 * to that mounted directory — it has no handle on anything else.
 *
 * One module instance answers one operation: the emscripten runtime treats a
 * completed `callMain` as process exit, so reusing an instance is not
 * supported. Instances are serialised through a module-level queue because
 * each one compiles the same WebAssembly module and allocating several at once
 * costs far more memory than the operations save.
 */
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { FmError, messageOf } from './errors.js'

const require = createRequire(import.meta.url)

/** Mount point the operation's real directory is attached at. */
const MOUNT = '/work'
/** In-memory location of an archive the tool must read. */
const MEMORY_ARCHIVE = '/mem/input.arc'
/** In-memory location of an archive the tool produced. */
const MEMORY_OUTPUT = '/mem/output.arc'

let factoryPromise
let queue = Promise.resolve()

/**
 * Load the bundled 7-Zip module factory once.
 * @returns {Promise<(options: object) => Promise<object>>} The emscripten factory.
 */
async function sevenZipFactory() {
  factoryPromise ??= (async () => {
    const imported = require('7z-wasm')
    return typeof imported === 'function' ? imported : imported.default
  })()
  return factoryPromise
}

/**
 * Run one 7-Zip command with a directory mounted, serialised against other runs.
 * @param {object} options - The operation.
 * @param {string} options.mountDir - Real directory mounted at {@link MOUNT}; it must exist.
 * @param {string[]} options.args - Arguments, with `{mount}` standing for the mount point.
 * @param {Uint8Array} [options.archive] - Archive bytes written to {@link MEMORY_ARCHIVE} first.
 * @param {boolean} [options.collectOutput] - Collect the tool's stdout instead of discarding it.
 * @returns {Promise<{ code: number, output: string }>} The exit code and collected output.
 * @throws {FmError} `archive-tool` when the tool cannot start or exits non-zero.
 */
async function run(options) {
  const execute = async () => {
    const factory = await sevenZipFactory()
    const lines = []
    let mod
    try {
      mod = await factory({
        print: line => { if (options.collectOutput === true) lines.push(line) },
        printErr: line => { lines.push(line) },
      })
      mod.FS.mkdir(MOUNT)
      mod.FS.mount(mod.NODEFS, { root: options.mountDir }, MOUNT)
      mod.FS.mkdir('/mem')
      if (options.archive !== undefined) {
        const stream = mod.FS.open(MEMORY_ARCHIVE, 'w+')
        mod.FS.write(stream, options.archive, 0, options.archive.length)
        mod.FS.close(stream)
      }
      mod.FS.chdir(MOUNT)
    } catch (error) {
      throw new FmError('archive-tool', `7-Zip could not start: ${messageOf(error)}`, 500)
    }
    const args = options.args.map(argument => argument.replaceAll('{mount}', MOUNT))
    let code
    try {
      code = mod.callMain(args)
    } catch (error) {
      // emscripten reports a non-zero exit as a thrown ExitStatus in some builds
      if (typeof error?.status === 'number') code = error.status
      else throw new FmError('archive-tool', `7-Zip failed: ${messageOf(error)}`, 500)
    }
    return { code: typeof code === 'number' ? code : 1, output: lines.join('\n'), mod }
  }
  const result = queue.then(execute, execute)
  queue = result.then(() => undefined, () => undefined)
  const { code, output, mod } = await result
  if (code !== 0) {
    throw new FmError('archive-tool', `7-Zip exited with ${code}: ${output.trim().split('\n').slice(-3).join(' ')}`, 422)
  }
  return { code, output, mod }
}

/**
 * List the members of a 7z or RAR archive.
 * @param {Uint8Array} archive - Complete archive bytes.
 * @param {string} mountDir - Existing directory to mount, used only as a working directory.
 * @returns {Promise<{ name: string, size: number, isDir: boolean }[]>} The members, in archive order.
 * @throws {FmError} `archive-tool` when the tool refuses the archive.
 */
export async function listWithSevenZip(archive, mountDir) {
  const { output } = await run({
    mountDir,
    archive,
    collectOutput: true,
    args: ['l', '-slt', MEMORY_ARCHIVE],
  })
  const members = []
  let current = {}
  for (const line of output.split('\n')) {
    const trimmed = line.replace(/\r$/, '')
    if (trimmed.startsWith('Path = ')) {
      current = { name: trimmed.slice('Path = '.length), size: 0, isDir: false }
      members.push(current)
    } else if (trimmed.startsWith('Size = ') && current.name !== undefined) {
      current.size = Number(trimmed.slice('Size = '.length)) || 0
    } else if (trimmed.startsWith('Attributes = ') && current.name !== undefined) {
      current.isDir = /(^|\s)D/.test(trimmed.slice('Attributes = '.length))
    } else if (trimmed === '') {
      current = {}
    }
  }
  return members.filter(member => member.name !== MEMORY_ARCHIVE)
}

/**
 * Extract every member of a 7z or RAR archive into a directory.
 * @param {Uint8Array} archive - Complete archive bytes.
 * @param {string} destination - Existing destination directory.
 * @returns {Promise<void>} Resolves after the tool exits successfully.
 * @throws {FmError} `archive-tool` when extraction fails.
 */
export async function extractWithSevenZip(archive, destination) {
  await run({
    mountDir: destination,
    archive,
    args: ['x', '-y', '-bd', MEMORY_ARCHIVE, `-o${MOUNT}`],
  })
}

/**
 * Create a 7z archive from real files.
 * @param {string} mountDir - Directory the member names are relative to; it must exist.
 * @param {string[]} names - Member names, relative to `mountDir`.
 * @param {string} destination - Absolute archive path to write.
 * @returns {Promise<number>} The archive size in bytes.
 * @throws {FmError} `archive-tool` when the tool fails.
 */
export async function createSevenZip(mountDir, names, destination) {
  const { mod } = await run({
    mountDir,
    args: ['a', '-t7z', '-bd', MEMORY_OUTPUT, ...names],
  })
  let bytes
  try {
    bytes = mod.FS.readFile(MEMORY_OUTPUT)
  } catch (error) {
    throw new FmError('archive-tool', `7-Zip produced no archive: ${messageOf(error)}`, 500)
  }
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, bytes)
  return bytes.length
}

/**
 * Read an archive file into memory, bounded by a byte cap.
 * @param {string} path - Absolute archive path.
 * @param {number} maxBytes - Refuse anything larger.
 * @returns {Promise<Uint8Array>} The complete archive.
 * @throws {FmError} `too-large` when the archive exceeds the cap.
 */
export async function readArchiveBytes(path, maxBytes) {
  const bytes = await readFile(path)
  if (bytes.length > maxBytes) {
    throw new FmError('too-large', `archive is ${bytes.length} bytes, above the ${maxBytes}-byte limit`, 413)
  }
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}
