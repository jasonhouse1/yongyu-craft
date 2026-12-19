// 以原型本身的純幾何函式作為唯一來源。資料經標準輸入交給本機建模程式。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { runInNewContext } from 'node:vm'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const document = readFileSync(here('../prototype/index.html'), 'utf8')
const source = document.match(/<script id="geometry">([\s\S]*?)<\/script>/)?.[1]
if (!source) throw Error('找不到幾何定義')
const meshes = runInNewContext(source + '\n;[metalwork(),brilliant().target]', {}, {timeout: 10000})
for (const {vertices, indices} of meshes) {
  if (vertices.length % 6 || indices.length % 3 || !vertices.every(Number.isFinite)
      || !indices.every(i => Number.isInteger(i) && i >= 0 && i < vertices.length / 6)) {
    throw Error('頂點或索引資料不完整')
  }
}
const processResult = spawnSync(process.argv[2] || 'blender', [
  '-b', '--factory-startup', '--offline-mode', '--disable-autoexec', '--python-exit-code', '1',
  '--python', here('export.py'), '--', here('solitaire.glb')
], {input: JSON.stringify(meshes), encoding: 'utf8', windowsHide: true})
if (processResult.error || processResult.status !== 0) {
  // 不轉印主機路徑或建模程式的環境資訊。
  console.error('本機匯出未完成。請確認執行檔及內建 glTF 匯出器可用。')
  console.error(processResult.stdout?.split('\n').filter(s => /Error:|Exception:/.test(s)).map(s=>s.replace(/[A-Za-z]:[\\/].*/, '<本機路徑>')).join('\n'))
  process.exit(1)
}

const bytes = readFileSync(here('solitaire.glb'))
if (bytes.toString('ascii',0,4) !== 'glTF' || bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length) throw Error('檔頭或長度不符')
const gltf = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)))
if (gltf.meshes.length !== 2 || gltf.buffers.some(b => b.uri) || gltf.images?.length) {
  throw Error('模型分件或資源封裝不符')
}
console.log(JSON.stringify({
  bytes: bytes.length, generator: gltf.asset.generator, extensions: gltf.extensionsUsed,
  parts: gltf.meshes.map(m=>[m.name, gltf.accessors[m.primitives[0].indices].count/3]),
  materials: gltf.materials.map(m=>m.name)
}))
