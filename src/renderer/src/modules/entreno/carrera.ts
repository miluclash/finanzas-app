// Entreno · textos y estado de las series de carrera y natación en el editor de sesión.
// Aquí solo se lee y se escribe lo que se teclea; el cálculo de distancia, tiempo y velocidad es de
// `@shared/modules/entreno/pace` (`completeDistanceTimeSpeed`) y no se repite.
import { completeDistanceTimeSpeed } from '@shared/modules/entreno/pace'
import { leerDistanciaKm, leerNumero, leerTiempo, textoTiempo } from './format'

/** Los tres datos que se calculan entre sí en una serie de carrera. */
export type CampoCarrera = 'dist' | 'tiempo' | 'vel'

export interface TextosCarrera {
  dist: string
  tiempo: string
  vel: string
  /**
   * Los datos que ha tecleado la persona, del más reciente al más antiguo (como mucho dos). Con dos
   * escritos, el tercero se calcula; si se escribe en el calculado, pasa a ser uno de los dos y el más
   * antiguo se vuelve el calculado.
   */
  recientes: CampoCarrera[]
}

const CAMPOS: CampoCarrera[] = ['dist', 'tiempo', 'vel']

/** «5» o «5,2» sin unidad son kilómetros (en carrera nadie escribe metros a secas); «400 m» y «5 km» se respetan. */
export function leerDistanciaCarrera(t: string): number | null {
  const s = t.trim()
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return leerDistanciaKm(`${s} km`)
  return leerDistanciaKm(s)
}

/** Distancia con su unidad y sin perder metros: «400 m», «5,123 km». Texto vacío si no hay dato. */
export function textoDistanciaExacta(km: number | null | undefined): string {
  if (km === null || km === undefined) return ''
  if (km < 1) return `${Math.round(km * 1000)} m`
  return `${(Math.round(km * 1000) / 1000).toLocaleString('es-ES', { maximumFractionDigits: 3, useGrouping: false })} km`
}

const textoVelocidad = (v: number | null): string => (v === null ? '' : (Math.round(v * 10) / 10).toFixed(1).replace('.', ','))

/** Textos de una serie que ya tiene distancia y/o tiempo (al abrir una sesión o al rellenar con una rutina). */
export function carreraDesdeSerie(distanceKm: number | null | undefined, durationSeconds: number | null | undefined): TextosCarrera {
  const r = completeDistanceTimeSpeed({ distanceKm, durationSeconds })
  const recientes: CampoCarrera[] = []
  if (r.distanceKm !== null) recientes.push('dist')
  if (r.durationSeconds !== null) recientes.push('tiempo')
  return { dist: textoDistanciaExacta(distanceKm), tiempo: textoTiempo(durationSeconds), vel: textoVelocidad(r.speedKmh), recientes }
}

/** Qué dato está calculado ahora mismo (el que no es ninguno de los dos escritos y tiene valor). */
export function campoCalculado(s: TextosCarrera): CampoCarrera | null {
  if (s.recientes.length < 2) return null
  const c = CAMPOS.find((x) => !s.recientes.includes(x))
  return c && s[c].trim() !== '' ? c : null
}

/** Cambia un dato y recalcula el tercero con los dos más recientes. */
export function editarCarrera(s: TextosCarrera, campo: CampoCarrera, texto: string): TextosCarrera {
  const siguiente: TextosCarrera = { ...s, [campo]: texto }
  const vacio = texto.trim() === ''
  siguiente.recientes = (vacio ? s.recientes.filter((c) => c !== campo) : [campo, ...s.recientes.filter((c) => c !== campo)]).slice(0, 2)
  const derivado = CAMPOS.find((c) => !siguiente.recientes.includes(c))
  // Los que no son de los dos escritos siempre son derivados: si no se pueden calcular, quedan vacíos
  const limpio = { ...siguiente }
  for (const c of CAMPOS) if (!siguiente.recientes.includes(c)) limpio[c] = ''
  if (siguiente.recientes.length < 2 || !derivado) return limpio
  const d = siguiente.recientes.includes('dist') ? leerDistanciaCarrera(siguiente.dist) : null
  const t = siguiente.recientes.includes('tiempo') ? leerTiempo(siguiente.tiempo) : null
  const v = siguiente.recientes.includes('vel') ? leerNumero(siguiente.vel) : null
  if ([d, t, v].some((x) => typeof x === 'number' && Number.isNaN(x))) return limpio
  const r = completeDistanceTimeSpeed({ distanceKm: d, durationSeconds: t, speedKmh: v })
  if (derivado === 'dist') limpio.dist = textoDistanciaExacta(r.distanceKm)
  else if (derivado === 'tiempo') limpio.tiempo = r.durationSeconds === null ? '' : textoTiempo(r.durationSeconds)
  else limpio.vel = textoVelocidad(r.speedKmh)
  return limpio
}
