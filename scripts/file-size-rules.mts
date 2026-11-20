/**
 * Rules shared by the file-size checks: the pre-commit hook
 * (check-file-size.mts, staged files) and the on-demand command
 * (check-file-size-all.mts, the working tree). Edit limits and skipped paths
 * here so both checks stay in step. Plain Node: .mts runs as an ES module
 * with its types stripped, no build step.
 */

import { spawnSync } from 'node:child_process'

export const MAX_TOKENS = 5000

export const BYTES_PER_TOKEN = 4

/** Files nobody writes by hand here: lockfiles, codegen, binaries, vendored and generated docs. */
const IGNORED_PATHS = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|go\.sum)$/,
  /\.lock$/,
  /(^|\/)(generated|__generated__|node_modules|dist|patches)\//,
  /\.(generated|gen|min)\.[a-z]+$/,
  /\.(snap|svg|map|pdf|png|jpe?g|gif|webp|ico|icns|mp4|mov|woff2?|ttf|otf|zip|gz|pen)$/i,
  // Written by tools: trail's repo map and learnings, the impeccable design
  // sidecars, the vendored agent skills.
  /^(graft|\.trail|\.agents|\.claude)\//,
  /(^|\/)\.impeccable\//,
  /(^|\/)(CHANGELOG|LICENSE)\.md$/,
  // Audit reports, kept as one document each by design.
  /^(SECURITY_AUDIT_REPORT\.md|AUDIT_FINDINGS_DETAIL\.md|audit_findings\.json)$/,
]

export const isIgnored = (file: string) => IGNORED_PATHS.some((pattern) => pattern.test(file))

/** Run git; its stdout as text and its exit code. */
export const git = (args: string[]) => {
  const result = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout ?? '' }
}

/** NUL-separated git output (from a `-z` command) as a list of paths. */
export const gitPaths = (args: string[]) => git(args).stdout.split('\0').filter(Boolean)

export const toTokens = (bytes: number) => Math.ceil(bytes / BYTES_PER_TOKEN)

/** Tokens of a git object such as ":file" or "HEAD:file"; 0 when it is missing. */
export const tokensOf = (object: string) => {
  const result = git(['cat-file', '-s', object])
  return result.status === 0 ? toTokens(Number(result.stdout.trim())) : 0
}

/** True when the file was within the limit before this change (in HEAD and, mid-merge, MERGE_HEAD). */
export const wasWithinLimit = (file: string) =>
  tokensOf(`HEAD:${file}`) <= MAX_TOKENS && tokensOf(`MERGE_HEAD:${file}`) <= MAX_TOKENS

export const formatList = (files: { file: string; tokens: number }[]) =>
  files.map(({ file, tokens }) => `  - ${file} (~${tokens} tokens)`).join('\n')

export const SPLIT_HELP = `Big files are hard for agents to read and edit. Split each one:

  1. Read the file. Find 2-4 parts that each do one job
     (for example: types, helpers, one feature, one route group).
  2. Create a new file next to it for each part. Name it for its job,
     for example "item-detail-fields.tsx". Do not use "part2" or "utils".
  3. Move the code to the new files. Do not rewrite it.
  4. Keep the old file as the entry point. Import from the new files and
     re-export only what other files already import, so callers do not change.
  5. Tests, MDX, and Markdown: split by describe block or by heading into
     files of the same kind.
  6. Check the touched package: "pnpm --filter <package> typecheck" for a
     TypeScript app or package, "go build ./... && go test ./..." in apps/api.
  7. Run "git add" on the new files and the old file. Commit again.

Do not bypass this check with "--no-verify". If a file is not written by
hand (codegen, fixtures, data), add its path to IGNORED_PATHS in
scripts/file-size-rules.mts.`
