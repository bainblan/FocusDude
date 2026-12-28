import type { Attention, Strictness } from './types'

export interface Gaze {
  /** Degrees. Positive is towards the person's own left. */
  yaw: number
  /** Degrees. Negative is down. */
  pitch: number
}

const DEG = 180 / Math.PI
/** Roughly how far the eyes turn, in degrees, at a full blendshape score. */
const EYE_RANGE = 25

/** Combines head pose (column-major 4x4 matrix) with where the eyes point in the head. */
export function gazeFrom(matrix: ArrayLike<number>, eyes: Record<string, number>): Gaze {
  // Column three is the direction the face points: x right, y up, z towards the camera.
  const [x, y, z] = [matrix[8], matrix[9], matrix[10]]
  const e = (name: string): number => eyes[name] ?? 0
  const eyeYaw =
    (e('eyeLookOutLeft') - e('eyeLookInLeft') + e('eyeLookInRight') - e('eyeLookOutRight')) / 2
  const eyePitch =
    (e('eyeLookUpLeft') + e('eyeLookUpRight') - e('eyeLookDownLeft') - e('eyeLookDownRight')) / 2
  return {
    yaw: Math.atan2(x, z) * DEG + eyeYaw * EYE_RANGE,
    pitch: Math.asin(Math.max(-1, Math.min(1, y / Math.hypot(x, y, z)))) * DEG + eyePitch * EYE_RANGE
  }
}

const LIMITS: Record<Strictness, { yaw: number; down: number; up: number }> = {
  chill: { yaw: 45, down: -28, up: 32 },
  normal: { yaw: 33, down: -21, up: 25 },
  strict: { yaw: 25, down: -16, up: 20 }
}

/** A phone this large in frame is being held up, not lying on the desk. */
const HELD_PHONE_AREA = 0.04

export interface Sighting {
  /** Relative to the calibrated "looking at my screen" pose; null when no face is visible. */
  gaze: Gaze | null
  /** Largest phone, as a fraction of the frame; 0 when none is visible. */
  phoneArea: number
}

export function classify({ gaze, phoneArea }: Sighting, strictness: Strictness): Attention {
  const limit = LIMITS[strictness]
  const direction: Attention = !gaze
    ? 'absent'
    : gaze.pitch < limit.down
      ? 'down'
      : Math.abs(gaze.yaw) > limit.yaw || gaze.pitch > limit.up
        ? 'away'
        : 'screen'
  if (phoneArea > 0 && (direction !== 'screen' || phoneArea >= HELD_PHONE_AREA)) return 'phone'
  return direction
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length === 0 ? 0 : s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
