import { FaceLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { Gaze } from '../../shared/gaze'

/** What the models found in a frame, in fractions of the frame's size. */
export interface Trace {
  face: NormalizedLandmark[] | null
  /** Relative to the camera, not to the calibrated pose, so the lines point where the eyes do. */
  gaze: Gaze | null
  things: { name: 'Phone' | 'Book'; x: number; y: number; width: number; height: number }[]
}

const RED = '#ff2d2d'
const WHITE = '#ffffff'
const MESH = FaceLandmarker.FACE_LANDMARKS_TESSELATION
const OUTLINE = FaceLandmarker.FACE_LANDMARKS_CONTOURS
const DOTS = [...new Set(OUTLINE.flatMap((c) => [c.start, c.end]))]
const IRISES = [468, 473]
/** The outer edges of the face, level with the eyes. */
const SIDES = [234, 454]
const RAD = Math.PI / 180

/** Draws over the mirrored video. Points are flipped here, not in CSS, so that labels stay readable. */
export function drawTrace(canvas: HTMLCanvasElement, video: HTMLVideoElement, { face, gaze, things }: Trace): void {
  // Setting the size also clears the last frame.
  const w = (canvas.width = video.videoWidth)
  const h = (canvas.height = video.videoHeight)
  const ctx = canvas.getContext('2d')!
  const unit = w / 640
  const px = (x: number): number => (1 - x) * w

  const dot = (x: number, y: number, radius: number): void => {
    ctx.beginPath()
    ctx.arc(x, y, radius * unit, 0, Math.PI * 2)
    ctx.fill()
  }

  if (face) {
    // Smaller marks on a face further away, so they don't blot out the eyes.
    const size = Math.max(0.5, Math.min(1, Math.abs(face[SIDES[0]].x - face[SIDES[1]].x) / 0.3))
    const lines = (edges: typeof MESH, width: number, alpha: number): void => {
      ctx.globalAlpha = alpha
      ctx.lineWidth = width * size * unit
      ctx.beginPath()
      for (const { start, end } of edges) {
        ctx.moveTo(px(face[start].x), face[start].y * h)
        ctx.lineTo(px(face[end].x), face[end].y * h)
      }
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    ctx.strokeStyle = WHITE
    lines(MESH, 0.4, 0.35)
    lines(OUTLINE, 0.9, 0.95)
    ctx.fillStyle = RED
    for (const i of DOTS) dot(px(face[i].x), face[i].y * h, 1.2 * size)

    const reach = w * 0.22
    for (const i of IRISES) {
      const [x, y] = [px(face[i].x), face[i].y * h]
      if (gaze) {
        const [endX, endY] = [x - Math.sin(gaze.yaw * RAD) * reach, y - Math.sin(gaze.pitch * RAD) * reach]
        ctx.strokeStyle = RED
        ctx.lineWidth = 1.6 * size * unit
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(endX, endY)
        ctx.stroke()
        ctx.fillStyle = RED
        dot(endX, endY, 2.4 * size)
      }
      ctx.fillStyle = WHITE
      dot(x, y, 2.4 * size)
    }
  }

  for (const t of things) {
    const [left, top, right, bottom] = [px(t.x + t.width), t.y * h, px(t.x), (t.y + t.height) * h]
    ctx.strokeStyle = WHITE
    ctx.lineWidth = 1.6 * unit
    ctx.strokeRect(left, top, right - left, bottom - top)
    ctx.fillStyle = RED
    for (const x of [left, right]) for (const y of [top, bottom]) dot(x, y, 3)

    ctx.font = `600 ${13 * unit}px 'Gabarito Variable', sans-serif`
    const labelWidth = ctx.measureText(t.name).width + 12 * unit
    const labelX = Math.max(0, left)
    const labelY = Math.max(0, top - 26 * unit)
    ctx.fillStyle = WHITE
    ctx.fillRect(labelX, labelY, labelWidth, 20 * unit)
    ctx.fillStyle = '#1b1f3b'
    ctx.fillText(t.name, labelX + 6 * unit, labelY + 14.5 * unit)
  }
}
