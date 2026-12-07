// F7 (cierre): huecos de la lógica pura de natación y de «Rellenar con la rutina» que no cubría carrera-natacion.test.ts.
import { describe, expect, it } from 'vitest'
import { MAX_REPEATS, MAX_REPEAT_METERS, NO_PHASE_LABEL, SWIM_PHASE_KEY_ORDER, SWIM_PHASE_LABELS, expandRepeats, swimPhaseKey, swimPhaseKeyLabel } from '../../src/shared/modules/entreno/swim'
import { routineToDraft } from '../../src/shared/modules/entreno/routineDraft'

describe('natación: límites y claves de fase', () => {
  it('los topes de repeticiones y metros son inclusivos', () => {
    expect(expandRepeats(`${MAX_REPEATS}x50`)).toEqual({ repeats: MAX_REPEATS, meters: 50, distanceKm: 0.05 })
    expect(expandRepeats(`${MAX_REPEATS + 1}x50`)).toBeNull()
    expect(expandRepeats(`1x${MAX_REPEAT_METERS}`)?.meters).toBe(MAX_REPEAT_METERS)
    expect(expandRepeats(`1x${MAX_REPEAT_METERS + 1}`)).toBeNull()
  })

  it('el rótulo de cada clave de fase, y undefined si no es una clave', () => {
    for (const k of SWIM_PHASE_KEY_ORDER.slice(0, 3)) expect(swimPhaseKeyLabel(k)).toBeTruthy()
    expect(swimPhaseKeyLabel(swimPhaseKey('WARMUP'))).toBe(SWIM_PHASE_LABELS.WARMUP)
    expect(swimPhaseKeyLabel(swimPhaseKey(null))).toBe(NO_PHASE_LABEL)
    expect(swimPhaseKeyLabel('otra cosa')).toBeUndefined()
  })

  it('las claves ordenadas como texto siguen el orden del entreno', () => {
    expect([...SWIM_PHASE_KEY_ORDER].reverse().sort()).toEqual([...SWIM_PHASE_KEY_ORDER])
  })
})

describe('rellenar con la rutina: casos límite', () => {
  const item = (exerciseId: number, extra: Record<string, unknown> = {}) => ({
    exerciseId,
    targetSets: null,
    repsMin: null,
    repsMax: null,
    targetRpe: null,
    notes: null,
    targetDistanceKm: null,
    targetRestSeconds: null,
    phase: null,
    ...extra
  })

  it('con el mismo `order` se respeta el orden del array', () => {
    const d = routineToDraft({ items: [item(3, { order: 1 }), item(1, { order: 1 }), item(2, { order: 0 })] })
    expect(d.map((e) => e.exerciseId)).toEqual([2, 3, 1])
  })

  it('series objetivo 0 o con decimales: al menos 1 fila y nunca fracciones', () => {
    expect(routineToDraft({ items: [item(1, { targetSets: 0 })] })[0].sets).toHaveLength(1)
    expect(routineToDraft({ items: [item(1, { targetSets: 3.9 })] })[0].sets).toHaveLength(3)
  })

  it('las filas de un mismo ejercicio son copias independientes', () => {
    const [e] = routineToDraft({ items: [item(1, { targetSets: 2, repsMin: 8 })] })
    e.sets[0].reps = 99
    expect(e.sets[1].reps).toBe(8)
  })

  it('la rutina no se modifica', () => {
    const items = [item(2, { order: 1 }), item(1, { order: 0 })]
    const copia = structuredClone(items)
    routineToDraft({ items })
    expect(items).toEqual(copia)
  })
})
