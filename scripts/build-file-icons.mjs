/**
 * 从开发依赖 material-icon-theme 提取离线 SVG 包与精简客户端规则索引。
 * 产出的 dist/tauri-assets/file-icons.json 供 Rust 编译期内嵌分发，
 * src/client/generated/file-icon-manifest.json 由前端同步导入用于零闪烁匹配。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function buildFileIcons(root) {
  const themeDir = join(root, 'node_modules', 'material-icon-theme')
  const manifestPath = join(themeDir, 'dist', 'material-icons.json')
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing material-icon-theme manifest at ${manifestPath}. Run pnpm install first.`)
  }

  const raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const svgs = {}

  for (const [key, def] of Object.entries(raw.iconDefinitions)) {
    const fileName = def.iconPath.replace(/^\.\.?\/icons\//, '').replace(/^\.\//, '')
    const svgPath = join(themeDir, 'icons', fileName)
    svgs[key] = readFileSync(svgPath, 'utf8').trim()
  }

  const compact = {
    f: raw.file,
    d: raw.folder,
    do: raw.folderExpanded,
    fe: raw.fileExtensions ?? {},
    fn: raw.fileNames ?? {},
    dn: raw.folderNames ?? {},
    lfe: raw.light?.fileExtensions ?? {},
    lfn: raw.light?.fileNames ?? {},
    ldn: raw.light?.folderNames ?? {},
  }

  // 构建期校验：所有映射引用与文件夹展开变体必须在 SVG 字典内有对应条目。
  const required = new Set([compact.f, compact.d, compact.do])
  for (const v of [
    ...Object.values(compact.fe),
    ...Object.values(compact.fn),
    ...Object.values(compact.lfe),
    ...Object.values(compact.lfn),
  ]) {
    required.add(v)
  }
  for (const v of [...Object.values(compact.dn), ...Object.values(compact.ldn)]) {
    required.add(v)
    required.add(v.endsWith('_light') ? `${v.slice(0, -6)}-open_light` : `${v}-open`)
  }
  for (const key of required) {
    if (!svgs[key]) {
      throw new Error(`Missing SVG asset for icon key "${key}"`)
    }
  }

  const outManifest = join(root, 'src', 'client', 'generated', 'file-icon-manifest.json')
  mkdirSync(dirname(outManifest), { recursive: true })
  const manifestJson = JSON.stringify(compact)
  writeFileSync(outManifest, manifestJson, 'utf8')

  const outPack = join(root, 'dist', 'tauri-assets', 'file-icons.json')
  mkdirSync(dirname(outPack), { recursive: true })
  writeFileSync(outPack, JSON.stringify(svgs), 'utf8')

  return { iconCount: Object.keys(svgs).length, manifestBytes: manifestJson.length }
}
