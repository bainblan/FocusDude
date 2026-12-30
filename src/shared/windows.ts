import type { Verdict } from './types'

export interface OpenWindow {
  app: string
  title: string
  path?: string
}

/** Drops counters, clocks and unsaved markers, so "(3) Inbox" and "(4) Inbox" are one window. */
export function windowKey(app: string, title: string): string {
  const clean = title
    .replace(/^[\s●•*]*(\(\d+\+?\)\s*)?/, '')
    .replace(/\d+(:\d\d)+/g, '')
    .trim()
  return `${app}|${clean}`.toLowerCase()
}

const BROWSER_APP = /\b(chrome|chromium|firefox|edge|brave|opera|vivaldi|arc|safari|zen|librewolf|waterfox|duckduckgo|tor browser)\b/i
const BROWSER_SUFFIX = /^(google chrome|chromium|mozilla firefox|firefox|microsoft\W*edge|brave|opera|vivaldi|arc|safari|zen browser)\b/i
const PLAYER_APP = /\b(vlc|media player|movies & tv|films & tv|quicktime|mpv|mpc-hc|plex|kodi|photos|preview|irfanview|kindle|apple tv|iina)\b/i
const POPPED_OUT = /^picture.in.picture$/i
const GAME_PATH = /[\\/](steamapps|epic games|riot games|xboxgames|ea games|gog galaxy|ubisoft|battle\.net|roblox|games)[\\/]/i

/** Never work, unless the goal names them. */
const TIME_SINKS = [
  'tiktok', 'instagram', 'facebook', 'linkedin', 'reddit', 'twitter', 'snapchat', 'pinterest', 'tumblr', 'threads', 'bluesky',
  '9gag', 'imgur', 'buzzfeed', 'netflix', 'hulu', 'disney+', 'prime video', 'hbo max', 'paramount+', 'peacock', 'crunchyroll',
  'twitch', 'steam', 'epic games', 'discord', 'roblox', 'fortnite', 'minecraft', 'league of legends', 'valorant', 'solitaire',
  'coolmath games', 'poki', 'phone link', 'iphone mirroring', 'tinder', 'draftkings', 'fanduel'
]

/** Used for every kind of work, and their titles rarely say which. */
const ALWAYS_TOOLS =
  /\b(google (docs|sheets|slides|drive|scholar|classroom|forms)|microsoft (word|excel|powerpoint|onenote)|winword|^word$|excel|powerpoint|onenote|libreoffice|^pages$|keynote|notion|obsidian|overleaf|evernote|goodnotes|scrivener|notepad|textedit|grammarly|quillbot|zotero|mendeley|easybib|citation machine|mybib|turnitin|canvas|blackboard|moodle|brightspace|jstor|acrobat|quizlet|anki|dictionary|thesaurus|translate|google translate|deepl)\b/i

/** Work only for some goals. Otherwise they are as suspicious as anything else. */
const SPECIAL_TOOLS: [tool: RegExp, goal: RegExp][] = [
  [
    /\b(visual studio|vs ?code|cursor|intellij|pycharm|webstorm|xcode|android studio|eclipse|sublime text|terminal|powershell|command prompt|iterm2?|warp|github|gitlab|stack overflow|localhost|docker|postman|jupyter|colab|leetcode|npm|mdn)\b/i,
    /\b(cod(e|ing)|program\w*|software|app|apps|bugs?|debug\w*|website|develop\w*|script|api|python|java\w*|typescript|react|rust|sql|html|css|algorithms?|computer science|cs|deploy\w*|backend|frontend|leetcode|git\w*)\b/i
  ],
  [
    /\b(photoshop|illustrator|indesign|figma|canva|premiere|after effects|davinci resolve|final cut|imovie|capcut|blender|procreate|gimp|inkscape|audacity|ableton|fl studio|garageband|logic pro|autocad|solidworks|fusion)\b/i,
    /\b(design\w*|edit\w*|draw\w*|logo|poster|flyer|slides|presentation|photos?|videos?|film|animat\w*|music|song|podcast|audio|3d|model\w*|art|illustrat\w*|cad|mockups?|graphics?)\b/i
  ]
]

/** Fine for a moment. The engine stops excusing them after a while. */
const PASSING_THROUGH = /^(new tab|untitled|home|start page|about:blank|google|bing|duckduckgo|yahoo|youtube|vimeo|ebay|etsy|amazon\.\S+|chatgpt|claude|gemini|copilot|perplexity)$/i

/** Words that say what kind of work it is, but not what it's about. */
const NOT_A_TOPIC = new Set(
  `a about all am an and any are article articles as assignment assignments at be best bibliography book books by can chapter
  citation citations cite class could course do documentary does doing done draft drafting essay essays exam exams explained
  facts final find finish finishing first for from full get goal guide has have help history home homework hour hours how i
  i'm i'll im in info information into introduction is it its lab learn learning lecture lesson make making me midterm minutes
  more my need new not note notes of on or our outline overview page pages paper papers part prepare preparing presentation
  project quiz read reading report research researching review reviewing revise search should slides some source sources
  start studies study studying summary task test that the their them then there these they this to today tomorrow top
  tutorial up us use video videos want was watch watching we week what when where which who why will with word words work
  working write writing you your`.split(/\s+/)
)

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []

export function topicWords(text: string): string[] {
  return words(text).filter((w) => !NOT_A_TOPIC.has(w) && (w.length > 2 || !/^\d+$/.test(w)))
}

const ENDINGS = new Set(['', 'e', 's', 'es', "'s", 'd', 'ed', 'ing', 'n', 'an', 'ans', 'er', 'ers', 'y', 'ies', 'al', 'ic', 'ism', 'ist'])

/** Allows for endings, so Roman matches Romans and Rome, but not romance. */
function alike(a: string, b: string): boolean {
  if (a === b) return true
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return same >= 3 && ENDINGS.has(a.slice(same)) && ENDINGS.has(b.slice(same))
}

const names = (text: string, name: string): boolean =>
  new RegExp(`(^|[^a-z0-9])${name.replace(/[+.]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(text)

/** Shows whatever the title says, unlike most apps, where one window is much like the next. */
export function showsContent(app: string, title = ''): boolean {
  return BROWSER_APP.test(app) || PLAYER_APP.test(app) || POPPED_OUT.test(title)
}

export const isPoppedOut = (title: string): boolean => POPPED_OUT.test(title)

/** Worth judging even when it isn't the active window, because it could be playing beside the work. */
export function couldDistract({ app, title }: OpenWindow): boolean {
  return showsContent(app, title) || TIME_SINKS.some((s) => names(app, s))
}

/** A title reads like "(2) Cat videos - YouTube - Google Chrome". This gives ["Cat videos", "YouTube"]. */
export function titleParts(app: string, title: string): string[] {
  const parts = title
    .replace(/^\(\d+\+?\)\s*/, '')
    .replace(/ \([\w.-]+\)$/, '') // The address, on macOS
    .replace(/ and \d+ more pages?(?= - )/, '') // Edge
    .split(/\s+[-–—|·•/]\s+|:\s+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!BROWSER_APP.test(app)) return parts
  const suffix = parts.findLastIndex((p) => BROWSER_SUFFIX.test(p))
  if (suffix < 0) return parts
  // Edge puts the profile's name before its own.
  return parts.slice(0, /edge/i.test(parts[suffix]) && suffix > 1 ? suffix - 1 : suffix)
}

/** What a page the user vouched for is about, leaving out the site so that one page doesn't clear all of it. */
export function subjectOf(app: string, title: string): string[] {
  const parts = titleParts(app, title)
  return topicWords((parts.length > 1 ? parts.slice(0, -1) : parts).join(' '))
}

/**
 * Stand-in for Claude when it is unavailable. It only knows words, so it leans strict: a web page has to share a word
 * with the goal, or with a page the user said was for work, unless it's a familiar tool.
 */
export function guessVerdict({ app, title, path = '' }: OpenWindow, goals: string, vouched: readonly string[] = []): Verdict {
  const parts = titleParts(app, title)
  const topic = [...topicWords(goals), ...vouched]
  const related = parts.some((part) => words(part).some((w) => topic.some((t) => alike(w, t))))
  const special = (text: string): Verdict | null => {
    const tool = SPECIAL_TOOLS.find(([name]) => name.test(text))
    return tool ? (related || tool[1].test(goals) ? 'on_task' : 'neutral') : null
  }

  if (!showsContent(app, title)) {
    if (GAME_PATH.test(path)) return 'off_task'
    if (ALWAYS_TOOLS.test(app)) return 'on_task'
    const tool = special(app)
    if (tool) return tool
    if (TIME_SINKS.some((s) => names(app, s) && !names(goals, s))) return 'off_task'
    // An unfamiliar app could be anything, so it gets a while before it's questioned.
    return related ? 'on_task' : 'neutral'
  }

  const page = parts.join(' | ')
  if (/ \/ X( [-—] |$)/.test(title) && !names(goals, 'twitter')) return 'off_task'
  const [first, last] = [parts[0] ?? '', parts[parts.length - 1] ?? '']
  if (/(^|\W)r\/\w+/.test(title) && !names(goals, 'reddit')) return 'off_task'
  if (TIME_SINKS.some((s) => (names(last, s) || first.toLowerCase().startsWith(s)) && !names(goals, s))) return 'off_task'
  if (/\.(pdf|docx?|pptx?|xlsx?|epub)$/i.test(first)) return 'on_task'
  if (related) return 'on_task'
  if (!BROWSER_APP.test(app)) return parts.every((p) => PLAYER_APP.test(p)) ? 'neutral' : topic.length ? 'off_task' : 'neutral'
  if (parts.length === 0 || (parts.length === 1 && PASSING_THROUGH.test(first))) return 'neutral'
  // Only the last part names the site. A search for "google docs" isn't Google Docs.
  if (!/google search$/i.test(page) && ALWAYS_TOOLS.test(last)) return 'on_task'
  const tool = special(last)
  if (tool) return tool
  if (/\b(gmail|outlook|mail|inbox|calendar|spotify|youtube music|apple music|soundcloud|sign in|log ?in)\b/i.test(page)) return 'neutral'
  // Goals like "finish my homework" give nothing to compare with.
  return topic.length ? 'off_task' : 'neutral'
}

/**
 * Claude calls a blank document neutral, since its title says nothing, and neutral windows only get so long. The word
 * rules know it's a tool for the job, so they decide when Claude has no opinion.
 */
export function settleVerdict(claude: Verdict, guess: Verdict): Verdict {
  return claude === 'neutral' && guess === 'on_task' ? 'on_task' : claude
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

const SAMPLES = 12
const ENOUGH_SHOWING = 0.35

/** Picks the windows someone could be watching, from a list ordered front to back. */
export function showing<T extends { bounds: Bounds }>(windows: T[]): T[] {
  return windows.filter(({ bounds: b }, i) => {
    if (b.width < 200 || b.height < 110) return false
    let seen = 0
    for (let n = 0; n < SAMPLES * SAMPLES; n++) {
      const x = b.x + ((n % SAMPLES) + 0.5) * (b.width / SAMPLES)
      const y = b.y + (Math.floor(n / SAMPLES) + 0.5) * (b.height / SAMPLES)
      const covered = windows
        .slice(0, i)
        .some(({ bounds: c }) => x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height)
      if (!covered) seen++
    }
    return seen / SAMPLES ** 2 >= ENOUGH_SHOWING
  })
}
