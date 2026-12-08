import { build } from 'esbuild'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildFileIcons } from './build-file-icons.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(`${root}/dist/tauri-public`, { recursive: true })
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
writeFileSync(`${root}/dist/tauri-public/index.html`, html, 'utf8')
copyFileSync(`${root}/icon.svg`, `${root}/dist/tauri-public/icon.svg`)

await build({
  entryPoints: [`${root}/src/client/main.tsx`],
  outfile: `${root}/dist/tauri-public/app.js`,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  sourcemap: false,
  logLevel: 'warning',
})

console.log(`build done: dist/tauri-public/ (${iconCount} file icons)`)
