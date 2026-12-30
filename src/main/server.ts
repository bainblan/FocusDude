export const SERVER = process.env['FOCUSDUDE_SERVER'] ?? 'https://focusdude.ssrl-dashboard.workers.dev'

export class ServerError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`The FocusDude server answered ${status} ${code}`)
  }
}

export async function request(
  method: string,
  url: string,
  options: { headers?: Record<string, string>; body?: string } = {}
): Promise<Response> {
  const response = await fetch(url, { method, ...options, signal: AbortSignal.timeout(20_000) })
  if (response.ok) return response
  const reply = (await response.json().catch(() => null)) as { error?: unknown } | null
  throw new ServerError(response.status, String(reply?.error ?? ''))
}
