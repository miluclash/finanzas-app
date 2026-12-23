// Comprobación de la respuesta del modelo: cada cifra y cada fecha que escribe tiene que estar en lo que
// devolvieron las herramientas en ESTE turno (o en la pregunta). El modelo explica; los datos los da la app.
//
// Es prudente, no infalible: comprueba que el dato existe, no que se use en la frase correcta, y no
// comprueba palabras («has mejorado»). Los enteros de 0 a 10 sin unidad («las 2 cuentas») no se miran.
import { addDays, monthEnd } from '@shared/dates'

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MONTH_RE = `(${MONTHS.join('|')}|setiembre)`

/** Tras un día suelto («jueves 24») no puede venir una hora, una fecha más larga ni una cantidad («20 minutos»). */
const DAY_END = '(?=\\s*(?:$|[;)(*|\\n]|[.,:](?!\\d)|(?:y|e|o|al|hasta|a las|fue|es|era|tienes|toca|te|no|hiciste)(?![a-zñáéíóú])))'

const DATE_RE = new RegExp(
  [
    '(?<iso>\\b\\d{4}-\\d{2}-\\d{2})',
    '(?<isoMonth>\\b\\d{4}-\\d{2}\\b)',
    '(?<dmy>\\b\\d{1,2}/\\d{1,2}(?:/\\d{4}|/\\d{2})?\\b|\\b\\d{1,2}-\\d{1,2}(?:-\\d{4})?\\b)',
    `(?<text>\\b\\d{1,2} de ${MONTH_RE}(?: (?:de|del) \\d{4})?)`,
    // «jueves 24», «día 8», «del 21 al 27»
    `(?<day>\\b(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|d[ií]a|el|del|al) \\d{1,2}${DAY_END})`,
    '(?<time>\\b\\d{1,3}:\\d{2}(?::\\d{2})?\\b)',
    '(?<hours>\\b\\d+ ?h(?:oras?)?(?: y)? ?\\d{1,2} ?(?:min(?:utos?)?|m)?\\b)'
  ].join('|'),
  'gi'
)
const NUMBER_RE = /(?<![\p{L}\d.,])[-−+]?(\d+(?:[.,]\d+)*)\s*(€|euros?\b|%|kg\b|kilos?\b|km\b|metros?\b|m\b|min(?:utos?)?\b|h(?:oras?)?\b|s\b|segundos?\b|sesi(?:ón|ones)\b|entrenos?\b|entrenamientos?\b|movimientos?\b|veces\b)?(?![\p{L}\d])/giu

const two = (n: number | string) => String(n).padStart(2, '0')

/** Lecturas posibles de un número escrito: «2.184» puede ser 2184 (español) o 2,184 (JSON). */
function readings(s: string): Array<{ value: number; decimals: number }> {
  const out: Array<{ value: number; decimals: number }> = []
  const add = (t: string) => {
    const value = Number(t)
    if (Number.isFinite(value)) out.push({ value, decimals: t.split('.')[1]?.length ?? 0 })
  }
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) add(s.replace(/\./g, '').replace(',', '.'))
  if (/^\d+,\d+$/.test(s)) add(s.replace(',', '.'))
  if (/^\d+(\.\d+)?$/.test(s)) add(s)
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) add(s.replace(/,/g, ''))
  return out
}

export interface Facts {
  numbers: Set<number>
  /** Fechas AAAA-MM-DD. */
  dates: Set<string>
  /** Meses AAAA-MM. */
  months: Set<string>
  /** Horas y ritmos tal como están escritos, sin cero delante. */
  times: Set<string>
}

const cleanTime = (t: string) => t.replace(/^0(?=\d)/, '')

function addDate(f: Facts, d: string): void {
  f.dates.add(d)
  f.months.add(d.slice(0, 7))
}

function factsFromText(f: Facts, text: string): void {
  // «2026-12-18T13:23» → fecha y hora
  const t = text.replace(/(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/g, '$1 $2').replace(/[\u00a0\u202f]/g, ' ')
  const rest = t.replace(DATE_RE, (m, ...a) => {
    const g = a.at(-1) as Record<string, string | undefined>
    if (g.iso) addDate(f, g.iso)
    else if (g.isoMonth) f.months.add(g.isoMonth)
    else if (g.dmy) {
      const [d, mo, y] = m.split(/[/-]/)
      if (y) addDate(f, `${y.length === 2 ? `20${y}` : y}-${two(mo)}-${two(d)}`)
      for (const n of [d, mo]) f.numbers.add(Number(n))
    } else if (g.time) f.times.add(cleanTime(m))
    else if (g.hours) f.numbers.add(minutesOf(m))
    return ' '
  })
  for (const m of rest.matchAll(NUMBER_RE)) for (const r of readings(m[1])) f.numbers.add(Math.abs(r.value))
}

function walk(f: Facts, v: unknown): void {
  if (typeof v === 'number') f.numbers.add(Math.abs(v))
  else if (typeof v === 'string') factsFromText(f, v)
  else if (Array.isArray(v)) {
    f.numbers.add(v.length)
    v.forEach((x) => walk(f, x))
  } else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) if (k !== 'id' && k !== 'ids') walk(f, x)
}

/** Datos que el modelo puede citar: resultados de herramientas, sus argumentos y la pregunta. */
export function collectFacts(toolResults: readonly string[], args: readonly unknown[], question: string, today: string): Facts {
  const f: Facts = { numbers: new Set(), dates: new Set(), months: new Set(), times: new Set() }
  for (const r of toolResults) {
    try {
      walk(f, JSON.parse(r))
    } catch {
      factsFromText(f, r)
    }
  }
  for (const a of args) walk(f, a)
  factsFromText(f, question)
  for (let i = -1; i <= 1; i++) addDate(f, addDays(today, i))
  for (const m of f.months) {
    f.dates.add(`${m}-01`)
    f.dates.add(monthEnd(m))
  }
  return f
}

function minutesOf(s: string): number {
  const [h, m] = (s.match(/\d+/g) ?? []).map(Number)
  return h * 60 + (m ?? 0)
}

function hasNumber(f: Facts, value: number, decimals: number): boolean {
  if (f.numbers.has(value)) return true
  const margin = 0.5 * 10 ** -decimals + 1e-9
  for (const n of f.numbers) if (Math.abs(n - value) <= margin) return true
  return false
}

/** Conversiones de unidad que no cambian el dato (la herramienta da km, segundos o proporciones). */
function converted(value: number, unit: string): number[] {
  if (/^(m|metros?)$/.test(unit)) return [value / 1000]
  if (unit === 'km') return [value * 1000]
  if (unit.startsWith('min')) return [value * 60]
  if (/^h/.test(unit)) return [value * 60, value * 3600]
  if (unit === '%') return [value / 100]
  return []
}

/** Cifras y fechas de la respuesta que no salen de los datos, tal como están escritas y sin repetir. */
export function unverified(answer: string, f: Facts): string[] {
  const out = new Set<string>()
  const text = answer.replace(/[\u00a0\u202f]/g, ' ').replace(/^\s*\d+[.)]\s+/gm, '')
  const okNumber = (n: number) => n <= 10 || hasNumber(f, n, 0)
  const dayKnown = (d: number | string, m: number | string, y?: string) => {
    const md = `-${two(m)}-${two(d)}`
    return y ? f.dates.has(y + md) : [...f.dates].some((x) => x.endsWith(md))
  }
  const rest = text.replace(DATE_RE, (m, ...a) => {
    const g = a.at(-1) as Record<string, string | undefined>
    let ok = true
    if (g.iso) ok = f.dates.has(g.iso)
    else if (g.isoMonth) ok = f.months.has(g.isoMonth)
    else if (g.dmy) {
      const [d, mo, y] = m.split(/[/-]/)
      // Sin año puede ser también una proporción («12/15 sesiones», «6-8 repeticiones»).
      ok = dayKnown(d, mo, y && (y.length === 2 ? `20${y}` : y)) || (!y && okNumber(Number(d)) && okNumber(Number(mo)))
    } else if (g.text) {
      const p = m.toLowerCase().split(/ de(?:l)? /)
      ok = dayKnown(p[0], MONTHS.indexOf(p[1].replace('setiembre', 'septiembre')) + 1, p[2])
    } else if (g.day) {
      const d = two(m.match(/\d+/)![0])
      ok = [...f.dates].some((x) => x.endsWith(`-${d}`)) || (/^(el|del|al) /i.test(m) && okNumber(Number(d)))
    } else if (g.time) {
      const [x, y] = m.split(':').map(Number)
      ok = f.times.has(cleanTime(m)) || hasNumber(f, x * 60 + y, 0)
    } else if (g.hours) ok = hasNumber(f, minutesOf(m), 0) || hasNumber(f, minutesOf(m) * 60, 0)
    if (!ok) out.add(m)
    return ' '
  })
  for (const m of rest.matchAll(NUMBER_RE)) {
    const unit = (m[2] ?? '').toLowerCase()
    const rs = readings(m[1])
    if (!rs.length) continue
    if (!unit && rs.every((r) => Number.isInteger(r.value) && r.value <= 10)) continue
    if (!unit && /^(19|20)\d{2}$/.test(m[1]) && [...f.months].some((x) => x.startsWith(m[1]))) continue
    const ok = rs.some((r) => hasNumber(f, r.value, r.decimals) || converted(r.value, unit).some((v) => [...f.numbers].some((n) => Math.abs(n - v) <= Math.abs(v) * 0.005 + 1e-9)))
    if (!ok) out.add(m[0].trim())
  }
  return [...out]
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const WEEKDAY_DATE_RE = new RegExp(
  `\\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(,? (?:d[ií]a )?)(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{4})?|\\d{1,2} de ${MONTH_RE}(?: (?:de|del) \\d{4})?|\\d{1,2}${DAY_END})`,
  'gi'
)

/** Corrige el día de la semana que acompaña a una fecha («lunes 18 de noviembre» si fue miércoles). */
export function fixWeekdays(answer: string, f: Facts): string {
  return answer.replace(WEEKDAY_DATE_RE, (all, name: string, sep: string, date: string) => {
    let end: string
    if (/^\d{4}-/.test(date)) end = date
    else if (/^\d+$/.test(date)) end = `-${two(date)}`
    else {
      const p = date.toLowerCase().split(/\/| del? /)
      const month = /^\d+$/.test(p[1]) ? Number(p[1]) : MONTHS.indexOf(p[1].replace('setiembre', 'septiembre')) + 1
      end = `${p[2] ?? ''}-${two(month)}-${two(p[0])}`
    }
    const days = new Set([...f.dates].filter((d) => d.endsWith(end)).map((d) => new Date(`${d}T12:00:00Z`).getUTCDay()))
    if (days.size !== 1) return all
    const right = WEEKDAYS[[...days][0]]
    if (right.normalize('NFD').replace(/[\u0300-\u036f]/g, '') === name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')) return all
    return (name[0] === name[0].toUpperCase() ? right[0].toUpperCase() + right.slice(1) : right) + sep + date
  })
}
