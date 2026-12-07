// Carrera (y cualquier serie con distancia y tiempo): velocidad, ritmo, formatos y el cálculo del
// tercer dato a partir de dos (F7). Funciones puras: sin base de datos, sin Electron y sin reloj.
//
// Unidades: distancia en km, duración en segundos enteros, velocidad en km/h y ritmo en segundos por
// km. Solo se guardan distancia y tiempo; velocidad y ritmo siempre se calculan.
import type { SetType } from './types'

/** Un número que sirve como dato: finito y mayor que 0 (0, negativos, NaN y null = falta el dato). */
function positive(v: number | null | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
}

/** Velocidad en km/h. null si falta la distancia o el tiempo, o si alguno es 0. */
export function speedKmh(distanceKm: number | null | undefined, durationSeconds: number | null | undefined): number | null {
  if (!positive(distanceKm) || !positive(durationSeconds)) return null
  return distanceKm / (durationSeconds / 3600)
}

/** Ritmo en segundos por km (sin redondear). null si falta la distancia o el tiempo, o si alguno es 0. */
export function paceSecondsPerKm(distanceKm: number | null | undefined, durationSeconds: number | null | undefined): number | null {
  if (!positive(distanceKm) || !positive(durationSeconds)) return null
  return durationSeconds / distanceKm
}

/** Velocidad y ritmo de una serie (los dos null si le falta la distancia o el tiempo). */
export interface SpeedPace {
  speedKmh: number | null
  paceSecondsPerKm: number | null
}

/** Velocidad y ritmo de una serie (para el detalle de la sesión). */
export function setSpeedPace(s: { distanceKm: number | null; durationSeconds: number | null }): SpeedPace {
  return { speedKmh: speedKmh(s.distanceKm, s.durationSeconds), paceSecondsPerKm: paceSecondsPerKm(s.distanceKm, s.durationSeconds) }
}

export interface PaceTotals extends SpeedPace {
  /** Σ distancia de las series que entran (las que tienen distancia y tiempo). */
  distanceKm: number
  /** Σ tiempo de esas mismas series. */
  durationSeconds: number
  /** Series que entran. */
  sets: number
}

/**
 * Velocidad y ritmo de un conjunto de series (una sesión, un ejercicio): Σ distancia / Σ tiempo,
 * nunca la media de las velocidades de cada serie. Solo entran las series con distancia y tiempo y
 * cuyo tipo está en `countedSetTypes` (el ajuste de Entreno; por defecto, los calentamientos no).
 */
export function paceTotals(
  sets: readonly { setType: SetType; distanceKm: number | null; durationSeconds: number | null }[],
  countedSetTypes: readonly SetType[]
): PaceTotals {
  let distanceKm = 0
  let durationSeconds = 0
  let n = 0
  for (const s of sets) {
    if (!countedSetTypes.includes(s.setType) || !positive(s.distanceKm) || !positive(s.durationSeconds)) continue
    distanceKm += s.distanceKm
    durationSeconds += s.durationSeconds
    n++
  }
  return { distanceKm, durationSeconds, sets: n, speedKmh: speedKmh(distanceKm, durationSeconds), paceSecondsPerKm: paceSecondsPerKm(distanceKm, durationSeconds) }
}

// ---------- Formatos ----------

const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * Duración como reloj: `h:mm:ss` desde una hora y `m:ss` por debajo («25:00», «2:30», «1:02:30»),
 * igual que el tiempo de una serie en la interfaz. Se redondea al segundo antes de partir, así que
 * 59,6 s es «1:00». Texto vacío si no hay dato o es negativo.
 */
export function formatDurationClock(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return ''
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`
}

/** Ritmo «5:12 /km» (redondeado al segundo). Texto vacío si no hay ritmo. */
export function formatPace(secondsPerKm: number | null | undefined): string {
  if (!positive(secondsPerKm)) return ''
  return `${formatDurationClock(secondsPerKm)} /km`
}

/** Velocidad «11,5 km/h» (un decimal, coma decimal). Texto vacío si no hay velocidad. */
export function formatSpeed(kmh: number | null | undefined): string {
  if (!positive(kmh)) return ''
  return `${(Math.round(kmh * 10) / 10).toFixed(1).replace('.', ',')} km/h`
}

// ---------- Dos de tres ----------

export type DistanceTimeSpeedField = 'distanceKm' | 'durationSeconds' | 'speedKmh'

export interface DistanceTimeSpeed {
  distanceKm?: number | null
  durationSeconds?: number | null
  speedKmh?: number | null
}

export interface DistanceTimeSpeedResult {
  distanceKm: number | null
  /** Segundos enteros. */
  durationSeconds: number | null
  speedKmh: number | null
  /** Dato que se ha calculado (null si no se ha calculado nada: faltan datos o no hacía falta). */
  computed: DistanceTimeSpeedField | null
  /**
   * Estaban los tres y la velocidad no cuadraba con distancia y tiempo (más de
   * `SPEED_TOLERANCE_KMH`): mandan distancia y tiempo y la velocidad se ha recalculado.
   */
  conflict: boolean
}

/** Diferencia de velocidad que se acepta como «cuadra» (la interfaz la enseña con un decimal). */
export const SPEED_TOLERANCE_KMH = 0.05

/**
 * Con dos de los tres datos (distancia, tiempo y velocidad) calcula el tercero:
 * - distancia y tiempo → velocidad;
 * - distancia y velocidad → tiempo, redondeado a segundos enteros (si redondea a 0, no se calcula);
 * - tiempo y velocidad → distancia, redondeada al metro (3 decimales en km).
 * Con los tres, mandan distancia y tiempo: la velocidad se recalcula y `conflict` avisa si no
 * cuadraba. Los datos que valen 0, negativos o no numéricos cuentan como que faltan (salen null).
 * El tiempo que entra se redondea a segundos enteros.
 */
export function completeDistanceTimeSpeed(input: DistanceTimeSpeed): DistanceTimeSpeedResult {
  const d = positive(input.distanceKm) ? input.distanceKm : null
  const tRaw = positive(input.durationSeconds) ? Math.round(input.durationSeconds) : null
  const t = tRaw !== null && tRaw > 0 ? tRaw : null
  const v = positive(input.speedKmh) ? input.speedKmh : null
  if (d !== null && t !== null) {
    const derived = speedKmh(d, t)!
    const conflict = v !== null && Math.abs(v - derived) > SPEED_TOLERANCE_KMH
    return { distanceKm: d, durationSeconds: t, speedKmh: derived, computed: v === null || conflict ? 'speedKmh' : null, conflict }
  }
  if (d !== null && v !== null) {
    const secs = Math.round((d / v) * 3600)
    return secs > 0
      ? { distanceKm: d, durationSeconds: secs, speedKmh: v, computed: 'durationSeconds', conflict: false }
      : { distanceKm: d, durationSeconds: null, speedKmh: v, computed: null, conflict: false }
  }
  if (t !== null && v !== null) {
    const km = Math.round(((v * t) / 3600) * 1000) / 1000
    return km > 0
      ? { distanceKm: km, durationSeconds: t, speedKmh: v, computed: 'distanceKm', conflict: false }
      : { distanceKm: null, durationSeconds: t, speedKmh: v, computed: null, conflict: false }
  }
  return { distanceKm: d, durationSeconds: t, speedKmh: v, computed: null, conflict: false }
}
