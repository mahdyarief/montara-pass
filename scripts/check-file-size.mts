/**
 * Pre-commit check (.husky/pre-commit): staged files must stay under 5,000
 * tokens (bytes / 4). Only a new file, or a file that crosses the limit in
 * this commit, blocks; files that were already over it can still take small
 * edits. Files nobody writes by hand are skipped. Limits and skipped paths
 * live in file-size-rules.mts.
 *
 *   node scripts/check-file-size.mts
 *
 * To check the working tree before staging, run `pnpm check:file-size`.
 */

import {
  BYTES_PER_TOKEN,
  formatList,
  gitPaths,
  isIgnored,
  MAX_TOKENS,
  SPLIT_HELP,
  tokensOf,
  wasWithinLimit,
} from './file-size-rules.mts'

const staged = gitPaths(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])

const tooBig: { file: string; tokens: number }[] = []

for (const file of staged) {
  if (isIgnored(file)) continue

  // The staged blob, not the working copy: that is what the commit holds.
  const tokens = tokensOf(`:${file}`)

  // A file already over the limit in either merge parent predates this commit.
  if (tokens > MAX_TOKENS && wasWithinLimit(file)) {
    tooBig.push({ file, tokens })
  }
}

if (tooBig.length > 0) {
  console.error(`
Commit blocked: ${tooBig.length} staged file(s) are over ${MAX_TOKENS} tokens (bytes / ${BYTES_PER_TOKEN}).

${formatList(tooBig)}

${SPLIT_HELP}
`)
  process.exit(1)
}
