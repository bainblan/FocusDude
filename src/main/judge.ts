import { z } from 'zod'
import type { GoalPlan, Verdict } from '../shared/types'
import { request, SERVER, ServerError } from './server'

const Plan = z.object({ summary: z.string(), countsAsWork: z.array(z.string()), distractions: z.array(z.string()) })
const WindowVerdict = z.object({ verdict: z.enum(['on_task', 'neutral', 'off_task']), label: z.string() })
const PhotoVerdict = z.object({ distracted: z.boolean(), label: z.string() })

const cut = (text: string): string => text.slice(0, 300)

/** Asks Claude, through FocusDude's server, which holds the API key and the prompts. */
export class Judge {
  constructor(private installId: string) {}

  plan(goals: string): Promise<GoalPlan> {
    return this.ask('plan', Plan, { goals: goals.slice(0, 1000) })
  }

  window(
    goals: string,
    plan: GoalPlan | null,
    vouched: string[],
    app: string,
    title: string
  ): Promise<{ verdict: Verdict; label: string }> {
    return this.ask('window', WindowVerdict, { ...about(goals, plan), vouched: vouched.map(cut), app: cut(app), title: cut(title) })
  }

  photo(goals: string, plan: GoalPlan | null, jpeg: string): Promise<{ distracted: boolean; label: string }> {
    return this.ask('photo', PhotoVerdict, { ...about(goals, plan), jpeg })
  }

  private async ask<T extends z.ZodType>(kind: string, schema: T, question: object): Promise<z.infer<T>> {
    const response = await request('POST', `${SERVER}/api/ai/${kind}`, {
      headers: { 'Content-Type': 'application/json', 'X-Install': this.installId },
      body: JSON.stringify(question)
    })
    return schema.parse(await response.json())
  }
}

function about(goals: string, plan: GoalPlan | null): object {
  return { goals: goals.slice(0, 1000), plan: plan && { countsAsWork: plan.countsAsWork.slice(0, 8).map(cut) } }
}

const MINUTE = 60_000

/** What to tell the user, and how long to leave Claude alone. */
export function explainFailure(error: unknown): { notice: string; waitMs: number } {
  const meanwhile = "Until then I can only match words in window titles, so I'll sometimes be wrong."
  const code = error instanceof ServerError ? error.code : ''
  if (code === 'daily_limit') return { notice: `You've used up today's AI checks. ${meanwhile}`, waitMs: 30 * MINUTE }
  if (code === 'budget_spent') return { notice: `FocusDude's AI is worn out until tomorrow. ${meanwhile}`, waitMs: 30 * MINUTE }
  if (code === 'ai_off') return { notice: `FocusDude's AI is switched off right now. ${meanwhile}`, waitMs: 10 * MINUTE }
  if (error instanceof ServerError) return { notice: `FocusDude's AI isn't answering. Retrying soon. ${meanwhile}`, waitMs: MINUTE / 2 }
  return { notice: `Can't reach FocusDude's AI. Check your connection. ${meanwhile}`, waitMs: MINUTE / 2 }
}
