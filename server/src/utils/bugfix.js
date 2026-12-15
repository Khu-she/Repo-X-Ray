export const BUGFIX_REGEX = /fix|bug|hotfix|patch|issue|error/i;

/**
 * Determines whether a commit message indicates a bugfix or hotfix.
 * @param {string} [message='']
 * @returns {boolean}
 */
export function isBugfixCommit(message = '') {
  return BUGFIX_REGEX.test(message);
}
