/**
 * On-demand file-size check: the pre-commit rule run on the working tree, so
 * a file that would block the commit shows up before anything is staged.
 *
 *   pnpm check:file-size          changed and untracked files that a commit
 *                                 would block (new, or crossing the limit
 *                                 since HEAD)
 *   pnpm check:file-size --all    every tracked and untracked file over the
 *                                 limit, including ones already over it in HEAD
 *
 * Exits 1 when it lists any file. Limits and skipped paths live in
 * file-size-rules.mts, shared with the pre-commit check.
 */

import { statSync } from 'node:fs'

import {
  BYTES_PER_TOKEN,
  formatList,
  gitPaths,
  isIgnored,
  MAX_TOKENS,
  SPLIT_HELP,
  toTokens,
  wasWithinLimit,
} from './file-size-rules.mts'

const all = process.argv.includes('--all')

// Untracked files that .gitignore does not hide count in both modes: a
// commit would add them as new files.
const untracked = gitPaths(['ls-files', '--others', '--exclude-standard', '-z'])
const candidates = all
  ? [...gitPaths(['ls-files', '--cached', '-z']), ...untracked]
  : [...gitPaths(['diff', 'HEAD', '--name-only', '--diff-filter=ACMR', '-z']), ...untracked]

/** The size on disk, so unstaged edits count; undefined for a missing or non-file path. */
function sizeOf(file: string): number | undefined {
  try {
    const stat = statSync(file)
    return stat.isFile() ? stat.size : undefined
  } catch {
    return undefined
  }
}

const tooBig: { file: string; tokens: number }[] = []

for (const file of new Set(candidates)) {
  if (isIgnored(file)) continue

  const size = sizeOf(file)
  if (size === undefined) continue

  const tokens = toTokens(size)
  if (tokens > MAX_TOKENS && (all || wasWithinLimit(file))) {
    tooBig.push({ file, tokens })
  }
}

tooBig.sort((a, b) => b.tokens - a.tokens)

if (tooBig.length === 0) {
  console.log(
    all
      ? `No file is over ${MAX_TOKENS} tokens.`
      : `No changed file would block the commit (limit ${MAX_TOKENS} tokens).`
  )
  process.exit(0)
}

console.error(`
${
  all
    ? `${tooBig.length} file(s) are over ${MAX_TOKENS} tokens (bytes / ${BYTES_PER_TOKEN}).`
    : `${tooBig.length} changed file(s) would block the commit: over ${MAX_TOKENS} tokens (bytes / ${BYTES_PER_TOKEN}).`
}

${formatList(tooBig)}

${SPLIT_HELP}
`)

process.exit(1)
