// F7: carrera (velocidad, ritmo, dos de tres), natación (repeticiones, fases, rellenar con la rutina)
// y las métricas nuevas. Hechos construidos a mano (no dependen de `facts.ts`).
import { describe, expect, it } from 'vitest'
import {
  completeDistanceTimeSpeed,
  formatDurationClock,
  formatPace,
  formatSpeed,
  paceSecondsPerKm,
  paceTotals,
  setSpeedPace,
  speedKmh
} from '../../src/shared/modules/entreno/pace'
import { expandRepeats, groupByPhase, hasSwimPhases, swimPhaseKey, swimPhaseLabel } from '../../src/shared/modules/entreno/swim'
import { routineToDraft } from '../../src/shared/modules/entreno/routineDraft'
import type { RoutineItem, SwimPhase } from '../../src/shared/modules/entreno/types'
import { ENTRENO_CHART_METRICS, computeMetric } from '../../src/shared/modules/entreno/metrics'
import type { MetricQuery } from '../../src/shared/core/metrics-types'
import { ctxOf, ex, st, wk } from './metrics-helpers'

describe('velocidad y ritmo', () => {
  it('velocidad en km/h y ritmo en s/km; null si falta un dato o es 0', () => {
    expect(speedKmh(10, 3600)).toBe(10)
    expect(speedKmh(5, 1500)).toBe(12)
    expect(paceSecondsPerKm(5, 1560)).toBe(312)
    for (const [d, t] of [
      [null, 1500],
      [5, null],
      [0, 1500],
      [5, 0],
      [-1, 1500],
      [Number.NaN, 1500]
    ] as const) {
      expect(speedKmh(d, t)).toBeNull()
      expect(paceSecondsPerKm(d, t)).toBeNull()
    }
    expect(setSpeedPace({ distanceKm: 0.4, durationSeconds: null })).toEqual({ speedKmh: null, paceSecondsPerKm: null })
    expect(setSpeedPace({ distanceKm: 1, durationSeconds: 300 })).toEqual({ speedKmh: 12, paceSecondsPerKm: 300 })
  })

  it('formatos: «5:12 /km», «11,5 km/h» y reloj h:mm:ss / m:ss', () => {
    expect(formatPace(312)).toBe('5:12 /km')
    expect(formatPace(299.6)).toBe('5:00 /km')
    expect(formatPace(null)).toBe('')
    expect(formatPace(0)).toBe('')
    expect(formatSpeed(11.5)).toBe('11,5 km/h')
    expect(formatSpeed(12)).toBe('12,0 km/h')
    expect(formatSpeed(11.54)).toBe('11,5 km/h')
    expect(formatSpeed(null)).toBe('')
    expect(formatDurationClock(150)).toBe('2:30')
    expect(formatDurationClock(1500)).toBe('25:00')
    expect(formatDurationClock(3750)).toBe('1:02:30')
    expect(formatDurationClock(59.6)).toBe('1:00')
    expect(formatDurationClock(0)).toBe('0:00')
    expect(formatDurationClock(null)).toBe('')
    expect(formatDurationClock(-5)).toBe('')
  })

  it('dos de tres: calcula el tercero', () => {
    expect(completeDistanceTimeSpeed({ distanceKm: 5, durationSeconds: 1500 })).toEqual({
      distanceKm: 5,
      durationSeconds: 1500,
      speedKmh: 12,
      computed: 'speedKmh',
      conflict: false
    })
    expect(completeDistanceTimeSpeed({ distanceKm: 10, speedKmh: 12 })).toMatchObject({ durationSeconds: 3000, computed: 'durationSeconds' })
    // 5 km a 11 km/h = 1636,36 s → segundos enteros.
    expect(completeDistanceTimeSpeed({ distanceKm: 5, speedKmh: 11 })).toMatchObject({ durationSeconds: 1636, computed: 'durationSeconds' })
    expect(completeDistanceTimeSpeed({ durationSeconds: 1800, speedKmh: 10 })).toMatchObject({ distanceKm: 5, computed: 'distanceKm' })
    // Distancia redondeada al metro.
    expect(completeDistanceTimeSpeed({ durationSeconds: 100, speedKmh: 11 })).toMatchObject({ distanceKm: 0.306, computed: 'distanceKm' })
  })

  it('dos de tres: con los tres mandan distancia y tiempo, y se avisa si no cuadran', () => {
    const ok = completeDistanceTimeSpeed({ distanceKm: 5, durationSeconds: 1560, speedKmh: 11.5 })
    expect(ok.conflict).toBe(false)
    expect(ok.computed).toBeNull()
    expect(ok.speedKmh).toBeCloseTo(11.538, 3)
    const mal = completeDistanceTimeSpeed({ distanceKm: 5, durationSeconds: 1500, speedKmh: 10 })
    expect(mal).toEqual({ distanceKm: 5, durationSeconds: 1500, speedKmh: 12, computed: 'speedKmh', conflict: true })
  })

  it('dos de tres: con menos de dos datos (o con ceros) no calcula nada', () => {
    expect(completeDistanceTimeSpeed({})).toEqual({ distanceKm: null, durationSeconds: null, speedKmh: null, computed: null, conflict: false })
    expect(completeDistanceTimeSpeed({ distanceKm: 5 })).toMatchObject({ computed: null, durationSeconds: null })
    expect(completeDistanceTimeSpeed({ distanceKm: 0, durationSeconds: 1500, speedKmh: null })).toMatchObject({ computed: null, distanceKm: null })
    expect(completeDistanceTimeSpeed({ distanceKm: 5, durationSeconds: 0, speedKmh: 0 })).toMatchObject({ computed: null })
    // El tiempo que entra se redondea a segundos enteros.
    expect(completeDistanceTimeSpeed({ distanceKm: 5, durationSeconds: 1500.4 }).durationSeconds).toBe(1500)
    // Tiempo que redondea a 0 s: no se calcula.
    expect(completeDistanceTimeSpeed({ distanceKm: 0.001, speedKmh: 20 })).toMatchObject({ durationSeconds: null, computed: null })
  })

  it('velocidad de una sesión: Σ km / Σ tiempo (nunca la media de velocidades), sin calentamientos', () => {
    const contadas = ['normal', 'dropset', 'failure'] as const
    const t = paceTotals(
      [
        { setType: 'normal', distanceKm: 1, durationSeconds: 300 },
        { setType: 'normal', distanceKm: 4, durationSeconds: 1500 },
        { setType: 'warmup', distanceKm: 1, durationSeconds: 480 },
        { setType: 'normal', distanceKm: 2, durationSeconds: null }
      ],
      contadas
    )
    expect(t).toEqual({ distanceKm: 5, durationSeconds: 1800, sets: 2, speedKmh: 10, paceSecondsPerKm: 360 })
    expect(paceTotals([], contadas)).toEqual({ distanceKm: 0, durationSeconds: 0, sets: 0, speedKmh: null, paceSecondsPerKm: null })
  })
})

describe('natación: «N × M m»', () => {
  it('entiende las formas habituales', () => {
    expect(expandRepeats('3x400')).toEqual({ repeats: 3, meters: 400, distanceKm: 0.4 })
    expect(expandRepeats('3 × 400 m')).toEqual({ repeats: 3, meters: 400, distanceKm: 0.4 })
    expect(expandRepeats('4x50')).toEqual({ repeats: 4, meters: 50, distanceKm: 0.05 })
    expect(expandRepeats('200')).toEqual({ repeats: 1, meters: 200, distanceKm: 0.2 })
    expect(expandRepeats('200m')).toEqual({ repeats: 1, meters: 200, distanceKm: 0.2 })
    expect(expandRepeats('  8 X 25 M ')).toEqual({ repeats: 8, meters: 25, distanceKm: 0.025 })
    expect(expandRepeats('2*100')).toEqual({ repeats: 2, meters: 100, distanceKm: 0.1 })
  })

  it('null si no se entiende', () => {
    for (const t of ['', '   ', 'abc', '3x', 'x400', '0x400', '3x0', '1,5 km', '3x400x2', '101x50', '400.5', '-200', '3 x 400 km'])
      expect(expandRepeats(t), t).toBeNull()
    expect(expandRepeats(null)).toBeNull()
  })
})

describe('natación: detalle por fases', () => {
  const s = (phase: SwimPhase | null, distanceKm = 0.1) => ({ phase, distanceKm })
  const sesion = [
    { exerciseId: 1, sets: [s(null, 0.05)] },
    { exerciseId: 2, sets: [s('MAIN'), s('WARMUP'), s('MAIN')] },
    { exerciseId: 3, sets: [s('COOLDOWN', 0.2)] },
    { exerciseId: 4, sets: [s('WARMUP', 0.2)] }
  ]

  it('calentamiento → principal → vuelta a la calma y, al final, sin fase', () => {
    const g = groupByPhase(sesion)
    expect(g.map((x) => [x.phase, x.label])).toEqual([
      ['WARMUP', 'Calentamiento'],
      ['MAIN', 'Principal'],
      ['COOLDOWN', 'Vuelta a la calma'],
      [null, 'Sin fase']
    ])
    expect(g[0].exercises.map((e) => [e.exerciseId, e.sets.length])).toEqual([
      [2, 1],
      [4, 1]
    ])
    expect(g[1].exercises).toEqual([{ exerciseId: 2, sets: [s('MAIN'), s('MAIN')] }])
    // No cambia lo que entra.
    expect(sesion[1].sets).toHaveLength(3)
  })

  it('sin fases: un solo grupo «Sin fase»; sin series: nada', () => {
    const lisa = [{ exerciseId: 1, sets: [{ phase: null }, { phase: undefined }] }]
    expect(hasSwimPhases(lisa)).toBe(false)
    expect(hasSwimPhases(sesion)).toBe(true)
    expect(groupByPhase(lisa).map((g) => g.label)).toEqual(['Sin fase'])
    expect(groupByPhase([])).toEqual([])
    expect(swimPhaseLabel(undefined)).toBe('Sin fase')
  })
})

describe('rellenar con la rutina', () => {
  const item = (o: Partial<RoutineItem> & { exerciseId: number; order: number }): RoutineItem => ({
    id: o.order + 1,
    targetSets: null,
    repsMin: null,
    repsMax: null,
    targetRpe: null,
    notes: null,
    targetDistanceKm: null,
    targetRestSeconds: null,
    phase: null,
    ...o
  })

  it('la rutina de natación de Michael', () => {
    const CROL = 1
    const ESTILOS = 2
    const draft = routineToDraft({
      items: [
        item({ exerciseId: CROL, order: 0, targetSets: 1, targetDistanceKm: 0.2, phase: 'WARMUP' }),
        item({ exerciseId: ESTILOS, order: 1, targetSets: 4, targetDistanceKm: 0.05, phase: 'WARMUP', notes: 'Crol, mariposa, braza y espalda' }),
        item({ exerciseId: CROL, order: 2, targetSets: 3, targetDistanceKm: 0.4, targetRestSeconds: 30, phase: 'MAIN', notes: '75 normal + 25 rápido' }),
        item({ exerciseId: CROL, order: 3, targetSets: 1, targetDistanceKm: 0.2, phase: 'COOLDOWN', notes: 'Suave' })
      ]
    })
    expect(draft.map((e) => [e.exerciseId, e.sets.length])).toEqual([
      [CROL, 1],
      [ESTILOS, 4],
      [CROL, 3],
      [CROL, 1]
    ])
    expect(draft[2].sets[0]).toEqual({
      setType: 'normal',
      weightKg: null,
      reps: null,
      distanceKm: 0.4,
      durationSeconds: null,
      rpe: null,
      notes: '75 normal + 25 rápido',
      phase: 'MAIN',
      restSeconds: 30
    })
    // El calentamiento de natación es una fase, no una serie de calentamiento: sus metros cuentan.
    expect(draft.flatMap((e) => e.sets).every((x) => x.setType === 'normal')).toBe(true)
    const metros = draft.flatMap((e) => e.sets).reduce((a, x) => a + Math.round(x.distanceKm! * 1000), 0)
    expect(metros).toBe(200 + 200 + 1200 + 200)
    // Cada fila es un objeto distinto (editar una no cambia las demás).
    expect(draft[2].sets[0]).not.toBe(draft[2].sets[1])
  })

  it('rutina de fuerza: reps = máximo (o mínimo), RPE objetivo, orden de la rutina y 1 fila sin series objetivo', () => {
    const draft = routineToDraft({
      items: [
        item({ exerciseId: 20, order: 1, targetSets: null, repsMin: 10 }),
        item({ exerciseId: 10, order: 0, targetSets: 3, repsMin: 6, repsMax: 8, targetRpe: 8 }),
        item({ exerciseId: 30, order: 2, targetSets: 0 })
      ]
    })
    expect(draft.map((e) => e.exerciseId)).toEqual([10, 20, 30])
    expect(draft[0].sets).toHaveLength(3)
    expect(draft[0].sets[0]).toMatchObject({ reps: 8, rpe: 8, phase: null, distanceKm: null, restSeconds: null })
    expect(draft[1].sets).toEqual([expect.objectContaining({ reps: 10, rpe: null })])
    expect(draft[2].sets).toHaveLength(1)
    expect(routineToDraft({ items: [] })).toEqual([])
  })
})

// ---------- Métricas ----------

const chart = (id: string) => ENTRENO_CHART_METRICS.find((m) => m.id === `entreno.${id}`)!
const RANGO = { from: '2026-11-01', to: '2026-11-30' }
const q = (groupBy: MetricQuery['groupBy'], o: Partial<MetricQuery> = {}): MetricQuery => ({ ...RANGO, groupBy, ...o })

function datosNatacion() {
  // 13 Crol (SWIM; en Hevy se llamaba «Freestyle»: el alias ya apunta al mismo id), 14 Espalda (SWIM),
  // 15 «Natación» sin categoría, 10 de fuerza.
  return ctxOf({
    exercises: [ex(13, { category: 'SWIM', title: 'Crol' }), ex(14, { category: 'SWIM', title: 'Espalda' }), ex(15, { category: null }), ex(10)],
    workouts: [
      wk(1, '2026-11-23T19:00', { kind: 'SWIM' }),
      wk(2, '2026-11-16T19:00', { kind: 'SWIM' }),
      // Crol en una sesión de otro tipo: cuenta como estilo, no en «Metros nadados».
      wk(3, '2026-11-25T07:00', { kind: 'OTHER' }),
      wk(4, '2026-11-24T07:00', { kind: 'GYM' })
    ],
    sets: [
      st(1, 13, null, null, { distanceKm: 0.2, phase: 'WARMUP' }),
      st(1, 14, null, null, { distanceKm: 0.05, phase: 'WARMUP' }),
      st(1, 13, null, null, { distanceKm: 0.4, phase: 'MAIN', restSeconds: 30 }),
      st(1, 13, null, null, { distanceKm: 0.4, phase: 'MAIN', restSeconds: 30 }),
      st(1, 13, null, null, { distanceKm: 0.2, phase: 'COOLDOWN' }),
      // Serie de calentamiento (tipo warmup): no cuenta nunca.
      st(1, 13, null, null, { distanceKm: 0.1, phase: 'WARMUP', type: 'warmup' }),
      // Sin distancia: no suma metros.
      st(1, 14, null, 4, { phase: 'MAIN' }),
      // De Hevy, sin fase.
      st(2, 15, null, null, { distanceKm: 1 }),
      st(2, 13, null, null, { distanceKm: 0.5 }),
      st(3, 13, null, null, { distanceKm: 0.3 }),
      st(4, 10, 100, 5)
    ]
  })
}

describe('métricas de natación', () => {
  it('metros por estilo: solo ejercicios con categoría SWIM, en cualquier sesión, sin calentamientos', () => {
    const ctx = datosNatacion()
    expect(computeMetric(ctx, 'natacion-metros-estilo', { groupBy: 'exercise' })).toEqual([
      { key: '13', value: 200 + 800 + 200 + 500 + 300 },
      { key: '14', value: 50 }
    ])
    expect(computeMetric(ctx, 'natacion-metros-estilo', { groupBy: 'week', kind: 'SWIM' })).toEqual([
      { key: '2026-11-16', value: 500 },
      { key: '2026-11-23', value: 1250 }
    ])
    const div = chart('natacion-metros-estilo').compute(ctx, q('week', { splitBy: 'exercise' }))
    expect(new Set(div.map((b) => b.splitLabel))).toEqual(new Set(['Crol', 'Espalda']))
    expect(chart('natacion-metros-estilo').splits).toEqual(['exercise', 'kind'])
  })

  it('metros por fase: en orden de entreno, «Sin fase» al final, y suman lo mismo que «Metros nadados»', () => {
    const ctx = datosNatacion()
    const m = chart('natacion-metros-fase')
    expect(m.groupings).toContain('swimPhase')
    expect(m.splits).toEqual(['swimPhase', 'exercise'])
    const porFase = m.compute(ctx, q('swimPhase'))
    expect(porFase).toEqual([
      { key: '1-WARMUP', value: 250, label: 'Calentamiento' },
      { key: '2-MAIN', value: 800, label: 'Principal' },
      { key: '3-COOLDOWN', value: 200, label: 'Vuelta a la calma' },
      { key: '9-NONE', value: 1500, label: 'Sin fase' }
    ])
    const total = computeMetric(ctx, 'natacion-metros', { groupBy: 'month' })
    expect(total).toEqual([{ key: '2026-11', value: porFase.reduce((a, b) => a + b.value, 0) }])
    // Dividido por fase, cada parte da lo mismo que esa fase sola.
    const div = m.compute(ctx, q('week', { splitBy: 'swimPhase' }))
    expect(div.filter((b) => b.split === swimPhaseKey('MAIN'))).toEqual([{ key: '2026-11-23', value: 800, split: '2-MAIN', splitLabel: 'Principal' }])
    expect(div.filter((b) => b.split === swimPhaseKey(null))).toEqual([{ key: '2026-11-16', value: 1500, split: '9-NONE', splitLabel: 'Sin fase' }])
    // entreno:metrics.compute no admite la agrupación por fase.
    expect(() => computeMetric(ctx, 'natacion-metros-fase', { groupBy: 'swimPhase' })).toThrow(/no se puede agrupar/)
  })

  it('sin natación en el rango: series vacías', () => {
    const ctx = ctxOf({ exercises: [ex(13, { category: 'SWIM' })], workouts: [wk(1, '2026-11-23T07:00')], sets: [st(1, 13, 50, 5)] })
    expect(chart('natacion-metros-fase').compute(ctx, q('swimPhase'))).toEqual([])
    expect(computeMetric(ctx, 'natacion-metros-estilo', { groupBy: 'week' })).toEqual([])
  })
})

describe('métricas de carrera', () => {
  function datosCarrera() {
    return ctxOf({
      exercises: [ex(30, { category: 'CARDIO', measure: 'DISTANCE_DURATION' }), ex(10)],
      workouts: [
        wk(1, '2026-11-02T07:00', { kind: 'RUN' }),
        // Cruza la medianoche del domingo: cuenta en la semana y el día en que empieza.
        wk(2, '2026-11-08T23:30', { kind: 'RUN', endTime: '2026-11-09T00:40' }),
        wk(3, '2026-11-18T07:00', { kind: 'RUN' }),
        // Carrera en una sesión de gimnasio: no es carrera (se decide por el tipo de sesión).
        wk(4, '2026-11-18T19:00', { kind: 'GYM' })
      ],
      sets: [
        st(1, 30, null, null, { distanceKm: 5, durationSeconds: 1500 }),
        st(1, 30, null, null, { distanceKm: 1, durationSeconds: 480, type: 'warmup' }),
        st(2, 30, null, null, { distanceKm: 10, durationSeconds: 3600, rpe: null }),
        // Sin tiempo: suma distancia, pero no entra en la velocidad.
        st(3, 30, null, null, { distanceKm: 3, durationSeconds: null }),
        st(4, 30, null, null, { distanceKm: 2, durationSeconds: 600 }),
        st(4, 10, 80, 5)
      ]
    })
  }

  it('velocidad media = Σ km / Σ horas por periodo; semanas sin carrera con tiempo no salen', () => {
    const ctx = datosCarrera()
    const semanas = computeMetric(ctx, 'carrera-velocidad', { groupBy: 'week' })
    expect(semanas).toEqual([{ key: '2026-11-02', value: expect.closeTo(15 / (5100 / 3600), 10) }])
    expect(semanas[0].value).not.toBeCloseTo((12 + 10) / 2, 3)
    expect(computeMetric(ctx, 'carrera-velocidad', { groupBy: 'day' }).map((b) => b.key)).toEqual(['2026-11-02', '2026-11-08'])
    expect(computeMetric(ctx, 'carrera-distancia', { groupBy: 'week' })).toEqual([
      { key: '2026-11-02', value: 15 },
      { key: '2026-11-16', value: 3 }
    ])
  })

  it('en el constructor de gráficos: km/h, proporción con num y den, por sesión con su rótulo', () => {
    const ctx = datosCarrera()
    const m = chart('carrera-velocidad')
    expect(m).toMatchObject({ unit: 'km_per_h', aggregation: 'ratio', splits: [] })
    expect(m.groupings).toEqual(['workout', 'week', 'month', 'year', 'day'])
    const mes = m.compute(ctx, q('month'))
    expect(mes).toEqual([{ key: '2026-11', value: expect.closeTo(15 / (5100 / 3600), 10), num: 15, den: expect.closeTo(5100 / 3600, 10) }])
    expect(mes[0].value).toBe(mes[0].num! / mes[0].den!)
    // Mismo valor que en entreno:metrics.compute.
    expect(mes[0].value).toBe(computeMetric(ctx, 'carrera-velocidad', { groupBy: 'month' })[0].value)
    const porSesion = m.compute(ctx, q('workout'))
    expect(porSesion.map((b) => [b.key, b.value])).toEqual([
      ['1', expect.closeTo(12, 10)],
      ['2', expect.closeTo(10, 10)]
    ])
    expect(porSesion[1].label).toMatch(/08\/11\/2026/)
    expect(m.compute(ctxOf(), q('week'))).toEqual([])
  })
})
