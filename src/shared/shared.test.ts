import { describe, expect, it } from 'vitest'
import { DistractionEngine, type EngineInput, type EngineOutput } from './engine'
import { classify, gazeFrom } from './gaze'
import { guessVerdict, windowKey } from './windows'

const working: EngineInput = {
  attention: 'screen', bookVisible: false, paperNotes: false, screen: 'on_task', photo: null
}

function rig(engine = new DistractionEngine()) {
  let now = 0
  const warnings: number[] = []
  let out: EngineOutput = engine.step(now, working)
  return {
    engine,
    warnings,
    run(seconds: number, patch: Partial<EngineInput> = {}) {
      for (let i = 0; i < seconds * 4; i++) {
        out = engine.step((now += 250), { ...working, ...patch })
        if (out.warn) warnings.push(out.warn)
      }
      return out
    }
  }
}

describe('DistractionEngine', () => {
  it('goes straight to red for an unrelated window', () => {
    expect(rig().run(2, { screen: 'off_task' })).toMatchObject({ phase: 'red', reason: 'screen' })
  })

  it('tolerates a glance, then goes yellow, then red', () => {
    const r = rig()
    expect(r.run(4, { attention: 'away' }).phase).toBe('focused')
    expect(r.run(2, { attention: 'away' }).phase).toBe('yellow')
    expect(r.run(10, { attention: 'away' }).phase).toBe('red')
  })

  it('escalates warnings and keeps repeating the last level', () => {
    const r = rig()
    r.run(60, { attention: 'phone' })
    expect(r.warnings).toEqual([1, 2, 3, 3, 3])
  })

  it('turns green on return, then goes away', () => {
    const r = rig()
    r.run(5, { attention: 'phone' })
    expect(r.run(2).phase).toBe('recovering')
    expect(r.run(3).phase).toBe('focused')
  })

  it('continues the same episode after a brief return', () => {
    const r = rig()
    r.run(16, { attention: 'phone' })
    r.run(2)
    expect(r.run(2, { attention: 'phone' }).phase).toBe('red')
    expect(r.engine.alerts).toBe(1)
    expect(r.warnings).toEqual([1, 2])
  })

  it('accepts looking down when notes or a book are involved', () => {
    expect(rig().run(60, { attention: 'down', paperNotes: true }).phase).toBe('focused')
    expect(rig().run(60, { attention: 'down', bookVisible: true }).phase).toBe('focused')
    expect(rig().run(12, { attention: 'down' }).phase).toBe('yellow')
  })

  it('still catches a phone while taking notes', () => {
    expect(rig().run(4, { attention: 'phone', paperNotes: true }).phase).toBe('yellow')
  })

  it('ignores a single bad frame', () => {
    const r = rig()
    for (let i = 0; i < 40; i++) {
      r.run(0.25, { attention: 'phone' })
      expect(r.run(0.5).phase).toBe('focused')
    }
  })

  it('does not count time asleep', () => {
    const e = new DistractionEngine()
    e.step(0, working)
    expect(e.step(3_600_000, { ...working, attention: 'absent' }).phase).toBe('focused')
  })

  it('accounts for every second exactly once', () => {
    const r = rig()
    r.run(20)
    r.run(20, { attention: 'away' })
    r.run(20)
    expect(r.engine.focusedMs + r.engine.totalDistractedMs).toBe(60_000)
  })
})

describe('gaze', () => {
  const facing = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, x, y, z, 0, 0, 0, 0, 1]

  it('reads head direction', () => {
    expect(gazeFrom(facing(0, 0, 1), {})).toEqual({ yaw: 0, pitch: 0 })
    expect(gazeFrom(facing(0, -0.5, 0.866), {}).pitch).toBeCloseTo(-30, 0)
    expect(gazeFrom(facing(0.707, 0, 0.707), {}).yaw).toBeCloseTo(45, 0)
  })

  it('classifies attention', () => {
    const at = (yaw: number, pitch: number, phoneArea = 0) => classify({ gaze: { yaw, pitch }, phoneArea }, 'normal')
    expect(at(5, -5)).toBe('screen')
    expect(at(50, 0)).toBe('away')
    expect(at(0, -30)).toBe('down')
    expect(at(0, -30, 0.01)).toBe('phone')
    expect(at(0, 0, 0.01)).toBe('screen')
    expect(at(0, 0, 0.1)).toBe('phone')
    expect(classify({ gaze: null, phoneArea: 0 }, 'normal')).toBe('absent')
  })
})

describe('windows', () => {
  it('ignores counters and unsaved markers', () => {
    expect(windowKey('Chrome', '(3) Rome - YouTube')).toBe(windowKey('Chrome', '(12) Rome - YouTube'))
    expect(windowKey('Code', '● a.ts')).toBe(windowKey('Code', 'a.ts'))
  })

  it('flags only well-known time sinks, unless they are the goal', () => {
    expect(guessVerdict('Chrome', 'TikTok - Make Your Day', 'Roman essay')).toBe('off_task')
    expect(guessVerdict('Chrome', 'Home / X - Google Chrome', 'Roman essay')).toBe('off_task')
    expect(guessVerdict('Chrome', 'Roman aqueducts - Wikipedia', 'Roman essay')).toBe('neutral')
    expect(guessVerdict('Chrome', 'Feed | LinkedIn', 'Update my LinkedIn')).toBe('neutral')
    expect(guessVerdict('Chrome', 'Steamed hams recipe', 'cook')).toBe('neutral')
  })
})
