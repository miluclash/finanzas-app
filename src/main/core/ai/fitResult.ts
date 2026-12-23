// Resultados de herramienta que no caben: se quitan elementos enteros de las listas (nunca se corta un
// dato por la mitad) y se dice cuántos faltan, para que el modelo consulte por partes y la app pueda
// avisar a Michael de que la respuesta sale de datos incompletos.

const TEXT_NOTE = ' …[resultado recortado]'
const INCOMPLETE_KEY = 'incompleto'

/** Texto recortado a `max` caracteres (avisando de que se ha recortado). */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s
  return s.slice(0, Math.max(0, max - TEXT_NOTE.length)) + TEXT_NOTE
}

/** ¿Este resultado llegó recortado? */
export function isIncomplete(content: string): boolean {
  return content.endsWith(TEXT_NOTE) || content.startsWith(`{"${INCOMPLETE_KEY}":`)
}

interface ListRef {
  /** Dónde está («mes.categorias»). */
  path: string
  parent: Record<string, unknown>
  key: string
  list: unknown[]
  size: number
}

function biggestList(value: unknown, parent: Record<string, unknown> | null, key: string, best: ListRef | null, path = ''): ListRef | null {
  if (Array.isArray(value)) {
    if (parent && value.length > 1) {
      const size = JSON.stringify(value).length
      if (!best || size > best.size) best = { path, parent, key, list: value, size }
    }
    if (value.length === 1) return biggestList(value[0], null, '', best, path)
    // Las listas de dentro solo se miran a través de sus objetos: primero se acorta la de fuera.
    return best
  }
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    for (const [k, v] of Object.entries(o)) best = biggestList(v, o, k, best, path ? `${path}.${k}` : k)
  }
  return best
}

/** Fecha o mes de un elemento, para saber si la lista va de lo antiguo a lo nuevo. */
function dateOf(x: unknown): string | null {
  if (!x || typeof x !== 'object') return null
  for (const v of Object.values(x)) if (typeof v === 'string' && /^\d{4}-\d{2}(-\d{2})?/.test(v)) return v
  return null
}

/** Con fechas de menor a mayor, lo más reciente está al final. */
function recentLast(list: readonly unknown[]): boolean {
  const a = dateOf(list[0])
  const b = dateOf(list.at(-1))
  return a !== null && b !== null && a < b
}

/** Resultado en JSON de `max` caracteres como mucho. Si no es un JSON con listas, se corta como texto. */
export function fitResult(content: string, max: number): string {
  if (content.length <= max) return content
  let data: unknown
  try {
    data = JSON.parse(content)
  } catch {
    return clip(content, max)
  }
  if (Array.isArray(data)) data = { datos: data }
  if (!data || typeof data !== 'object') return clip(content, max)
  const root = data as Record<string, unknown>
  delete root[INCOMPLETE_KEY]
  const totals = new Map<string, { total: number; shown: number }>()
  for (let guard = 0; guard < 200; guard++) {
    const note = [...totals].map(([k, t]) => `${t.shown} de ${t.total} en «${k}»`).join('; ')
    const out = totals.size
      ? JSON.stringify({ [INCOMPLETE_KEY]: `Faltan datos: solo ves ${note}. No des totales ni conclusiones de lo que falta: consulta de nuevo con menos fechas o un filtro.`, ...root })
      : JSON.stringify(root)
    if (out.length <= max) return out
    const big = biggestList(root, null, '', null)
    if (!big) return clip(out, max)
    const keep = Math.max(1, Math.min(big.list.length - 1, Math.floor(big.list.length * Math.max(0.1, 1 - (out.length - max) / big.size))))
    const prev = totals.get(big.path)
    totals.set(big.path, { total: prev?.total ?? big.list.length, shown: keep })
    big.parent[big.key] = recentLast(big.list) ? big.list.slice(-keep) : big.list.slice(0, keep)
  }
  return clip(JSON.stringify(root), max)
}
