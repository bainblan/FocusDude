// Puts the vision runtime and models where the renderer can load them offline.
import { cp, mkdir, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, 'src/renderer/public/vision')
const base = 'https://storage.googleapis.com/mediapipe-models'
const models = {
  'face_landmarker.task': `${base}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  'efficientdet_lite0.tflite': `${base}/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite`
}

await mkdir(out, { recursive: true })
await cp(path.join(root, 'node_modules/@mediapipe/tasks-vision/wasm'), path.join(out, 'wasm'), {
  recursive: true,
  filter: (src) => !path.basename(src).startsWith('mask_tracker')
})

await Promise.all(
  Object.entries(models).map(async ([name, url]) => {
    const file = path.join(out, name)
    if (await stat(file).then((s) => s.size > 0, () => false)) return
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Could not download ${name}: HTTP ${res.status}`)
    await writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()))
    await rename(`${file}.part`, file)
    console.log(`Downloaded ${name}`)
  })
)
