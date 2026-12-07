// Métricas de distancia de F7: metros de natación por estilo y por fase, y velocidad media de
// carrera. Solo series que cuentan (los calentamientos `warmup` no, según `countedSetTypes`).
//
// - Estilo = ejercicio del catálogo con categoría SWIM (Crol, Espalda, Braza, Mariposa, Estilos…),
//   en cualquier tipo de sesión. Un ejercicio sin categoría no es un estilo: no sale aquí, aunque sí
//   en «Metros nadados» si está en una sesión de natación.
// - Fase = `phase` de la serie; las series sin fase (lo de Hevy, lo antiguo) van a «Sin fase». Entran
//   las mismas series que en «Metros nadados» (sesiones SWIM con distancia), así que la suma de las
//   fases es igual a esa métrica.
// - Carrera = sesiones de tipo RUN, como el seguimiento de HYROX (`event.ts`). Velocidad media =
//   Σ km / Σ horas de las series con distancia y tiempo: nunca la media de las velocidades.
import type { SwimPhaseKey } from '../swim'
import { swimPhaseKey } from '../swim'
import type { CountedSet, MetricsContext } from './context'
import { type Bucket, type Grouping, type SetFilter, filterSets, groupKey, sumBy } from './volume'

/** Punto de una proporción: `value = num / den`. */
export interface RatioPoint {
  key: string
  num: number
  den: number
}

export interface SwimPhaseFilter extends SetFilter {
  /** Solo esta fase (clave de `SWIM_PHASE_KEYS`; `9-NONE` = sin fase). */
  phase?: SwimPhaseKey | string | null
}

const meters = (s: CountedSet) => s.distanceKm! * 1000

/** Metros por estilo: ejercicios con categoría SWIM y distancia, en cualquier tipo de sesión. */
export function swimStyleMeters(ctx: MetricsContext, by: Grouping, f: SetFilter = {}): Bucket[] {
  return sumBy(
    filterSets(ctx, f).filter((s) => s.exercise?.category === 'SWIM' && s.distanceKm != null),
    by,
    meters
  )
}

/** Metros por fase: series de sesiones de natación con distancia (las de «Metros nadados»). */
export function swimPhaseMeters(ctx: MetricsContext, by: Grouping, f: SwimPhaseFilter = {}): Bucket[] {
  return sumBy(
    filterSets(ctx, { ...f, kind: 'SWIM' }).filter((s) => s.distanceKm != null && (f.phase == null || swimPhaseKey(s.phase) === f.phase)),
    by,
    meters
  )
}

/**
 * Velocidad media de carrera por clave: numerador Σ km y denominador Σ horas de las series que
 * cuentan de sesiones RUN con distancia y tiempo mayores que 0. Ordenado por clave.
 */
export function runSpeedRatio(ctx: MetricsContext, by: Grouping, f: SetFilter = {}): RatioPoint[] {
  const acc = new Map<string, { num: number; den: number }>()
  for (const s of filterSets(ctx, { ...f, kind: 'RUN' })) {
    if (!(s.distanceKm != null && s.distanceKm > 0 && s.durationSeconds != null && s.durationSeconds > 0)) continue
    const k = groupKey(s, by)
    if (k == null) continue
    const a = acc.get(k) ?? { num: 0, den: 0 }
    a.num += s.distanceKm
    a.den += s.durationSeconds / 3600
    acc.set(k, a)
  }
  const numeric = [...acc.keys()].every((k) => /^\d+$/.test(k))
  return [...acc.entries()]
    .map(([key, a]) => ({ key, num: a.num, den: a.den }))
    .sort((a, b) => (numeric ? Number(a.key) - Number(b.key) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}
