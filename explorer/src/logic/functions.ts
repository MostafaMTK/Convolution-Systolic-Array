// =============================================================================
// functions.ts - the functional groups drawn as named, dashed frames in the logic views
// =============================================================================
// Each group lists the signals of the code (wires, registers, instances) whose logic does
// one job; every element that builds one of them is drawn inside the group's frame. The
// names follow the code's own section comments where it has them.
// Each design lists its groups (designs/<id>/logic.ts); tests/logic.test.ts checks that
// every listed signal exists in its module.
// =============================================================================

export interface FunctionGroup { title: string; about: string; signals: string[] }

/** The group an element belongs to (by the signal it helps build), or -1. */
export function functionOf(FUNCTIONS: Record<string, FunctionGroup[]>, file: string, owner: string | undefined): number {
  if (!owner) return -1
  return (FUNCTIONS[file] ?? []).findIndex((g) => g.signals.includes(owner))
}
