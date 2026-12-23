// Buscar un ejercicio como lo diría Michael: por id, título o alias, en español o en inglés (Hevy usa
// títulos en inglés) y sin que importe el orden de las palabras. Función pura.
import type { Exercise } from '@shared/modules/entreno/types'
import { norm } from '../../core/ai/toolkit'

/** Frases equivalentes: cada una se cambia por la primera de su fila antes de comparar palabras. */
const SYNONYMS: ReadonlyArray<readonly [string, ...string[]]> = [
  ['bench press', 'press de banca', 'press banca', 'banca'],
  ['overhead press', 'press militar', 'shoulder press', 'press de hombros', 'press hombro'],
  ['deadlift', 'peso muerto'],
  ['squat', 'sentadillas', 'sentadilla'],
  ['pull up', 'dominadas', 'dominada'],
  ['lunge', 'zancadas', 'zancada', 'lunges'],
  ['lat pulldown', 'jalon al pecho', 'jalon'],
  ['calf raise', 'gemelos', 'gemelo'],
  ['leg press', 'prensa de piernas', 'prensa'],
  ['leg curl', 'curl femoral'],
  ['rowing machine', 'remo ergometro', 'rowerg'],
  ['row', 'remo'],
  ['incline', 'inclinado', 'inclinada'],
  ['romanian', 'rumano'],
  ['front', 'frontal'],
  ['barbell', 'barra'],
  ['dumbbell', 'mancuernas', 'mancuerna'],
  ['machine', 'maquina'],
  ['running', 'correr', 'carrera'],
  ['swimming', 'natacion', 'nadar']
]
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'en', 'al', 'a', 'y', 'mi', 'the', 'with'])

function words(s: string): Set<string> {
  let t = ` ${norm(s).replace(/[^a-z0-9ñ]+/g, ' ').trim()} `
  for (const [to, ...from] of SYNONYMS) for (const f of from) t = t.split(` ${f} `).join(` ${to} `)
  return new Set(t.split(' ').filter((w) => w && !STOP.has(w)))
}

const containsAll = (have: Set<string>, want: Set<string>) => [...want].every((w) => have.has(w))

/**
 * Ejercicios que encajan. Manda lo más exacto: id; título o alias iguales; mismas palabras; y, si no,
 * los que contienen todas las palabras. `mode`: `all`, todos los que encajan de cualquier forma (para
 * listas); `strict`, sin los que solo contienen las palabras (para escribir: «press banca» no puede
 * acabar en «Incline Bench Press»).
 */
export function matchExercises(list: readonly Exercise[], query: string | number, mode: 'best' | 'all' | 'strict' = 'best'): Exercise[] {
  const byId = list.filter((e) => String(e.id) === String(query))
  if (byId.length) return byId
  const q = norm(String(query))
  const want = words(q)
  if (!q || !want.size) return []
  const names = (e: Exercise) => [e.title, ...e.aliases.map((a) => a.alias)]
  const contains = list.filter((e) => names(e).some((n) => norm(n).includes(q) || containsAll(words(n), want)))
  if (mode === 'all') return contains
  const exact = contains.filter((e) => names(e).some((n) => norm(n) === q))
  if (exact.length) return exact
  const same = contains.filter((e) => names(e).some((n) => words(n).size === want.size && containsAll(words(n), want)))
  return same.length || mode === 'strict' ? same : contains
}
