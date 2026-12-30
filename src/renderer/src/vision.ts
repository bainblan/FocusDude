import { FaceLandmarker, FilesetResolver, ObjectDetector, type FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import { classify, gazeFrom, median, type Gaze } from '../../shared/gaze'
import type { AttentionReport, Strictness } from '../../shared/types'
import type { Trace } from './trace'

const LOOK_EVERY_MS = 200
/** While you're in the app, the face is also traced between looks so the drawing keeps up with the video. */
const TRACES_PER_LOOK = 3
/** Objects are slower to detect and change less, so check them on every third look. */
const OBJECTS_EVERY = 3
const CALIBRATION_SAMPLES = 12
/** How much each new sample moves the smoothed gaze; hides blinks. */
const SMOOTHING = 0.4
const PHOTO_WIDTH = 640

export interface Look extends AttentionReport {
  gaze: Gaze | null
  calibrating: boolean
}

/** Only shows the picture. Nothing is analysed until a Watcher starts. */
export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 960, frameRate: 15 } })
  try {
    video.srcObject = stream
    await video.play()
    return stream
  } catch (error) {
    stream.getTracks().forEach((t) => t.stop())
    throw error
  }
}

/** Watches the webcam. Everything here runs on this computer. */
export class Watcher {
  private timer = 0
  private ticks = 0
  private count = 0
  private smooth: Gaze | null = null
  private samples: Gaze[] = []
  private baseline: Gaze | null = null
  private phoneArea = 0
  private bookVisible = false
  private things: Trace['things'] = []

  private constructor(
    private video: HTMLVideoElement,
    private stream: MediaStream,
    private faces: FaceLandmarker,
    private objects: ObjectDetector,
    private strictness: Strictness,
    private onLook: (look: Look) => void,
    private onTrace: (trace: Trace) => void
  ) {
    this.timer = window.setInterval(() => this.tick(), LOOK_EVERY_MS / TRACES_PER_LOOK)
  }

  static async start(
    video: HTMLVideoElement,
    stream: MediaStream,
    strictness: Strictness,
    onLook: (look: Look) => void,
    onTrace: (trace: Trace) => void
  ): Promise<Watcher> {
    const url = (file: string): string => new URL(`vision/${file}`, document.baseURI).href
    const wasm = await FilesetResolver.forVisionTasks(url('wasm'))
    const faces = await FaceLandmarker.createFromOptions(wasm, {
      baseOptions: { modelAssetPath: url('face_landmarker.task') },
      runningMode: 'VIDEO',
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true
    })
    try {
      const objects = await ObjectDetector.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: url('efficientdet_lite0.tflite') },
        runningMode: 'VIDEO',
        scoreThreshold: 0.4,
        categoryAllowlist: ['cell phone', 'book']
      })
      return new Watcher(video, stream, faces, objects, strictness, onLook, onTrace)
    } catch (error) {
      faces.close()
      throw error
    }
  }

  recalibrate(): void {
    this.baseline = null
    this.samples = []
  }

  snapshot(): string {
    const canvas = document.createElement('canvas')
    canvas.width = PHOTO_WIDTH
    canvas.height = Math.round((PHOTO_WIDTH * this.video.videoHeight) / this.video.videoWidth)
    canvas.getContext('2d')!.drawImage(this.video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1]
  }

  /** Leaves the camera on. */
  stop(): void {
    clearInterval(this.timer)
    this.faces.close()
    this.objects.close()
  }

  private tick(): void {
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !this.video.videoWidth) return
    if (!this.stream.active) return
    const looking = this.ticks++ % TRACES_PER_LOOK === 0
    if (!looking && !document.hasFocus()) return
    const now = performance.now()
    const result = this.faces.detectForVideo(this.video, now)
    if (looking) this.look(now, result)
    this.onTrace({ face: result.faceLandmarks[0] ?? null, gaze: this.smooth, things: this.things })
  }

  private look(now: number, result: FaceLandmarkerResult): void {
    if (this.count++ % OBJECTS_EVERY === 0) this.findObjects(now)

    const gaze = this.findGaze(result)
    if (!this.baseline && gaze) {
      this.samples.push(gaze)
      if (this.samples.length >= CALIBRATION_SAMPLES) {
        this.baseline = { yaw: median(this.samples.map((g) => g.yaw)), pitch: median(this.samples.map((g) => g.pitch)) }
      }
    }

    const relative = gaze && this.baseline
      ? { yaw: gaze.yaw - this.baseline.yaw, pitch: gaze.pitch - this.baseline.pitch }
      : null
    const calibrating = !this.baseline
    this.onLook({
      gaze: relative,
      calibrating,
      // Without a baseline there is nothing to compare a visible face with yet.
      attention: calibrating && gaze ? 'unknown' : classify({ gaze: relative, phoneArea: this.phoneArea }, this.strictness),
      bookVisible: this.bookVisible
    })
  }

  private findGaze(result: FaceLandmarkerResult): Gaze | null {
    const matrix = result.facialTransformationMatrixes[0]
    if (!matrix) return (this.smooth = null)
    const eyes = Object.fromEntries(
      (result.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score])
    )
    const raw = gazeFrom(matrix.data, eyes)
    const s = this.smooth
    this.smooth = s
      ? { yaw: s.yaw + SMOOTHING * (raw.yaw - s.yaw), pitch: s.pitch + SMOOTHING * (raw.pitch - s.pitch) }
      : raw
    return this.smooth
  }

  private findObjects(now: number): void {
    const { videoWidth, videoHeight } = this.video
    this.phoneArea = 0
    this.bookVisible = false
    this.things = []
    for (const d of this.objects.detectForVideo(this.video, now).detections) {
      const isBook = d.categories[0]?.categoryName === 'book'
      if (isBook) this.bookVisible = true
      if (!d.boundingBox) continue
      const { originX, originY } = d.boundingBox
      const width = d.boundingBox.width / videoWidth
      const height = d.boundingBox.height / videoHeight
      if (!isBook) this.phoneArea = Math.max(this.phoneArea, width * height)
      this.things.push({ name: isBook ? 'Book' : 'Phone', x: originX / videoWidth, y: originY / videoHeight, width, height })
    }
  }
}

export function explainCamera(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'Camera access is blocked. Allow it in your system privacy settings, then try again.'
  if (name === 'NotFoundError') return 'No camera found. Plug one in, then try again.'
  if (name === 'NotReadableError') return 'Another app is using your camera. Close it, then try again.'
  return `The camera didn't start: ${error instanceof Error ? error.message : String(error)}`
}
