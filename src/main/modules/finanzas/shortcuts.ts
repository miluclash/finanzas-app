// Atajos de movimiento (F7): nombre estándar de un gasto o ingreso habitual con sus palabras clave
// (`fin_shortcuts` y `fin_shortcut_keywords`), sugerencias agrupadas para el editor de movimientos
// y «Unificar nombres».
//
// Unificar cambia SOLO `description`, `merchant` y `updated_at` de los movimientos: nunca importes,
// fechas, cuentas, categorías, estados ni `recurring_id`. Las funciones que escriben se llaman
// dentro de una operación de la cola (ver `handlers.ts`).
import { categoryKind, type Ctx } from '@shared/modules/finanzas/ctx'
import { TxShortcutInputSchema, UnifyApplyInputSchema } from '@shared/modules/finanzas/schemas'
import {
  SHORTCUT_KEYWORD_MIN,
  type ShortcutTxType,
  type TxShortcut,
  type TxShortcutInput,
  type TxSuggestion,
  type UnifyApplyInput,
  type UnifyPreview,
  type UnifyPreviewRow,
  type UnifyResult
} from '@shared/modules/finanzas/shortcuts-types'
import type { Transaction } from '@shared/modules/finanzas/types'
import type { Db } from '../../core/db'
import { UserError } from '../../core/errors'
import { friendlySqlError, parseInput } from './crud'
import { audit } from './store'
import type { AppState } from './state'

/** Sugerencias como mucho. */
export const SUGGEST_LIMIT = 8
/** Variantes que se enseñan por sugerencia. */
const VARIANTS_MAX = 5
const ID_PREFIX = 'ATJ'
const ID_PAD = 3
const SEQUENCE = 'fin_shortcuts'

// ---------- Normalización ----------

const MARKS = /[̀-ͯ]/g

/** Palabra clave normalizada: sin acentos, en minúsculas y con los espacios colapsados. */
export function normKeyword(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(MARKS, '').replace(/\s+/g, ' ').trim()
}

/**
 * Clave para agrupar variantes de una descripción: sin acentos, mayúsculas ni signos, y sin
 * números sueltos ("MERCADONA 1234" y "Mercadona" van juntas).
 */
export function groupKey(s: string): string {
  return normKeyword(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w && !/^\d+$/.test(w))
    .join(' ')
}

// ---------- Lectura ----------

interface ShortcutRow {
  id: string
  name: string
  merchant: string | null
  type: ShortcutTxType
  category_id: string | null
  subcategory_id: string | null
  account_id: string | null
  amount_cents: number | null
  recurring_id: string | null
  active: number
  notes: string | null
  created_at: string
  updated_at: string
}

/** Atajo con sus palabras clave (originales y normalizadas), sin el recuento de movimientos. */
interface LoadedShortcut extends Omit<TxShortcut, 'txCount'> {
  keywordNorms: string[]
}

function loadShortcuts(db: Db, id?: string): LoadedShortcut[] {
  const rows = id
    ? db.all<ShortcutRow>('SELECT * FROM fin_shortcuts WHERE id = ?', [id])
    : db.all<ShortcutRow>('SELECT * FROM fin_shortcuts ORDER BY name COLLATE NOCASE, id')
  const kws = db.all<{ shortcut_id: string; keyword: string; keyword_norm: string }>(
    `SELECT shortcut_id, keyword, keyword_norm FROM fin_shortcut_keywords ${id ? 'WHERE shortcut_id = ?' : ''} ORDER BY rowid`,
    id ? [id] : []
  )
  return rows.map((r) => {
    const own = kws.filter((k) => k.shortcut_id === r.id)
    return {
      id: r.id,
      name: r.name,
      merchant: r.merchant,
      type: r.type,
      categoryId: r.category_id,
      subcategoryId: r.subcategory_id,
      accountId: r.account_id,
      amountCents: r.amount_cents,
      recurringId: r.recurring_id,
      keywords: own.map((k) => k.keyword),
      keywordNorms: own.map((k) => k.keyword_norm),
      active: r.active === 1,
      notes: r.notes,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  })
}

function toPublic(sc: LoadedShortcut, ctx: Ctx): TxShortcut {
  const { keywordNorms: _k, ...rest } = sc
  void _k
  const txCount = ctx.transactions.filter((t) => t.status !== 'CANCELLED' && t.description === sc.name).length
  return { ...rest, txCount }
}

function requireShortcut(db: Db, id: string): LoadedShortcut {
  const sc = loadShortcuts(db, id)[0]
  if (!sc) throw new UserError('El atajo ya no existe.')
  return sc
}

export function listShortcuts(s: AppState): TxShortcut[] {
  const ctx = s.ctx()
  return loadShortcuts(s.db).map((sc) => toPublic(sc, ctx))
}

// ---------- Alta, edición y borrado ----------

/** Siguiente id `ATJnnn`. No se reutiliza y no choca con los existentes aunque se vacíe `sequences`. */
function nextShortcutId(db: Db): string {
  let n = db.get<{ next_value: number }>('SELECT next_value FROM sequences WHERE name = ?', [SEQUENCE])?.next_value ?? 1
  for (const r of db.all<{ id: string }>('SELECT id FROM fin_shortcuts WHERE id LIKE ?', [`${ID_PREFIX}%`])) {
    const num = Number(r.id.slice(ID_PREFIX.length))
    if (Number.isInteger(num) && num >= n) n = num + 1
  }
  db.run('INSERT INTO sequences (name, next_value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET next_value = excluded.next_value', [
    SEQUENCE,
    n + 1
  ])
  return `${ID_PREFIX}${String(n).padStart(ID_PAD, '0')}`
}

const KIND_LABEL: Record<string, string> = { INCOME: 'ingresos', EXPENSE: 'gastos', TRANSFER: 'transferencias' }

/** Palabras clave limpias: sin vacías ni repetidas (tras normalizar), con la longitud mínima. */
function cleanKeywords(raw: string[]): Array<{ keyword: string; norm: string }> {
  const out: Array<{ keyword: string; norm: string }> = []
  const seen = new Set<string>()
  for (const k of raw) {
    const keyword = k.trim().replace(/\s+/g, ' ')
    if (!keyword) continue
    const norm = normKeyword(keyword)
    if (norm.length < SHORTCUT_KEYWORD_MIN)
      throw new UserError(`«${keyword}» es demasiado corta: una palabra clave necesita al menos ${SHORTCUT_KEYWORD_MIN} caracteres.`)
    if (seen.has(norm)) continue
    seen.add(norm)
    out.push({ keyword, norm })
  }
  if (out.length === 0) throw new UserError('Añade al menos una palabra clave.')
  return out
}

/** Crea (sin `id`) o edita un atajo. Las palabras clave sustituyen a las que tuviera. */
export function saveShortcut(s: AppState, input: TxShortcutInput): TxShortcut {
  const d = parseInput(TxShortcutInputSchema, input)
  const ctx = s.ctx()
  const keywords = cleanKeywords(d.keywords)
  if (d.categoryId) {
    const cat = ctx.categoryById.get(d.categoryId)
    if (!cat) throw new UserError('La categoría no existe.')
    const kind = categoryKind(ctx, d.categoryId)
    if (kind && kind !== d.type)
      throw new UserError(`La categoría «${cat.name}» es de ${KIND_LABEL[kind]} y el atajo es de ${KIND_LABEL[d.type]}.`)
  }
  if (d.subcategoryId) {
    const sub = ctx.subcategoryById.get(d.subcategoryId)
    if (!sub) throw new UserError('La subcategoría no existe.')
    if (!d.categoryId || sub.categoryId !== d.categoryId) throw new UserError('La subcategoría no es de la categoría elegida.')
  }
  if (d.accountId && !ctx.accountById.get(d.accountId)) throw new UserError('La cuenta no existe.')
  if (d.recurringId) {
    const rule = ctx.ruleById.get(d.recurringId)
    if (!rule) throw new UserError('El recurrente no existe.')
    if (rule.kind !== d.type)
      throw new UserError(`El recurrente «${rule.concept}» es de ${KIND_LABEL[rule.kind]} y el atajo es de ${KIND_LABEL[d.type]}.`)
  }
  try {
    return s.db.tx(() => {
      const before = d.id ? requireShortcut(s.db, d.id) : null
      const ownId = before?.id ?? ''
      const sameName = s.db.get<{ name: string }>('SELECT name FROM fin_shortcuts WHERE name = ? COLLATE NOCASE AND id <> ?', [d.name, ownId])
      if (sameName) throw new UserError(`Ya hay un atajo que se llama «${sameName.name}».`)
      for (const k of keywords) {
        const other = s.db.get<{ name: string }>(
          `SELECT s.name FROM fin_shortcut_keywords k JOIN fin_shortcuts s ON s.id = k.shortcut_id
           WHERE k.keyword_norm = ? AND k.shortcut_id <> ?`,
          [k.norm, ownId]
        )
        if (other) throw new UserError(`La palabra clave «${k.keyword}» ya es del atajo «${other.name}».`)
      }
      const now = s.now()
      const id = before?.id ?? nextShortcutId(s.db)
      const values = [
        d.name,
        d.merchant,
        d.type,
        d.categoryId,
        d.categoryId ? d.subcategoryId : null,
        d.accountId,
        d.amountCents,
        d.recurringId,
        d.active ? 1 : 0,
        d.notes
      ]
      if (before)
        s.db.run(
          `UPDATE fin_shortcuts SET name = ?, merchant = ?, type = ?, category_id = ?, subcategory_id = ?, account_id = ?,
             amount_cents = ?, recurring_id = ?, active = ?, notes = ?, updated_at = ? WHERE id = ?`,
          [...values, now, id]
        )
      else
        s.db.run(
          `INSERT INTO fin_shortcuts (id, name, merchant, type, category_id, subcategory_id, account_id, amount_cents, recurring_id,
             active, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, ...values, now, now]
        )
      s.db.run('DELETE FROM fin_shortcut_keywords WHERE shortcut_id = ?', [id])
      for (const k of keywords)
        s.db.run('INSERT INTO fin_shortcut_keywords (shortcut_id, keyword, keyword_norm) VALUES (?, ?, ?)', [id, k.keyword, k.norm])
      const after = requireShortcut(s.db, id)
      audit(s.db, 'fin_shortcuts', id, before ? 'update' : 'create', d.name, before ? strip(before) : null, strip(after))
      return toPublic(after, ctx)
    })
  } catch (e) {
    if (e instanceof UserError) throw e
    friendlySqlError(e)
  }
}

function strip(sc: LoadedShortcut): Omit<LoadedShortcut, 'keywordNorms'> {
  const { keywordNorms: _k, ...rest } = sc
  void _k
  return rest
}

/** Borra un atajo (sus palabras clave se van con él). Los movimientos no cambian. */
export function deleteShortcut(s: AppState, id: string): void {
  s.db.tx(() => {
    const before = requireShortcut(s.db, id)
    s.db.run('DELETE FROM fin_shortcuts WHERE id = ?', [id])
    audit(s.db, 'fin_shortcuts', id, 'delete', before.name, strip(before), null)
  })
}

// ---------- Índice de movimientos (lectura, cacheado por contexto) ----------

interface PreparedTx {
  t: Transaction
  /** Descripción y comercio normalizados como las palabras clave. */
  d: string
  m: string
  /** Clave de grupo de la descripción. */
  g: string
}

interface Index {
  shortcuts: LoadedShortcut[]
  /** Movimientos que pueden salir en las sugerencias (mismas exclusiones que `tx.suggest`). */
  eligible: PreparedTx[]
  /** Atajo activo que cubre cada movimiento elegible (por id de movimiento). */
  coveredBy: Map<string, LoadedShortcut>
}

/**
 * El contexto se rehace después de cada escritura de la cola (también al guardar un atajo), así
 * que el índice cacheado por contexto nunca está desfasado.
 */
const indexCache = new WeakMap<Ctx, Index>()

/** Mismas exclusiones que `suggestFromHistory` (anulados, transferencias e inversiones) y solo los tipos que rellena el editor. */
function suggestable(t: Transaction): boolean {
  if (t.status === 'CANCELLED' || t.type === 'TRANSFER' || t.transferId || t.investmentOpId) return false
  return t.type === 'EXPENSE' || t.type === 'INCOME' || t.type === 'REFUND'
}

function prepare(t: Transaction): PreparedTx {
  return { t, d: normKeyword(t.description), m: normKeyword(t.merchant ?? ''), g: groupKey(t.description) }
}

/** Palabra clave del atajo contenida en la descripción o el comercio (la más larga), o `null`. */
function keywordHit(sc: LoadedShortcut, p: Pick<PreparedTx, 'd' | 'm'>): string | null {
  let best: string | null = null
  for (const k of sc.keywordNorms) if ((p.d.includes(k) || p.m.includes(k)) && (!best || k.length > best.length)) best = k
  return best
}

/**
 * Atajo activo que cubre un movimiento: el que tiene exactamente su nombre (tras agrupar) o, si
 * no, el de la palabra clave más larga que aparece en la descripción o el comercio.
 */
function coverOf(shortcuts: LoadedShortcut[], nameKeys: Map<string, LoadedShortcut>, p: PreparedTx): LoadedShortcut | null {
  const byName = p.g ? nameKeys.get(p.g) : undefined
  if (byName) return byName
  let best: LoadedShortcut | null = null
  let bestLen = 0
  for (const sc of shortcuts) {
    const k = keywordHit(sc, p)
    if (k && k.length > bestLen) {
      best = sc
      bestLen = k.length
    }
  }
  return best
}

function buildIndex(s: AppState): Index {
  const ctx = s.ctx()
  const cached = indexCache.get(ctx)
  if (cached) return cached
  const shortcuts = loadShortcuts(s.db)
  const active = shortcuts.filter((x) => x.active)
  const nameKeys = new Map<string, LoadedShortcut>()
  for (const sc of active) {
    const k = groupKey(sc.name)
    if (k && !nameKeys.has(k)) nameKeys.set(k, sc)
  }
  const eligible = ctx.transactions.filter(suggestable).map(prepare)
  const coveredBy = new Map<string, LoadedShortcut>()
  for (const p of eligible) {
    const sc = coverOf(active, nameKeys, p)
    if (sc) coveredBy.set(p.t.id, sc)
  }
  const index = { shortcuts, eligible, coveredBy }
  indexCache.set(ctx, index)
  return index
}

// ---------- Sugerencias agrupadas ----------

const newer = (a: Transaction, b: Transaction) => a.date > b.date || (a.date === b.date && a.id > b.id)

/** Descripciones distintas, de la más reciente a la más antigua, sin `exclude`. */
function variantsOf(txs: Transaction[], exclude: string): string[] {
  const out: string[] = []
  for (const t of [...txs].sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))) {
    if (t.description === exclude || out.includes(t.description)) continue
    out.push(t.description)
    if (out.length >= VARIANTS_MAX) break
  }
  return out
}

/**
 * Sugerencias para el campo descripción (`finanzas:tx.suggestGrouped`). Primero los atajos activos
 * que coinciden (por palabra clave o nombre, o porque cubren un movimiento que coincide); luego el
 * historial, con las variantes del mismo nombre juntas y sin las que ya cubre un atajo. Como mucho 8.
 */
export function suggestGrouped(s: AppState, text: string): TxSuggestion[] {
  const q = normKeyword(typeof text === 'string' ? text : '')
  if (q.length < SHORTCUT_KEYWORD_MIN) return []
  const idx = buildIndex(s)
  const qWords = ` ${q} `

  // Atajos: rango 0 palabra clave exacta, 1 empieza por el texto, 2 lo contiene, 3 el texto la
  // contiene como palabra, 4 el nombre contiene el texto, 5 cubre un movimiento que coincide.
  const hits = new Map<string, { sc: LoadedShortcut; rank: number; keyword: string | null }>()
  for (const sc of idx.shortcuts) {
    if (!sc.active) continue
    let rank = -1
    let keyword: string | null = null
    for (let i = 0; i < sc.keywordNorms.length; i++) {
      const k = sc.keywordNorms[i]
      const r = k === q ? 0 : k.startsWith(q) ? 1 : k.includes(q) ? 2 : qWords.includes(` ${k} `) ? 3 : -1
      if (r >= 0 && (rank < 0 || r < rank)) {
        rank = r
        keyword = sc.keywords[i]
      }
    }
    if (rank < 0 && normKeyword(sc.name).includes(q)) rank = 4
    if (rank >= 0) hits.set(sc.id, { sc, rank, keyword })
  }

  const matching = idx.eligible.filter((p) => p.d.includes(q) || p.m.includes(q))
  const groups = new Map<string, Transaction[]>()
  for (const p of matching) {
    const sc = idx.coveredBy.get(p.t.id)
    if (sc) {
      if (!hits.has(sc.id)) hits.set(sc.id, { sc, rank: 5, keyword: null })
      continue
    }
    // Mismo nombre pero distinto tipo (p. ej. un Bizum enviado y uno recibido) van por separado:
    // si no, la sugerencia rellenaría el tipo del último y un ingreso podría acabar como gasto.
    const key = `${p.g || p.d}|${p.t.type}`
    const list = groups.get(key)
    if (list) list.push(p.t)
    else groups.set(key, [p.t])
  }

  // Lo que cubre cada atajo (todo el historial elegible, no solo lo que coincide con el texto).
  const covered = new Map<string, Transaction[]>()
  for (const p of idx.eligible) {
    const sc = idx.coveredBy.get(p.t.id)
    if (!sc || !hits.has(sc.id)) continue
    const list = covered.get(sc.id)
    if (list) list.push(p.t)
    else covered.set(sc.id, [p.t])
  }

  const shortcutSugg = [...hits.values()]
    .map(({ sc, rank, keyword }) => {
      const txs = covered.get(sc.id) ?? []
      const last = txs.reduce<Transaction | null>((a, t) => (!a || newer(t, a) ? t : a), null)
      const sug: TxSuggestion = {
        kind: 'shortcut',
        label: sc.name,
        shortcutId: sc.id,
        keyword,
        variants: variantsOf(txs, sc.name),
        count: txs.length,
        lastDate: last?.date ?? null,
        prefill: {
          description: sc.name,
          merchant: sc.merchant,
          type: sc.type,
          categoryId: sc.categoryId,
          subcategoryId: sc.subcategoryId,
          accountId: sc.accountId,
          amountCents: sc.amountCents,
          recurringId: sc.recurringId
        }
      }
      return { sug, rank }
    })
    .sort((a, b) => a.rank - b.rank || b.sug.count - a.sug.count || a.sug.label.localeCompare(b.sug.label, 'es'))
    .map((x) => x.sug)

  const historySugg = [...groups.values()]
    .map((txs) => {
      const last = txs.reduce((a, t) => (newer(t, a) ? t : a))
      const sug: TxSuggestion = {
        kind: 'history',
        label: last.description,
        shortcutId: null,
        keyword: null,
        variants: variantsOf(txs, last.description),
        count: txs.length,
        lastDate: last.date,
        prefill: {
          description: last.description,
          merchant: last.merchant,
          type: last.type as 'EXPENSE' | 'INCOME' | 'REFUND',
          categoryId: last.categoryId,
          subcategoryId: last.subcategoryId,
          accountId: last.accountId,
          amountCents: Math.abs(last.amountCents),
          recurringId: null
        }
      }
      return sug
    })
    .sort(
      (a, b) =>
        (normKeyword(a.label).startsWith(q) ? 0 : 1) - (normKeyword(b.label).startsWith(q) ? 0 : 1) ||
        b.count - a.count ||
        (b.lastDate ?? '').localeCompare(a.lastDate ?? '') ||
        a.label.localeCompare(b.label, 'es')
    )

  return [...shortcutSugg, ...historySugg].slice(0, SUGGEST_LIMIT)
}

// ---------- Unificar nombres ----------

/** Los movimientos de inversión y las transferencias no se renombran. */
function unifiable(t: Transaction): boolean {
  return !t.investmentOpId && !t.transferId && t.type !== 'TRANSFER' && t.type !== 'INVESTMENT_BUY' && t.type !== 'INVESTMENT_SELL'
}

/**
 * Coincidencias de un atajo: movimientos (de cualquier estado) cuya descripción o comercio
 * normalizados contienen alguna de sus palabras clave. Sin comercio en el atajo, se conserva el
 * del movimiento.
 */
function unifyMatches(ctx: Ctx, sc: LoadedShortcut): UnifyPreview {
  const rows: UnifyPreviewRow[] = []
  let skipped = 0
  for (const t of ctx.transactions) {
    if (!keywordHit(sc, prepare(t))) continue
    const newMerchant = sc.merchant ?? t.merchant
    if (!unifiable(t) || (t.description === sc.name && t.merchant === newMerchant)) {
      skipped++
      continue
    }
    rows.push({
      txId: t.id,
      date: t.date,
      accountId: t.accountId,
      amountCents: t.amountCents,
      description: t.description,
      merchant: t.merchant,
      newDescription: sc.name,
      newMerchant
    })
  }
  rows.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.txId < b.txId ? 1 : -1))
  return { shortcutId: sc.id, rows, skipped }
}

/** Vista previa de «Unificar nombres» (solo lee). */
export function unifyPreview(s: AppState, shortcutId: string): UnifyPreview {
  if (typeof shortcutId !== 'string' || !shortcutId) throw new UserError('Elige un atajo.')
  return unifyMatches(s.ctx(), requireShortcut(s.db, shortcutId))
}

/**
 * Aplica «Unificar nombres» a los `txIds` enviados que sigan coincidiendo (se recalcula aquí, dentro
 * de la operación de la cola). Cambia solo la descripción, el comercio y `updated_at`. Auditoría:
 * una entrada por movimiento (antes y después del texto) y una de resumen en el atajo.
 */
export function unifyApply(s: AppState, input: UnifyApplyInput): UnifyResult {
  const d = parseInput(UnifyApplyInputSchema, input)
  return s.db.tx(() => {
    const sc = requireShortcut(s.db, d.shortcutId)
    const current = new Map(unifyMatches(s.ctx(), sc).rows.map((r) => [r.txId, r]))
    const ids = [...new Set(d.txIds)]
    const now = s.now()
    const done: string[] = []
    for (const id of ids) {
      const r = current.get(id)
      if (!r) continue
      s.db.run('UPDATE transactions SET description = ?, merchant = ?, updated_at = ? WHERE id = ?', [r.newDescription, r.newMerchant, now, id])
      audit(
        s.db,
        'transactions',
        id,
        'unify',
        `«${r.description}» → «${r.newDescription}»`,
        { description: r.description, merchant: r.merchant },
        { description: r.newDescription, merchant: r.newMerchant }
      )
      done.push(id)
    }
    if (done.length)
      audit(s.db, 'fin_shortcuts', sc.id, 'unify', `${done.length} ${done.length === 1 ? 'movimiento renombrado' : 'movimientos renombrados'} a «${sc.name}»`, null, {
        txIds: done
      })
    return { updated: done.length, skipped: ids.length - done.length }
  })
}
