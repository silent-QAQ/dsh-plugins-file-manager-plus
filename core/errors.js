/**
 * Wire-level failures for the file manager API.
 *
 * Every rejection the browser shows is an {@link FmError}: a stable `code` the
 * client branches on, a human sentence, and the HTTP status the route answers
 * with. Anything else that escapes an operation is reported as `internal` and
 * keeps its own message, so a filesystem errno is never hidden behind a
 * generic sentence.
 */
export class FmError extends Error {
  /**
   * @param {string} code - Stable machine code (`bad-request`, `outside-root`, `exists`, …).
   * @param {string} message - Sentence shown to the user.
   * @param {number} [status] - HTTP status the route answers with.
   */
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'FmError'
    this.code = code
    this.status = status
  }
}

/**
 * Reject a request that cannot be answered.
 * @param {unknown} condition - Truthy value that proves the request is valid.
 * @param {string} code - Machine code for the failure.
 * @param {string} message - Sentence shown to the user.
 * @param {number} [status] - HTTP status the route answers with.
 * @returns {void}
 */
export function require_(condition, code, message, status = 400) {
  if (!condition) throw new FmError(code, message, status)
}

/**
 * Describe any thrown value for a log line or an `internal` envelope.
 * @param {unknown} error - The thrown value.
 * @returns {string} A message that always names something.
 */
export function messageOf(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
