import { describe, expect, it } from 'vitest'
import { DistractionEngine, type EngineInput, type EngineOutput } from './engine'
import { classify, gazeFrom } from './gaze'
import type { Verdict } from './types'
import { isNewer } from './version'
import { couldDistract, guessVerdict, settleVerdict, showing, subjectOf, windowKey } from './windows'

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

  it('allows neutral windows for a while, but not forever', () => {
    const r = rig()
    expect(r.run(40, { screen: 'neutral' }).phase).toBe('focused')
    expect(r.run(6, { screen: 'neutral' })).toMatchObject({ phase: 'yellow', reason: 'stalling' })
    expect(r.run(3).phase).toBe('recovering')
  })

  it('forgives neutral windows between stretches of work', () => {
    const r = rig()
    for (let i = 0; i < 10; i++) {
      r.run(20, { screen: 'neutral' })
      expect(r.run(15).phase).toBe('focused')
    }
  })

  it('does not count paper notes as idling in a neutral window', () => {
    expect(rig().run(300, { screen: 'neutral', attention: 'down', paperNotes: true }).phase).toBe('focused')
  })

  it('reacts to a phone no sooner after time in a neutral window', () => {
    const r = rig()
    r.run(30, { screen: 'neutral' })
    expect(r.run(2, { attention: 'phone' }).phase).toBe('focused')
  })

  it('stays red while hopping between unrelated pages', () => {
    const r = rig()
    r.run(3, { screen: 'off_task' })
    for (let i = 0; i < 5; i++) {
      expect(r.run(3, { screen: 'checking' }).phase).toBe('red')
      r.run(2, { screen: 'off_task' })
    }
    expect(r.engine.alerts).toBe(1)
    expect(r.run(2).phase).toBe('recovering')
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
})

describe('judging windows without Claude', () => {
  const ROME = 'researching and writing about the roman empire'
  const chrome = (title: string) => ({ app: 'Google Chrome', title: title ? `${title} - Google Chrome` : 'Google Chrome' })
  const check = (expected: Verdict, titles: string[], goals = ROME) => {
    for (const t of titles) expect(guessVerdict(chrome(t), goals), t).toBe(expected)
  }

  it('flags unrelated pages of every kind', () =>
    check('off_task', [
      'JoJo Siwa - Wikipedia',
      'jojo siwa - Google Search',
      'JoJo Siwa (@itsjojosiwa) • Instagram photos and videos',
      'JoJo Siwa - Karma (Official Video) - YouTube',
      '(4) I Survived 100 Days in the Arctic - YouTube',
      'TikTok - Make Your Day',
      'Home / X',
      'Rome is overrated : r/unpopularopinion',
      'Watch Gladiators of Rome | Netflix',
      'Feed | LinkedIn',
      'Amazon.com: Running shoes',
      'Vintage lamp | eBay',
      'NBA Scores - ESPN',
      'Breaking News, Latest News and Videos | CNN',
      'Wordle - The New York Times',
      '2048 - Play free online games',
      'Cheap flights to Miami | Expedia',
      'Romance novels to read this winter - Goodreads',
      'Easy banana bread recipe',
      'google docs tips - Google Search'
    ]))

  it('leaves the work alone', () =>
    check('on_task', [
      'Roman Empire - Wikipedia',
      'fall of rome causes - Google Search',
      'The Fall of Rome Explained - YouTube',
      'Why the Romans built roads - YouTube',
      'English 1101 final - Google Docs',
      'Untitled document - Google Docs',
      'aqueducts - Google Scholar',
      'smith_2004.pdf',
      'Dashboard | Canvas',
      'Free Citation Generator | MyBib',
      'Untitled | Notion'
    ]))

  it('lets harmless pages through for now', () =>
    check('neutral', ['', 'New Tab', 'Google', 'YouTube', '(4) YouTube', 'Inbox (12) - me@example.com - Gmail', 'ChatGPT']))

  it('judges apps', () => {
    const app = (name: string, title = name, goals = ROME, path = '') => guessVerdict({ app: name, title, path }, goals)
    expect(app('Microsoft Word', 'Document1 - Word')).toBe('on_task')
    expect(app('Discord', '#general | Friends - Discord')).toBe('off_task')
    expect(app('Hades', 'Hades', ROME, 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Hades\\Hades.exe')).toBe('off_task')
    expect(app('VLC media player', 'Shrek.mkv - VLC media player')).toBe('off_task')
    expect(app('VLC media player')).toBe('neutral')
    expect(app('VLC media player', 'Roman roads.mp4 - VLC media player')).toBe('on_task')
    expect(app('Preview', 'smith_2004.pdf')).toBe('on_task')
    expect(app('Windows Explorer', 'Downloads')).toBe('neutral')
    expect(app('Spotify', 'Some Artist - Some Song')).toBe('neutral')
    expect(app('Some Unknown App')).toBe('neutral')
  })

  it('counts coding as work only when the goal is coding', () => {
    const code = { app: 'Visual Studio Code', title: 'reddit.ts - focusdude - Visual Studio Code' }
    expect(guessVerdict(code, ROME)).toBe('neutral')
    expect(guessVerdict(code, 'fix bugs in my app')).toBe('on_task')
    check('on_task', ['bainblan/FocusDude: a study buddy · GitHub'], 'fix bugs in my app')
  })

  it('respects goals that name a site, and goals with no topic', () => {
    expect(guessVerdict(chrome('Feed | LinkedIn'), 'update my LinkedIn')).not.toBe('off_task')
    check('neutral', ['Khan Academy | Free courses'], 'finish my homework')
    check('off_task', ['TikTok - Make Your Day'], 'finish my homework')
  })

  it('learns from pages the user vouches for, but not their whole site', () => {
    const vouched = subjectOf('Google Chrome', 'Julius Caesar - Wikipedia - Google Chrome')
    expect(guessVerdict(chrome('Julius Caesar - Wikipedia'), ROME)).toBe('off_task')
    expect(guessVerdict(chrome('Assassination of Julius Caesar - Britannica'), ROME, vouched)).toBe('on_task')
    expect(guessVerdict(chrome('JoJo Siwa - Wikipedia'), ROME, vouched)).toBe('off_task')
  })

  it("copes with other browsers' titles", () => {
    const edge = (title: string) => guessVerdict({ app: 'Microsoft Edge', title: `${title} - Personal - Microsoft\u200b Edge` }, ROME)
    expect(edge('Cat videos - YouTube and 3 more pages')).toBe('off_task')
    expect(edge('Essay - Google Docs and 3 more pages')).toBe('on_task')
    expect(edge('New tab and 1 more page')).toBe('neutral')
    expect(guessVerdict({ app: 'Safari', title: 'JoJo Siwa - Wikipedia (en.wikipedia.org)' }, ROME)).toBe('off_task')
    expect(guessVerdict({ app: 'Firefox', title: 'JoJo Siwa - Wikipedia — Mozilla Firefox' }, ROME)).toBe('off_task')
    expect(guessVerdict({ app: 'Google Chrome', title: 'JoJo Siwa - Wikipedia - Google Chrome - Roman' }, ROME)).toBe('off_task')
  })
})

it('lets a blank document count as work, but never overrules Claude otherwise', () => {
  const blank = guessVerdict({ app: 'Microsoft Word', title: 'Document1 - Word' }, 'Roman essay')
  expect(settleVerdict('neutral', blank)).toBe('on_task')
  expect(settleVerdict('neutral', 'off_task')).toBe('neutral')
  expect(settleVerdict('off_task', 'on_task')).toBe('off_task')
})

describe('windows beside the active one', () => {
  const at = (x: number, y: number, width: number, height: number) => ({ bounds: { x, y, width, height } })

  it('sees what is in view and ignores what is covered or tiny', () => {
    const front = at(0, 0, 1000, 800)
    const popOut = at(700, 500, 300, 170)
    const beside = at(1000, 0, 900, 800)
    const behind = at(0, 0, 1100, 800)
    expect(showing([popOut, front, beside, behind])).toEqual([popOut, front, beside])
    expect(showing([at(0, 0, 35, 1100)])).toEqual([])
  })

  it('only looks at the kinds that distract', () => {
    expect(couldDistract({ app: 'Google Chrome', title: 'Picture in picture' })).toBe(true)
    expect(couldDistract({ app: 'Discord', title: 'Friends' })).toBe(true)
    expect(couldDistract({ app: 'Microsoft Word', title: 'Essay' })).toBe(false)
  })
})

describe('isNewer', () => {
  it('compares versions by their numbers', () => {
    expect(isNewer('0.1.4', '0.1.3')).toBe(true)
    expect(isNewer('0.1.10', '0.1.9')).toBe(true)
    expect(isNewer('1.0.0', '0.9.9')).toBe(true)
    expect(isNewer('0.1.3', '0.1.3')).toBe(false)
    expect(isNewer('0.1.9', '0.2.0')).toBe(false)
  })
  it('ignores anything that is not a version', () => {
    expect(isNewer('undefined', '0.1.3')).toBe(false)
    expect(isNewer('1.0.0-beta', '0.1.3')).toBe(false)
  })
})
