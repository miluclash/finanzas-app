// Natación (F7): fases, repeticiones «N × M m» y agrupar las series por fase para el detalle de la
// sesión. Funciones puras. Natación no lleva tiempos de nado: cada repetición es una fila con sus
// metros en `distanceKm` (m / 1000), que es lo que suman las métricas de metros.
import { SWIM_PHASES, type SwimPhase } from './types'

export const SWIM_PHASE_LABELS: Record<SwimPhase, string> = {
  WARMUP: 'Calentamiento',
  MAIN: 'Principal',
  COOLDOWN: 'Vuelta a la calma'
}

/** Rótulo de las series sin fase (lo importado de Hevy y lo que no se haya clasificado). */
export const NO_PHASE_LABEL = 'Sin fase'

/** Rótulo de una fase (o «Sin fase»). */
export function swimPhaseLabel(phase: SwimPhase | null | undefined): string {
  return phase ? SWIM_PHASE_LABELS[phase] : NO_PHASE_LABEL
}

/**
 * Clave de una fase en las métricas (agrupación y división `swimPhase`). Llevan delante su número de
 * orden para que el motor de gráficos, que ordena las claves como texto, las deje en el orden del
 * entreno: calentamiento, principal, vuelta a la calma y, al final, sin fase.
 */
export const SWIM_PHASE_KEYS = { WARMUP: '1-WARMUP', MAIN: '2-MAIN', COOLDOWN: '3-COOLDOWN', NONE: '9-NONE' } as const
export type SwimPhaseKey = (typeof SWIM_PHASE_KEYS)[keyof typeof SWIM_PHASE_KEYS]

export const SWIM_PHASE_KEY_ORDER: readonly SwimPhaseKey[] = [SWIM_PHASE_KEYS.WARMUP, SWIM_PHASE_KEYS.MAIN, SWIM_PHASE_KEYS.COOLDOWN, SWIM_PHASE_KEYS.NONE]

export function swimPhaseKey(phase: SwimPhase | null | undefined): SwimPhaseKey {
  return phase ? SWIM_PHASE_KEYS[phase] : SWIM_PHASE_KEYS.NONE
}

/** Rótulo de una clave de fase (undefined si la clave no es de fase). */
export function swimPhaseKeyLabel(key: string): string | undefined {
  if (key === SWIM_PHASE_KEYS.NONE) return NO_PHASE_LABEL
  const phase = SWIM_PHASES.find((p) => SWIM_PHASE_KEYS[p] === key)
  return phase ? SWIM_PHASE_LABELS[phase] : undefined
}

// ---------- «N × M m» ----------

export interface Repeats {
  /** Número de repeticiones (filas que hay que crear). */
  repeats: number
  /** Metros de cada repetición. */
  meters: number
  /** Lo mismo en km, que es como se guarda (`meters / 1000`). */
  distanceKm: number
}

/** Límites de lo que se acepta al escribir repeticiones (más es casi seguro un error al teclear). */
export const MAX_REPEATS = 100
export const MAX_REPEAT_METERS = 100_000

/**
 * Interpreta lo que se escribe en el editor de natación: «3x400», «3 × 400 m», «4x50», «200»,
 * «200m». Separador `x`, `X`, `×` o `*`, con o sin espacios; la `m` del final es opcional. Sin
 * separador es una sola repetición. Repeticiones entre 1 y `MAX_REPEATS` y metros enteros entre 1 y
 * `MAX_REPEAT_METERS`. null si no se entiende (vacío, decimales, km, ceros…).
 */
export function expandRepeats(text: string | null | undefined): Repeats | null {
  if (typeof text !== 'string') return null
  const m = /^\s*(?:(\d{1,4})\s*[xX×*]\s*)?(\d{1,6})\s*[mM]?\s*$/.exec(text)
  if (!m) return null
  const repeats = m[1] === undefined ? 1 : Number(m[1])
  const meters = Number(m[2])
  if (repeats < 1 || repeats > MAX_REPEATS || meters < 1 || meters > MAX_REPEAT_METERS) return null
  return { repeats, meters, distanceKm: meters / 1000 }
}

// ---------- Detalle por fases ----------

export interface PhaseGroup<E> {
  /** null = sin fase. */
  phase: SwimPhase | null
  label: string
  /** Ejercicios con solo las series de esta fase, en su orden original. */
  exercises: E[]
}

/** ¿Alguna serie tiene fase? (si no, la interfaz enseña la sesión como siempre). */
export function hasSwimPhases(exercises: readonly { sets: readonly { phase?: SwimPhase | null }[] }[]): boolean {
  return exercises.some((e) => e.sets.some((s) => s.phase != null))
}

/**
 * Agrupa los ejercicios de una sesión por la fase de sus series, en orden calentamiento → principal →
 * vuelta a la calma, y las series sin fase al final. Un ejercicio con series de varias fases sale en
 * cada una con solo sus series. Dentro de cada fase se respeta el orden de ejercicios y series. Las
 * fases sin series no salen.
 */
export function groupByPhase<S extends { phase?: SwimPhase | null }, E extends { sets: readonly S[] }>(
  exercises: readonly E[]
): PhaseGroup<E>[] {
  const order: (SwimPhase | null)[] = [...SWIM_PHASES, null]
  const out: PhaseGroup<E>[] = []
  for (const phase of order) {
    const list: E[] = []
    for (const e of exercises) {
      const sets = e.sets.filter((s) => (s.phase ?? null) === phase)
      if (sets.length) list.push({ ...e, sets })
    }
    if (list.length) out.push({ phase, label: swimPhaseLabel(phase), exercises: list })
  }
  return out
}
