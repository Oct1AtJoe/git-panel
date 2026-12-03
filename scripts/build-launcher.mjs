import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

if (process.platform !== 'win32') {
  console.log('skip launcher build on non-win32')
  process.exit(0)
}

const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
]
const csc = cscCandidates.find((p) => existsSync(p))
if (!csc) {
  throw new Error('csc.exe not found under .NET Framework v4.0.30319')
}

const src = join(root, 'src', 'launcher', 'GitPanel.cs')
const ico = join(root, 'bin', 'git-panel.ico')
const out = join(root, 'bin', 'GitPanel.exe')

const args = [
  '/nologo',
  '/optimize+',
  '/target:winexe',
  ...(existsSync(ico) ? [`/win32icon:${ico}`] : []),
  '/r:System.dll',
  '/r:System.Management.dll',
  '/r:System.Windows.Forms.dll',
  `/out:${out}`,
  src,
]

execFileSync(csc, args, { stdio: 'inherit' })
console.log(`launcher build done: ${out}`)
