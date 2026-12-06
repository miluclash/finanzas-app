// «Rellenar con la rutina» (F7): convierte los ejercicios previstos de un tipo de entreno en el
// borrador de ejercicios y series del editor de sesión. Sirve para cualquier rutina (fuerza,
// natación, carrera…). Función pura: la interfaz decide si sustituye o añade lo que ya hubiera.
import type { ManualExerciseInput, ManualSetInput, RoutineItem } from './types'

/** Lo que se usa de cada ejercicio previsto (vale un `RoutineItem` entero). */
export type RoutineDraftItem = Pick<
  RoutineItem,
  'exerciseId' | 'targetSets' | 'repsMin' | 'repsMax' | 'targetRpe' | 'notes' | 'targetDistanceKm' | 'targetRestSeconds' | 'phase'
> & { order?: number }

/**
 * Un ejercicio del borrador por cada ejercicio previsto, en el orden de la rutina (`order`; a
 * igualdad, el del array), con `targetSets` filas iguales (1 si no tiene series objetivo). Cada fila:
 * - `setType` normal: la fase de calentamiento de natación NO es una serie de calentamiento
 *   (`warmup`), así que sus metros cuentan como los demás;
 * - `reps` = `repsMax` (o `repsMin` si no hay máximo) y `rpe` = `targetRpe`;
 * - `distanceKm` = `targetDistanceKm`, `restSeconds` = `targetRestSeconds` y `phase`;
 * - las notas del ejercicio previsto (p. ej. «75 normal + 25 rápido»).
 * Peso y tiempo quedan vacíos: son lo que se hace, no lo previsto.
 */
export function routineToDraft(routine: { items: readonly RoutineDraftItem[] }): ManualExerciseInput[] {
  const items = routine.items.map((it, i) => ({ it, i })).sort((a, b) => (a.it.order ?? a.i) - (b.it.order ?? b.i) || a.i - b.i)
  return items.map(({ it }) => {
    const rows = it.targetSets != null && it.targetSets >= 1 ? Math.floor(it.targetSets) : 1
    const set: ManualSetInput = {
      setType: 'normal',
      weightKg: null,
      reps: it.repsMax ?? it.repsMin ?? null,
      distanceKm: it.targetDistanceKm ?? null,
      durationSeconds: null,
      rpe: it.targetRpe ?? null,
      notes: it.notes ?? null,
      phase: it.phase ?? null,
      restSeconds: it.targetRestSeconds ?? null
    }
    return { exerciseId: it.exerciseId, supersetId: null, exerciseNotes: null, sets: Array.from({ length: rows }, () => ({ ...set })) }
  })
}
