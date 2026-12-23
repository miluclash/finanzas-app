// Buscar ejercicios como los diría Michael, con títulos en inglés como los de Hevy. Datos inventados.
import { describe, expect, it } from 'vitest'
import { matchExercises } from '../../src/main/modules/entreno/exerciseMatch'
import type { Exercise } from '../../src/shared/modules/entreno/types'

const list = ['Bench Press (Barbell)', 'Incline Bench Press (Barbell)', 'Squat (Barbell)', 'Front Squat', 'Dumbbell Row', 'Rowing Machine', 'Zancadas Con Mancuernas', 'Natación'].map(
  (title, i) => ({ id: i + 1, title, aliases: title === 'Squat (Barbell)' ? [{ id: 1, alias: 'Sentadilla trasera' }] : [] }) as unknown as Exercise
)
const buscar = (q: string | number, mode?: 'all' | 'strict') => matchExercises(list, q, mode).map((e) => e.title)

describe('matchExercises', () => {
  it('español e inglés, orden y palabras vacías', () => {
    expect(buscar('press banca')).toEqual(['Bench Press (Barbell)', 'Incline Bench Press (Barbell)'])
    expect(buscar('press de banca con barra')).toEqual(['Bench Press (Barbell)'])
    expect(buscar('Press banca inclinado')).toEqual(['Incline Bench Press (Barbell)'])
    expect(buscar('remo con mancuerna')).toEqual(['Dumbbell Row'])
    expect(buscar('zancadas')).toEqual(['Zancadas Con Mancuernas'])
    expect(buscar('natacion')).toEqual(['Natación'])
  })
  it('id, título o alias exactos mandan', () => {
    expect(buscar(4)).toEqual(['Front Squat'])
    expect(buscar('sentadilla trasera')).toEqual(['Squat (Barbell)'])
  })
  it('para escribir, solo si es el mismo ejercicio', () => {
    expect(buscar('press banca', 'strict')).toEqual([])
    expect(buscar('press de banca con barra', 'strict')).toEqual(['Bench Press (Barbell)'])
    expect(matchExercises([list[1]], 'press banca', 'strict')).toEqual([])
  })
  it('sin nada parecido, vacío; la lista completa trae todos los que encajan', () => {
    expect(buscar('curl de biceps')).toEqual([])
    expect(buscar('  ')).toEqual([])
    expect(buscar('sentadilla', 'all')).toEqual(['Squat (Barbell)', 'Front Squat'])
  })
})
