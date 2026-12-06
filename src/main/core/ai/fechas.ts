// Fechas relativas en los argumentos de las herramientas de la IA local (F7).
//
// El modelo puede escribir «hoy», «mañana», «ayer» o un día de la semana en vez de AAAA-MM-DD. Antes
// de validar los argumentos de CUALQUIER herramienta, el orquestador pasa por aquí (un único punto,
// con la fecha de hoy de la app, `ctx.today()`), así ninguna herramienta tiene que saberlo.
//
// Reglas (sin distinguir mayúsculas ni tildes, con o sin «el» delante):
// - «hoy», «mañana», «pasado mañana», «ayer», «anteayer» / «antes de ayer».
// - Un día de la semana sin más («lunes», «el viernes») es la PRÓXIMA vez que llega, HOY INCLUIDO: un
//   domingo 6, «lunes» es el 7 y «domingo» es hoy; un miércoles 25, «lunes» es el 30.
// - «el próximo viernes» / «el viernes que viene»: la próxima vez DESPUÉS de hoy (un viernes, el de la
//   semana siguiente; cualquier otro día, como «viernes»).
// - «el viernes pasado»: la última vez ANTES de hoy (un viernes, el de hace 7 días).
// - Con la semana dicha, cuenta la semana del calendario (de lunes a domingo): «<día> de esta semana»
//   es ese día de la semana en curso; «<día> de la semana que viene» / «de la próxima semana», ese día
//   de la semana en curso + 7 días; «<día> de la semana pasada», ese día de la semana en curso − 7 días.
//   (Un domingo 6, «el lunes de la semana pasada» es el 23, no el 30: el 30 es «el lunes pasado».)
// - También DD/MM/AAAA, que se pasa a AAAA-MM-DD.
// - Campos de semana (`semana`): cualquiera de lo anterior, «esta semana», «la semana que viene» o «la
//   semana pasada», y se devuelve el LUNES de esa semana.
// - Campos de mes (`mes`): «este mes», «el mes pasado», «el mes que viene» o el nombre de un mes
//   («noviembre», «noviembre de 2025»). Un mes sin año es el último que ha empezado: en enero,
//   «diciembre» es el del año anterior.
// - Campos de fecha y hora (`inicio`, `fin`): «hoy 18:00», «ayer a las 7:30», «AAAA-MM-DD HH:mm».
// Lo que no se entiende se deja tal cual: la validación de la herramienta dará el error de siempre.
import { addDays, addMonthsToMonth, isISODate, monthOf, parseUserDate } from '@shared/dates'

/** Campos con una fecha AAAA-MM-DD. */
export const DATE_ARG_KEYS: ReadonlySet<string> = new Set(['fecha', 'desde', 'hasta', 'fechaLimite'])
/** Campos con el lunes de una semana. */
export const WEEK_ARG_KEYS: ReadonlySet<string> = new Set(['semana'])
/** Campos con un mes AAAA-MM. */
export const MONTH_ARG_KEYS: ReadonlySet<string> = new Set(['mes'])
/** Campos con fecha y hora AAAA-MM-DDTHH:mm. */
export const DATETIME_ARG_KEYS: ReadonlySet<string> = new Set(['inicio', 'fin'])

/** Texto de ayuda para el modelo (prompt de sistema y descripciones). */
export const RELATIVE_DATE_HELP = 'AAAA-MM-DD, «hoy», «mañana», «ayer», un día de la semana («lunes» es el próximo lunes, hoy incluido) o «el lunes pasado»'

const WEEKDAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** Minúsculas, sin tildes, sin espacios de sobra, sin «el»/«la» delante ni punto final. */
function clean(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^(el|la) /, '')
    .trim()
}

/** Lunes de la semana de `d` (semana de lunes a domingo). */
export function mondayOfDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay() || 7
  return addDays(d, 1 - dow)
}

/** «<día> de la semana …»: semana del calendario respecto a la en curso. */
const WEEK_SHIFT: Array<[RegExp, number]> = [
  [/ de la (semana que viene|proxima semana|semana proxima|semana siguiente)$/, 7],
  [/ de la (semana pasada|semana anterior)$/, -7],
  [/ de esta semana$/, 0]
]
const WEEKDAY_RE = '(lunes|martes|miercoles|jueves|viernes|sabado|domingo)'
const NEXT_RE = new RegExp(`^(?:proximo ${WEEKDAY_RE}|${WEEKDAY_RE} (?:que viene|proximo))$`)
const LAST_RE = new RegExp(`^${WEEKDAY_RE} pasado$`)

/** 0 = lunes … 6 = domingo. */
function weekdayIndex(d: string): number {
  return (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7
}

/** Día de la semana `idx` relativo a hoy: `mode` próximo (hoy incluido), próximo después de hoy o último antes de hoy. */
export function weekdayFrom(today: string, idx: number, mode: 'next' | 'after' | 'before'): string {
  const diff = (idx - weekdayIndex(today) + 7) % 7
  if (mode === 'next') return addDays(today, diff)
  if (mode === 'after') return addDays(today, diff || 7)
  return addDays(today, -((7 - diff) % 7 || 7))
}

/** «hoy», «mañana», «lunes»… → AAAA-MM-DD; `null` si no es una fecha que se entienda. */
export function resolveRelativeDate(value: string, today: string): string | null {
  const raw = value.trim()
  if (isISODate(raw)) return raw
  const user = parseUserDate(raw)
  if (user) return user
  const t = clean(raw)
  switch (t) {
    case 'hoy':
      return today
    case 'manana':
      return addDays(today, 1)
    case 'pasado manana':
      return addDays(today, 2)
    case 'ayer':
      return addDays(today, -1)
    case 'anteayer':
    case 'antes de ayer':
    case 'antier':
      return addDays(today, -2)
  }
  for (const [re, shift] of WEEK_SHIFT) {
    if (!re.test(t)) continue
    const idx = WEEKDAYS.indexOf(clean(t.replace(re, '')))
    return idx < 0 ? null : addDays(mondayOfDate(today), idx + shift)
  }
  const next = NEXT_RE.exec(t)
  if (next) return weekdayFrom(today, WEEKDAYS.indexOf(next[1] ?? next[2]), 'after')
  const last = LAST_RE.exec(t)
  if (last) return weekdayFrom(today, WEEKDAYS.indexOf(last[1]), 'before')
  const idx = WEEKDAYS.indexOf(t)
  return idx < 0 ? null : weekdayFrom(today, idx, 'next')
}

/** Lunes de la semana que se pide («esta semana», «la semana que viene», «hoy», una fecha…). */
export function resolveRelativeWeek(value: string, today: string): string | null {
  const t = clean(value)
  if (t === 'esta semana' || t === 'semana actual' || t === 'semana en curso') return mondayOfDate(today)
  if (t === 'semana que viene' || t === 'proxima semana' || t === 'semana proxima' || t === 'semana siguiente') return mondayOfDate(addDays(today, 7))
  if (t === 'semana pasada' || t === 'semana anterior') return mondayOfDate(addDays(today, -7))
  const d = resolveRelativeDate(value, today)
  if (!d) return null
  // Una fecha exacta se deja como está (si no es lunes, la herramienta lo explica); lo relativo, al lunes.
  return isISODate(value.trim()) ? d : mondayOfDate(d)
}

/** «este mes», «el mes pasado», «noviembre», «noviembre de 2025» → AAAA-MM. */
export function resolveRelativeMonth(value: string, today: string): string | null {
  const raw = value.trim()
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return raw
  const t = clean(raw)
  const current = monthOf(today)
  if (t === 'este mes' || t === 'mes actual' || t === 'mes en curso' || t === 'hoy') return current
  if (t === 'mes pasado' || t === 'mes anterior') return addMonthsToMonth(current, -1)
  if (t === 'mes que viene' || t === 'proximo mes' || t === 'mes proximo' || t === 'mes siguiente') return addMonthsToMonth(current, 1)
  const m = /^([a-z]+)(?: (?:de |del )?(\d{4}))?$/.exec(t)
  if (!m) return null
  const idx = MONTHS.indexOf(m[1])
  if (idx < 0) return null
  const mm = String(idx + 1).padStart(2, '0')
  if (m[2]) return `${m[2]}-${mm}`
  const year = Number(today.slice(0, 4))
  const candidate = `${year}-${mm}`
  return candidate > current ? `${year - 1}-${mm}` : candidate
}

/** «hoy 18:00», «ayer a las 7:30», «2026-11-03 18:00» → AAAA-MM-DDTHH:mm. */
export function resolveRelativeDateTime(value: string, today: string): string | null {
  const t = value.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(t)) return t
  const m = /^(.+?)(?:,)?\s+(?:a las\s+|a la\s+)?(\d{1,2})[:.h](\d{2})(?:\s*h)?$/i.exec(t)
  if (!m) return null
  const h = Number(m[2])
  const min = Number(m[3])
  if (h > 23 || min > 59) return null
  const d = resolveRelativeDate(m[1], today)
  return d ? `${d}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null
}

function resolveField(key: string, value: string, today: string): string {
  let out: string | null = null
  if (DATE_ARG_KEYS.has(key)) out = resolveRelativeDate(value, today)
  else if (WEEK_ARG_KEYS.has(key)) out = resolveRelativeWeek(value, today)
  else if (MONTH_ARG_KEYS.has(key)) out = resolveRelativeMonth(value, today)
  else if (DATETIME_ARG_KEYS.has(key)) out = resolveRelativeDateTime(value, today)
  return out ?? value
}

/**
 * Argumentos de una herramienta con las fechas relativas resueltas (también dentro de listas y
 * objetos, p. ej. las sesiones de `entreno_semana_guardar`). No cambia el original.
 */
export function resolveDateArgs(args: unknown, today: string): unknown {
  if (Array.isArray(args)) return args.map((x) => resolveDateArgs(x, today))
  if (!args || typeof args !== 'object') return args
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(args as Record<string, unknown>)) out[k] = typeof v === 'string' ? resolveField(k, v, today) : resolveDateArgs(v, today)
  return out
}
