/**
 * The only error type this program throws on purpose.
 *
 * Anything else reaching a caller is a bug in WhyNot, not in the input, and the
 * fuzz tests treat it that way.
 */
export class RuleError extends Error {
  /**
   * @param {string} code stable identifier, safe to match on
   * @param {string} message says what is wrong and, where possible, what to write instead
   */
  constructor(code, message) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}
