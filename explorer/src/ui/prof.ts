// Opt-in timing of render work, for performance checks: set window.__prof = {} in the console,
// step some cycles, then read window.__prof (milliseconds per section, summed).
type Prof = Record<string, number>
const w = (typeof window !== 'undefined' ? window : {}) as { __prof?: Prof }
export function timed<T>(name: string, fn: () => T): T {
  const p = w.__prof
  if (!p) return fn()
  const t = performance.now()
  const r = fn()
  p[name] = (p[name] ?? 0) + performance.now() - t
  return r
}
