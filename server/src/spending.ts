import { DurableObject } from 'cloudflare:workers'

export type Refused = 'budget' | 'person'

/** Counts what AI checks cost each day (UTC). There is one of these, so the daily budget holds worldwide. */
export class Spending extends DurableObject {
  private sql: SqlStorage

  constructor(ctx: DurableObjectState, env: never) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (day TEXT, who TEXT, times INTEGER, PRIMARY KEY (day, who))')
    this.sql.exec('CREATE TABLE IF NOT EXISTS spent (day TEXT PRIMARY KEY, dollars REAL)')
  }

  /** Counts one check against everyone named, unless that would pass a limit. */
  take(budget: number, people: { who: string; limit: number }[]): Refused | null {
    const day = today()
    this.sql.exec('DELETE FROM used WHERE day < ?', day)
    if (this.spentOn(day) >= budget) return 'budget'
    for (const { who, limit } of people) {
      const row = this.sql.exec<{ times: number }>('SELECT times FROM used WHERE day = ? AND who = ?', day, who).toArray()[0]
      if ((row?.times ?? 0) >= limit) return 'person'
    }
    for (const { who } of people) {
      this.sql.exec('INSERT INTO used VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET times = times + 1', day, who)
    }
    return null
  }

  spend(dollars: number): void {
    this.sql.exec('INSERT INTO spent VALUES (?, ?) ON CONFLICT DO UPDATE SET dollars = dollars + excluded.dollars', today(), dollars)
  }

  private spentOn(day: string): number {
    return this.sql.exec<{ dollars: number }>('SELECT dollars FROM spent WHERE day = ?', day).toArray()[0]?.dollars ?? 0
  }
}

const today = (): string => new Date().toISOString().slice(0, 10)
