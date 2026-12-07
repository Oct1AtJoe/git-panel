import { build } from 'esbuild'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildFileIcons } from './build-file-icons.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(`${root}/dist/public`, { recursive: true })
const { iconCount } = buildFileIcons(root)

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Git Panel</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="stylesheet" href="/app.css" />
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/app.js"></script>
</body>
</html>
`
writeFileSync(`${root}/dist/public/index.html`, html, 'utf8')
copyFileSync(`${root}/icon.svg`, `${root}/dist/public/icon.svg`)

await Promise.all([
  build({
    entryPoints: [`${root}/src/host/cli.ts`],
    outfile: `${root}/dist/cli.mjs`,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    sourcemap: true,
    logLevel: 'warning',
  }),
  build({
    entryPoints: [`${root}/src/client/main.tsx`],
    outfile: `${root}/dist/public/app.js`,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    sourcemap: true,
    logLevel: 'warning',
  }),
])

console.log(`build done: dist/cli.mjs + dist/public/ (${iconCount} file icons)`)
