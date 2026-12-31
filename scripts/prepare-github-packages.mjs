#!/usr/bin/env node
// Prepare the GitHub Packages build without changing the npmjs package identity.
// Usage: node scripts/prepare-github-packages.mjs [repo-root]
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] ?? process.cwd())
const owner = (process.env.GITHUB_REPOSITORY_OWNER ?? 'jerry-hub26').toLowerCase()
const pkgPath = join(root, 'package.json')
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const shortName = pkg.name.replace(/^@[^/]+\//, '')
const scopedName = `@${owner}/${shortName}`

if (!/^[a-z0-9][a-z0-9._-]*$/.test(owner) || !/^[a-z0-9][a-z0-9._-]*$/.test(shortName)) {
  throw new Error(`Invalid GitHub Packages name: ${scopedName}`)
}

// 1. The published name and registry live only in the CI build.
pkg.name = scopedName
pkg.publishConfig = {
  ...pkg.publishConfig,
  registry: 'https://npm.pkg.github.com',
  access: 'public',
}
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)

function replaceOne(relativePath, pattern, replacement, description) {
  const filePath = join(root, relativePath)
  const before = readFileSync(filePath, 'utf8')
  const matches = before.match(new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`)) ?? []
  if (matches.length !== 1) {
    throw new Error(`${relativePath}: expected one ${description}, found ${matches.length}`)
  }
  const after = before.replace(pattern, replacement)
  if (after === before) throw new Error(`${relativePath}: ${description} did not change`)
  writeFileSync(filePath, after)
}

// 2. DSH reads the bundle name from the Cordis patch.
replaceOne(
  'cordis.patch.yml',
  /^(\s+name:\s*)['"]dsh-claude-pet['"]\s*$/m,
  (_, prefix) => `${prefix}'${scopedName}'`,
  'bundle name',
)

// 3. The web client must register under the same id as its npm package.
replaceOne(
  'lib/client.js',
  /^(\s*id:\s*)'dsh-claude-pet',$/m,
  (_, prefix) => `${prefix}'${scopedName}',`,
  'ModuleLoader id',
)

console.log(`Prepared ${scopedName}@${pkg.version} for GitHub Packages`)
