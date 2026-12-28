import type { Verdict } from './types'

/** Drops counters and unsaved markers, so "(3) Inbox" and "(4) Inbox" are one window. */
export function windowKey(app: string, title: string): string {
  const clean = title.replace(/^[\s●•*]*(\(\d+\+?\)\s*)?/, '').trim()
  return `${app}|${clean}`.toLowerCase()
}

const USUAL_SUSPECTS = [
  'tiktok', 'instagram', 'facebook', 'linkedin', 'reddit', 'twitter', 'snapchat', 'pinterest',
  'netflix', 'hulu', 'disney+', 'twitch', 'steam', 'discord', 'roblox', 'fortnite', 'minecraft'
]

/** Stand-in for Claude when it is unavailable: flags only well-known time sinks. */
export function guessVerdict(app: string, title: string, goals: string): Verdict {
  const has = (text: string, name: string): boolean =>
    new RegExp(`(^|[^a-z])${name.replace('+', '\\+')}($|[^a-z])`, 'i').test(text)
  const window = `${app} | ${title}`
  if (/ \/ X( [-—] |$)/.test(title) && !has(goals, 'twitter')) return 'off_task'
  return USUAL_SUSPECTS.some((s) => has(window, s) && !has(goals, s)) ? 'off_task' : 'neutral'
}
