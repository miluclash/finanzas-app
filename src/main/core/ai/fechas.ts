// Fechas relativas en los argumentos de las herramientas de la IA local (F7).
//
// El modelo puede escribir «hoy», «mañana», «ayer» o un día de la semana en vez de AAAA-MM-DD. Antes
// de validar los argumentos de CUALQUIER herramienta, el orquestador pasa por aquí (un único punto,
// con la fecha de hoy de la app, `ctx.today()`), así ninguna herramienta tiene que saberlo.
//
// Reglas (sin distinguir mayúsculas ni tildes, con o sin «el» delante):
// - «hoy», «mañana», «pasado mañana», «ayer», «anteayer» / «antes de ayer».
// - Un día de la semana («lunes»…«domingo») es el de la SEMANA EN CURSO, de lunes a domingo, aunque ya
//   haya pasado o aún no haya llegado: un miércoles, «lunes» es anteayer y «viernes», pasado mañana.
//   «<día> de la semana que viene» / «de la próxima semana» suma 7 días y «<día> de la semana pasada»
//   resta 7. «El próximo viernes» NO se admite: en español es ambiguo (este viernes o el siguiente).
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
export const RELATIVE_DATE_HELP = 'AAAA-MM-DD, «hoy», «mañana», «ayer» o un día de esta semana («lunes»…«domingo»)'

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

const WEEK_SHIFT: Array<[RegExp, number]> = [
  [/ de la (semana que viene|proxima semana|semana proxima|semana siguiente)$/, 7],
  [/ de la semana pasada$/, -7],
  [/ de esta semana$/, 0]
]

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
  let shift = 0
  let day = t
  for (const [re, n] of WEEK_SHIFT) {
    if (re.test(day)) {
      shift = n
      day = day.replace(re, '')
      break
    }
  }
  const idx = WEEKDAYS.indexOf(day)
  if (idx < 0) return null
  return addDays(mondayOfDate(today), idx + shift)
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
