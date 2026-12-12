// Atajos de movimiento (F7): migración 2 de finanzas, alta y edición por la cola, palabras clave
// únicas, sugerencias agrupadas y «Unificar nombres» (que solo cambia descripción y comercio).
// Datos inventados.
import ExcelJS from 'exceljs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppHandlers, type Handlers } from '../src/main/app'
import { Db } from '../src/main/core/db'
import type { DialogProvider } from '../src/main/core/handlers'
import { migrate } from '../src/main/core/migrations'
import { WriteQueue } from '../src/main/core/writeQueue'
import { exportCsv, exportJsonObject, exportXlsx, restoreFromJson } from '../src/main/modules/finanzas/exports'
import { saveRecurring } from '../src/main/modules/finanzas/planning'
import { MIGRATIONS } from '../src/main/modules/finanzas/migrations'
import { groupKey, normKeyword } from '../src/main/modules/finanzas/shortcuts'
import { AppState } from '../src/main/modules/finanzas/state'
import { allBalances } from '../src/shared/modules/finanzas/ledger'
import type { TxShortcutInput } from '../src/shared/modules/finanzas/shortcuts-types'
import { account, cat, escribir, memoryApp, transfer, tx } from './helpers'

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzas-atajos-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const noDialogs: DialogProvider = {
  openFile: async () => null,
  saveFile: async () => null,
  openDir: async () => null,
  showItem: () => undefined,
  openPath: () => undefined
}

const cols = (db: Db, t: string) => db.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name)
const n = (db: Db, sql: string, p: (string | number | null)[] = []) => db.get<{ n: number }>(sql, p)!.n

async function app() {
  const s = await memoryApp('2026-11-25')
  const h = createAppHandlers(s.core, noDialogs, '0.0.0')
  const cuenta = account(s, { name: 'Corriente', openingBalanceCents: 100000 })
  const ahorro = account(s, { name: 'Ahorro', type: 'SAVINGS' })
  return { s, h, cuenta, ahorro }
}

function atajo(h: Handlers, input: Partial<TxShortcutInput> & Pick<TxShortcutInput, 'name' | 'keywords'>) {
  return h['finanzas:shortcuts.save']({ type: 'EXPENSE', ...input })
}

describe('migración 2 de finanzas (atajos)', () => {
  it('base vacía: crea fin_shortcuts y fin_shortcut_keywords con sus restricciones', async () => {
    const { s, cuenta } = await app()
    expect(cols(s.db, 'fin_shortcuts')).toEqual([
      'id', 'name', 'merchant', 'type', 'category_id', 'subcategory_id', 'account_id', 'amount_cents', 'recurring_id', 'active', 'notes',
      'created_at', 'updated_at'
    ])
    expect(cols(s.db, 'fin_shortcut_keywords')).toEqual(['shortcut_id', 'keyword', 'keyword_norm'])
    const now = '2026-11-25T10:00:00.000Z'
    const ins = (id: string, extra: string, vals: (string | number | null)[] = []) =>
      escribir(s, () =>
        s.db.run(`INSERT INTO fin_shortcuts (id, name, type, created_at, updated_at${extra ? ', ' + extra : ''}) VALUES (?, ?, ?, ?, ?${vals.map(() => ', ?').join('')})`, [
          id,
          `Atajo ${id}`,
          'EXPENSE',
          now,
          now,
          ...vals
        ])
      )
    const falla = (f: () => void) => expect(f).toThrow(/constraint/i)
    falla(() => ins('X1', 'amount_cents', [0]))
    falla(() => ins('X2', 'amount_cents', [-5]))
    falla(() => ins('X3', 'amount_cents', [10.5]))
    falla(() => ins('X4', 'account_id', ['NO-EXISTE']))
    falla(() => escribir(s, () => s.db.run("INSERT INTO fin_shortcuts (id, name, type, created_at, updated_at) VALUES ('X5', 'T', 'TRANSFER', ?, ?)", [now, now])))
    ins('OK1', 'amount_cents, account_id', [1299, cuenta.id])
    falla(() => escribir(s, () => s.db.run("INSERT INTO fin_shortcuts (id, name, type, created_at, updated_at) VALUES ('OK2', 'ATAJO OK1', 'EXPENSE', ?, ?)", [now, now])))
    const kw = (norm: string) => escribir(s, () => s.db.run("INSERT INTO fin_shortcut_keywords (shortcut_id, keyword, keyword_norm) VALUES ('OK1', 'k', ?)", [norm]))
    falla(() => kw('Mayus'))
    falla(() => kw('a'))
    falla(() => kw(' con espacio'))
    falla(() => kw('dos  espacios'))
    kw('netflix')
    falla(() => kw('netflix'))
    expect(s.db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('base con datos de la versión anterior: copia antes de migrar, tablas nuevas vacías y nada más cambia', async () => {
    const dir = tmpDir()
    const file = path.join(dir, 'finanzas.sqlite')
    const backups = path.join(dir, 'backups')
    // Base de 0.7.0: solo la migración 1 de finanzas, con datos.
    {
      const db = await Db.open(file)
      const q = new WriteQueue(() => db)
      migrate(db, MIGRATIONS.filter((m) => m.version === 1), (l, fn) => q.runNow(l, fn))
      const now = '2026-11-01T10:00:00.000Z'
      q.runNow('test:datos-v1', () => {
        db.run("INSERT INTO category_groups (id, name, kind) VALUES ('GRP001', 'Gastos', 'EXPENSE')")
        db.run("INSERT INTO categories (id, name, group_id) VALUES ('CAT001', 'Ocio', 'GRP001')")
        db.run("INSERT INTO accounts (id, name, type, opening_date, created_at, updated_at) VALUES ('ACC001', 'Corriente', 'CHECKING', '2026-01-01', ?, ?)", [now, now])
        db.run(
          `INSERT INTO recurring_rules (id, concept, kind, amount_cents, frequency, category_id, account_id, created_at, updated_at)
           VALUES ('REC001', 'Streaming', 'EXPENSE', 1299, 'MONTHLY', 'CAT001', 'ACC001', ?, ?)`,
          [now, now]
        )
        db.run(
          `INSERT INTO transactions (id, date, account_id, description, amount_cents, type, category_id, recurring_id, created_at, updated_at)
           VALUES ('TX00001', '2026-11-02', 'ACC001', 'NETFLIX.COM', -1299, 'EXPENSE', 'CAT001', 'REC001', ?, ?)`,
          [now, now]
        )
      })
      db.close()
    }
    const volcado = (db: Db) =>
      Object.fromEntries(['category_groups', 'categories', 'accounts', 'recurring_rules', 'transactions'].map((t) => [t, db.all(`SELECT * FROM ${t} ORDER BY id`)]))
    const vieja = await Db.open(file)
    const antes = volcado(vieja)
    vieja.close()

    const s = AppState.init(await Db.open(file), { dbPath: file, backupsDir: backups })
    expect(fs.readdirSync(backups).filter((f) => f.endsWith('-antes-de-migrar.sqlite'))).toHaveLength(1)
    expect(s.db.all('SELECT version FROM schema_migrations WHERE version < 1000 ORDER BY version')).toEqual([{ version: 1 }, { version: 2 }])
    expect(volcado(s.db)).toEqual(antes)
    expect(n(s.db, 'SELECT COUNT(*) AS n FROM fin_shortcuts') + n(s.db, 'SELECT COUNT(*) AS n FROM fin_shortcut_keywords')).toBe(0)
    expect(s.db.all('PRAGMA foreign_key_check')).toEqual([])
    // Y ya se puede usar.
    s.todayOverride = '2026-11-25'
    const h = createAppHandlers(s.core, noDialogs, '0.0.0')
    const a = await atajo(h, { name: 'Netflix', keywords: ['netflix'], categoryId: 'CAT001', recurringId: 'REC001', amountCents: 1299 })
    expect(a).toMatchObject({ id: 'ATJ001', txCount: 0, recurringId: 'REC001' })
    s.db.close()
  })
})

describe('alta, edición y borrado de atajos', () => {
  it('guarda por la cola con auditoría, normaliza las palabras clave y calcula txCount', async () => {
    const { s, h, cuenta } = await app()
    const enqueue = vi.spyOn(s.core.queue, 'enqueue')
    const a = await atajo(h, {
      name: 'Netflix',
      merchant: 'Netflix',
      categoryId: cat(s, 'Suscripciones'),
      accountId: cuenta.id,
      amountCents: 1299,
      keywords: ['  NETFLIX ', 'Nétflix', 'netflix.com', '', 'Plan   Premium']
    })
    expect(enqueue.mock.calls.map((c) => c[0])).toEqual(['finanzas:shortcuts.save'])
    expect(a).toMatchObject({ id: 'ATJ001', name: 'Netflix', type: 'EXPENSE', amountCents: 1299, active: true, txCount: 0 })
    // Repetidas tras normalizar se quedan una vez; espacios colapsados; la forma escrita se conserva.
    expect(a.keywords).toEqual(['NETFLIX', 'netflix.com', 'Plan Premium'])
    expect(s.db.all('SELECT keyword_norm FROM fin_shortcut_keywords ORDER BY rowid')).toEqual([
      { keyword_norm: 'netflix' },
      { keyword_norm: 'netflix.com' },
      { keyword_norm: 'plan premium' }
    ])
    expect(s.db.get("SELECT action FROM audit_log WHERE entity = 'fin_shortcuts' AND entity_id = 'ATJ001'")).toEqual({ action: 'create' })

    tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'Netflix', categoryId: cat(s, 'Suscripciones') })
    const editado = await h['finanzas:shortcuts.save']({ ...a, keywords: ['netflix'], amountCents: null })
    expect(editado).toMatchObject({ id: 'ATJ001', amountCents: null, keywords: ['netflix'], txCount: 1 })
    expect(h['finanzas:shortcuts.list']()).toHaveLength(1)
    expect(n(s.db, "SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'fin_shortcuts' AND action = 'update'")).toBe(1)

    await h['finanzas:shortcuts.delete']('ATJ001')
    expect(h['finanzas:shortcuts.list']()).toEqual([])
    expect(n(s.db, 'SELECT COUNT(*) AS n FROM fin_shortcut_keywords')).toBe(0)
    // El siguiente id no reutiliza el borrado.
    expect((await atajo(h, { name: 'Otro', keywords: ['otro'] })).id).toBe('ATJ002')
  })

  it('una palabra clave de otro atajo da error en español (sin distinguir mayúsculas ni acentos)', async () => {
    const { h } = await app()
    await atajo(h, { name: 'Gimnasio', keywords: ['gimnasio', 'basic fit'] })
    await expect(atajo(h, { name: 'Gym', keywords: ['GIMNÁSIO'] })).rejects.toThrow('La palabra clave «GIMNÁSIO» ya es del atajo «Gimnasio».')
    await expect(atajo(h, { name: 'Gym', keywords: ['Basic  Fit'] })).rejects.toThrow(/ya es del atajo «Gimnasio»/)
    await expect(atajo(h, { name: 'gimnasio', keywords: ['otra'] })).rejects.toThrow('Ya hay un atajo que se llama «Gimnasio».')
    await expect(atajo(h, { name: 'Gym', keywords: ['x'] })).rejects.toThrow(/demasiado corta/)
    await expect(atajo(h, { name: 'Gym', keywords: ['  '] })).rejects.toThrow('Añade al menos una palabra clave.')
    await expect(atajo(h, { name: 'Gym', keywords: ['gym'], amountCents: -100 })).rejects.toThrow(/positivo/)
    expect(h['finanzas:shortcuts.list']().map((x) => x.name)).toEqual(['Gimnasio'])
  })

  it('comprueba categoría, subcategoría, cuenta y recurrente', async () => {
    const { s, h, cuenta } = await app()
    await expect(atajo(h, { name: 'A', keywords: ['aa'], categoryId: cat(s, 'Nómina') })).rejects.toThrow(/es de ingresos y el atajo es de gastos/)
    await expect(atajo(h, { name: 'A', keywords: ['aa'], accountId: 'NO' })).rejects.toThrow('La cuenta no existe.')
    await expect(atajo(h, { name: 'A', keywords: ['aa'], recurringId: 'NO' })).rejects.toThrow('El recurrente no existe.')
    escribir(s, () => s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB900', ?, 'Fruta')", [cat(s, 'Alimentación')]))
    await expect(atajo(h, { name: 'A', keywords: ['aa'], categoryId: cat(s, 'Ropa'), subcategoryId: 'SUB900' })).rejects.toThrow(/no es de la categoría/)
    const nomina = escribir(s, () =>
      saveRecurring(s, { concept: 'Nómina', kind: 'INCOME', amountCents: 200000, frequency: 'MONTHLY', accountId: cuenta.id, categoryId: cat(s, 'Nómina') })
    )
    await expect(atajo(h, { name: 'A', keywords: ['aa'], recurringId: nomina.id })).rejects.toThrow(/es de ingresos y el atajo es de gastos/)
    await expect(atajo(h, { name: 'Nómina', type: 'INCOME', keywords: ['nomina'], recurringId: nomina.id })).resolves.toMatchObject({ recurringId: nomina.id })
  })

  it('borrar el recurrente, la cuenta, la subcategoría o la categoría que usa un atajo no falla', async () => {
    const { s, h } = await app()
    const cuenta2 = account(s, { name: 'Sin movimientos' })
    const alim = cat(s, 'Alimentación')
    escribir(s, () => s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB900', ?, 'Fruta')", [alim]))
    const rec = escribir(s, () =>
      saveRecurring(s, { concept: 'Fruta', kind: 'EXPENSE', amountCents: 1000, frequency: 'WEEKLY', accountId: cuenta2.id, categoryId: alim })
    )
    await atajo(h, { name: 'Frutería', keywords: ['fruteria'], categoryId: alim, subcategoryId: 'SUB900', accountId: cuenta2.id, recurringId: rec.id })
    await h['finanzas:recurring.delete'](rec.id)
    await h['finanzas:subcategories.delete']('SUB900')
    await h['finanzas:accounts.delete'](cuenta2.id)
    await h['finanzas:categories.delete'](alim)
    expect(h['finanzas:shortcuts.list']()[0]).toMatchObject({ categoryId: null, subcategoryId: null, accountId: null, recurringId: null, keywords: ['fruteria'] })

    // Borrar una categoría con subcategoría (en cascada) tampoco.
    const ropa = cat(s, 'Ropa')
    escribir(s, () => s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB901', ?, 'Zapatos')", [ropa]))
    await atajo(h, { name: 'Zapatería', keywords: ['zapateria'], categoryId: ropa, subcategoryId: 'SUB901' })
    await h['finanzas:categories.delete'](ropa)
    expect(h['finanzas:shortcuts.list']().find((x) => x.name === 'Zapatería')).toMatchObject({ categoryId: null, subcategoryId: null })
  })
})

describe('normalización', () => {
  it('palabras clave y claves de grupo', () => {
    expect(normKeyword('  Café   CON  Leche ')).toBe('cafe con leche')
    expect(groupKey('MERCADONA 1234')).toBe('mercadona')
    expect(groupKey('Mercadóna, S.A. #55')).toBe('mercadona s a')
    expect(groupKey('AMAZON.ES*2X3')).toBe('amazon es 2x3')
    expect(groupKey('12345')).toBe('')
  })
})

describe('sugerencias agrupadas (finanzas:tx.suggestGrouped)', () => {
  it('mismo nombre con distinto tipo sale por separado (un Bizum recibido no se rellena como gasto)', async () => {
    const { s, h, cuenta } = await app()

    tx(s, { accountId: cuenta.id, amountCents: 1000, type: 'INCOME', description: 'Bizum', date: '2026-10-01' })
    tx(s, { accountId: cuenta.id, amountCents: -340, description: 'Bizum', date: '2026-10-20' })
    const sug = h['finanzas:tx.suggestGrouped']('bizum')
    expect(sug.map((x) => [x.label, x.prefill.type]).sort()).toEqual([
      ['Bizum', 'EXPENSE'],
      ['Bizum', 'INCOME']
    ])
  })

  it('atajos primero, variantes juntas, lo que cubre un atajo no sale aparte, mismas exclusiones y como mucho 8', async () => {
    const { s, h, cuenta, ahorro } = await app()
    const subs = cat(s, 'Suscripciones')
    const alim = cat(s, 'Alimentación')
    tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'NETFLIX.COM 8829', categoryId: subs, date: '2026-09-02' })
    tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'Netflix', categoryId: subs, date: '2026-10-02' })
    tx(s, { accountId: cuenta.id, amountCents: -4550, description: 'MERCADONA 1234', categoryId: alim, date: '2026-10-03' })
    tx(s, { accountId: cuenta.id, amountCents: -3210, description: 'Mercadona', merchant: 'Mercadona', categoryId: alim, date: '2026-10-10' })
    tx(s, { accountId: cuenta.id, amountCents: -1500, description: 'Mercadóna 55', categoryId: alim, date: '2026-10-12' })
    tx(s, { accountId: cuenta.id, amountCents: -999, description: 'Mercado central', categoryId: alim, date: '2026-10-13' })
    const anulado = tx(s, { accountId: cuenta.id, amountCents: -100, description: 'Mercadillo anulado', categoryId: alim, date: '2026-10-14' })
    await h['finanzas:tx.setStatus']([anulado.id], 'CANCELLED')
    transfer(s, cuenta.id, ahorro.id, 5000, '2026-10-15')
    escribir(s, () => s.db.run("UPDATE transactions SET description = 'Mercadona traspaso' WHERE transfer_id IS NOT NULL"))

    await atajo(h, { name: 'Netflix', merchant: 'Netflix', categoryId: subs, accountId: cuenta.id, amountCents: 1299, keywords: ['netflix'] })

    const net = h['finanzas:tx.suggestGrouped']('netf')
    expect(net).toHaveLength(1)
    expect(net[0]).toMatchObject({
      kind: 'shortcut',
      label: 'Netflix',
      shortcutId: 'ATJ001',
      keyword: 'netflix',
      count: 2,
      lastDate: '2026-10-02',
      variants: ['NETFLIX.COM 8829'],
      prefill: { description: 'Netflix', merchant: 'Netflix', type: 'EXPENSE', categoryId: subs, accountId: cuenta.id, amountCents: 1299, recurringId: null }
    })

    const mer = h['finanzas:tx.suggestGrouped']('MERCA')
    expect(mer.map((x) => [x.kind, x.label, x.count])).toEqual([
      ['history', 'Mercadóna 55', 3],
      ['history', 'Mercado central', 1]
    ])
    expect(mer[0].variants).toEqual(['Mercadona', 'MERCADONA 1234'])
    expect(mer[0].prefill).toMatchObject({ description: 'Mercadóna 55', amountCents: 1500, type: 'EXPENSE', recurringId: null, accountId: cuenta.id })

    // Un atajo que cubre las variantes: ya no salen aparte y el atajo va primero.
    await atajo(h, { name: 'Mercadona', merchant: 'Mercadona', categoryId: alim, keywords: ['mercadona'] })
    const mer2 = h['finanzas:tx.suggestGrouped']('merca')
    expect(mer2.map((x) => [x.kind, x.label, x.count])).toEqual([
      ['shortcut', 'Mercadona', 3],
      ['history', 'Mercado central', 1]
    ])
    expect(mer2[0].prefill.amountCents).toBeNull()

    // El texto que contiene la palabra clave también encuentra el atajo; los inactivos no salen.
    expect(h['finanzas:tx.suggestGrouped']('netflix diciembre').map((x) => x.label)).toEqual(['Netflix'])
    const a = h['finanzas:shortcuts.list']().find((x) => x.name === 'Netflix')!
    await h['finanzas:shortcuts.save']({ ...a, active: false })
    expect(h['finanzas:tx.suggestGrouped']('netf').map((x) => [x.kind, x.label])).toEqual([
      ['history', 'Netflix'],
      ['history', 'NETFLIX.COM 8829']
    ])

    // Como mucho 8; texto corto, nada.
    for (let i = 0; i < 12; i++) tx(s, { accountId: cuenta.id, amountCents: -100, description: `Tienda zeta ${String.fromCharCode(97 + i)}${String.fromCharCode(97 + i)}` })
    expect(h['finanzas:tx.suggestGrouped']('zeta')).toHaveLength(8)
    expect(h['finanzas:tx.suggestGrouped']('z')).toEqual([])
  })

  it('las devoluciones se proponen como REFUND con el importe en positivo', async () => {
    const { s, h, cuenta } = await app()
    tx(s, { accountId: cuenta.id, amountCents: 2500, type: 'REFUND', description: 'Devolución Zalando', categoryId: cat(s, 'Ropa') })
    const [d] = h['finanzas:tx.suggestGrouped']('zalando')
    expect(d.prefill).toMatchObject({ type: 'REFUND', amountCents: 2500 })
  })
})

describe('unificar nombres', () => {
  async function escenario() {
    const base = await app()
    const { s, h, cuenta, ahorro } = base
    const subs = cat(s, 'Suscripciones')
    const t1 = tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'NETFLIX.COM 8829', categoryId: subs, date: '2026-09-02' })
    const t2 = tx(s, { accountId: cuenta.id, amountCents: -1399, description: 'Pago tarjeta', merchant: 'NETFLIX INTERNATIONAL', categoryId: subs, date: '2026-10-02' })
    const t3 = tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'Netflix', merchant: 'Netflix', categoryId: subs, date: '2026-11-02' })
    const t4 = tx(s, { accountId: cuenta.id, amountCents: -500, description: 'Netflix regalo', categoryId: subs, date: '2026-11-03' })
    await h['finanzas:tx.setStatus']([t4.id], 'CANCELLED')
    transfer(s, cuenta.id, ahorro.id, 2000, '2026-11-04')
    escribir(s, () => s.db.run("UPDATE transactions SET description = 'Hucha netflix' WHERE transfer_id IS NOT NULL"))
    tx(s, { accountId: cuenta.id, amountCents: -4550, description: 'Mercadona', categoryId: cat(s, 'Alimentación') })
    const a = await atajo(h, { name: 'Netflix', merchant: 'Netflix', categoryId: subs, keywords: ['netflix'] })
    return { ...base, a, t1, t2, t3, t4 }
  }

  /** Todo lo de un movimiento menos el texto que unificar puede cambiar. */
  const sinTexto = (s: AppState) =>
    s.snap().transactions.map(({ description: _d, merchant: _m, updatedAt: _u, ...rest }) => rest)

  it('vista previa: coinciden por descripción o comercio; se omiten transferencias y los que ya están bien', async () => {
    const { h, a, t1, t2, t4 } = await escenario()
    const p = h['finanzas:shortcuts.unifyPreview'](a.id)
    expect(p.shortcutId).toBe(a.id)
    expect(p.rows.map((r) => r.txId)).toEqual([t4.id, t2.id, t1.id])
    expect(p.rows.find((r) => r.txId === t2.id)).toMatchObject({
      description: 'Pago tarjeta',
      merchant: 'NETFLIX INTERNATIONAL',
      newDescription: 'Netflix',
      newMerchant: 'Netflix',
      amountCents: -1399,
      date: '2026-10-02'
    })
    // t3 (ya estándar) y los dos apuntes de la transferencia
    expect(p.skipped).toBe(3)
    expect(() => h['finanzas:shortcuts.unifyPreview']('NO')).toThrow('El atajo ya no existe.')
  })

  it('aplicar cambia solo descripción y comercio, en una operación de la cola, sin tocar importes ni saldos', async () => {
    const { s, h, a, t1, t2, t4 } = await escenario()
    const saldos = JSON.stringify(allBalances(s.ctx()))
    const cuentas = JSON.stringify(h['finanzas:accounts.list']())
    const resto = sinTexto(s)
    const enqueue = vi.spyOn(s.core.queue, 'enqueue')
    const persist = vi.spyOn(s.db, 'commitOp')
    const res = await h['finanzas:shortcuts.unifyApply']({ shortcutId: a.id, txIds: [t1.id, t2.id, t2.id] })
    expect(res).toEqual({ updated: 2, skipped: 0 })
    expect(enqueue.mock.calls.map((c) => c[0])).toEqual(['finanzas:shortcuts.unifyApply'])
    expect(persist).toHaveBeenCalledTimes(1)
    const byId = new Map(s.snap().transactions.map((t) => [t.id, t]))
    expect([byId.get(t1.id), byId.get(t2.id)].map((t) => [t!.description, t!.merchant])).toEqual([
      ['Netflix', 'Netflix'],
      ['Netflix', 'Netflix']
    ])
    // t4 no se envió (Michael lo desmarcó): no cambia.
    expect(byId.get(t4.id)!.description).toBe('Netflix regalo')
    expect(sinTexto(s)).toEqual(resto)
    expect(JSON.stringify(allBalances(s.ctx()))).toBe(saldos)
    expect(JSON.stringify(h['finanzas:accounts.list']())).toBe(cuentas)
    // Auditoría: una por movimiento y una de resumen en el atajo.
    expect(s.db.all("SELECT entity_id, before_json, after_json FROM audit_log WHERE entity = 'transactions' AND action = 'unify' ORDER BY id")).toEqual([
      { entity_id: t1.id, before_json: JSON.stringify({ description: 'NETFLIX.COM 8829', merchant: null }), after_json: JSON.stringify({ description: 'Netflix', merchant: 'Netflix' }) },
      { entity_id: t2.id, before_json: JSON.stringify({ description: 'Pago tarjeta', merchant: 'NETFLIX INTERNATIONAL' }), after_json: JSON.stringify({ description: 'Netflix', merchant: 'Netflix' }) }
    ])
    expect(n(s.db, "SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'fin_shortcuts' AND action = 'unify'")).toBe(1)
    // Y la vista previa ya no los propone.
    expect(h['finanzas:shortcuts.unifyPreview'](a.id).rows.map((r) => r.txId)).toEqual([t4.id])
  })

  it('los que dejan de coincidir entre la vista previa y la aplicación (o no existen) no se tocan', async () => {
    const { s, h, a, t1, t2 } = await escenario()
    const p = h['finanzas:shortcuts.unifyPreview'](a.id)
    // Entre medias, t1 cambia de nombre y ya no lleva la palabra clave.
    await h['finanzas:tx.save']({ ...s.snap().transactions.find((t) => t.id === t1.id)!, description: 'Cine' })
    const transferencia = s.snap().transactions.find((t) => t.transferId)!.id
    const res = await h['finanzas:shortcuts.unifyApply']({ shortcutId: a.id, txIds: [...p.rows.map((r) => r.txId), 'TX99999', transferencia] })
    expect(res).toEqual({ updated: 2, skipped: 3 })
    const byId = new Map(s.snap().transactions.map((t) => [t.id, t]))
    expect(byId.get(t1.id)!.description).toBe('Cine')
    expect(byId.get(t2.id)!.description).toBe('Netflix')
    expect(byId.get(transferencia)!.description).toBe('Hucha netflix')
    // Nada que aplicar: no escribe auditoría de resumen.
    const antes = n(s.db, 'SELECT COUNT(*) AS n FROM audit_log')
    expect(await h['finanzas:shortcuts.unifyApply']({ shortcutId: a.id, txIds: [] })).toEqual({ updated: 0, skipped: 0 })
    expect(n(s.db, 'SELECT COUNT(*) AS n FROM audit_log')).toBe(antes)
    await expect(h['finanzas:shortcuts.unifyApply']({ shortcutId: 'NO', txIds: [t2.id] })).rejects.toThrow('El atajo ya no existe.')
  })

  it('sin comercio en el atajo se conserva el del movimiento', async () => {
    const { s, h, t2 } = await escenario()
    const b = await atajo(h, { name: 'Pago Netflix', keywords: ['netflix international'] })
    const p = h['finanzas:shortcuts.unifyPreview'](b.id)
    expect(p.rows).toEqual([expect.objectContaining({ txId: t2.id, newDescription: 'Pago Netflix', newMerchant: 'NETFLIX INTERNATIONAL' })])
    await h['finanzas:shortcuts.unifyApply']({ shortcutId: b.id, txIds: [t2.id] })
    expect(s.snap().transactions.find((t) => t.id === t2.id)).toMatchObject({ description: 'Pago Netflix', merchant: 'NETFLIX INTERNATIONAL' })
  })
})

describe('exportaciones y restaurado con atajos', () => {
  async function conAtajos() {
    const base = await app()
    const { s, h, cuenta } = base
    tx(s, { accountId: cuenta.id, amountCents: -1299, description: 'Netflix', categoryId: cat(s, 'Suscripciones') })
    await atajo(h, { name: 'Netflix', merchant: 'Netflix', categoryId: cat(s, 'Suscripciones'), accountId: cuenta.id, amountCents: 1299, keywords: ['netflix', 'Nétflix.com'] })
    await atajo(h, { name: 'Nómina', type: 'INCOME', categoryId: cat(s, 'Nómina'), keywords: ['nomina'], active: false })
    return base
  }

  it('el JSON lleva fin_shortcuts y fin_shortcut_keywords y restaurarlo los recupera', async () => {
    const { s, h } = await conAtajos()
    const o = exportJsonObject(s)
    expect(o.schemaVersion).toBe(2)
    expect(o.tables.fin_shortcuts).toHaveLength(2)
    expect(o.tables.fin_shortcut_keywords).toHaveLength(3)
    const lista = h['finanzas:shortcuts.list']()

    const b = await memoryApp('2026-11-25')
    const hb = createAppHandlers(b.core, noDialogs, '0.0.0')
    await atajo(hb, { name: 'Sobra', keywords: ['sobra'] })
    escribir(b, () => restoreFromJson(b, JSON.parse(JSON.stringify(o))))
    expect(hb['finanzas:shortcuts.list']()).toEqual(lista)
    const { exportedAt: _a, ...uno } = o
    const { exportedAt: _b, ...dos } = exportJsonObject(b)
    expect(dos).toEqual(uno)
    expect(b.db.all('PRAGMA foreign_key_check')).toEqual([])
  })

  it('un JSON de antes de F7 (sin atajos) se sigue restaurando y deja los atajos vacíos', async () => {
    const { s } = await conAtajos()
    const o = JSON.parse(JSON.stringify(exportJsonObject(s)))
    o.schemaVersion = 1
    delete o.tables.fin_shortcuts
    delete o.tables.fin_shortcut_keywords
    const b = await conAtajos()
    escribir(b.s, () => restoreFromJson(b.s, o))
    expect(b.h['finanzas:shortcuts.list']()).toEqual([])
    expect(b.s.snap().transactions).toHaveLength(1)
    // Y se pueden crear atajos nuevos sin chocar de id.
    expect((await atajo(b.h, { name: 'Nuevo', keywords: ['nuevo'] })).id).toBe('ATJ001')
  })

  it('Excel y CSV llevan una hoja y un archivo por tabla de atajos', async () => {
    const { s } = await conAtajos()
    const dir = tmpDir()
    const file = path.join(dir, 'f.xlsx')
    await exportXlsx(s, file)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(file)
    const atajos = wb.getWorksheet('Atajos')!
    expect(atajos.getRow(1).values).toEqual(expect.arrayContaining(['id', 'name', 'amount_eur', 'recurring_id']))
    expect(atajos.rowCount).toBe(3)
    expect(wb.getWorksheet('Palabras clave')!.rowCount).toBe(4)
    const files = exportCsv(s, path.join(dir, 'csv')).map((f) => path.basename(f))
    expect(files).toEqual(expect.arrayContaining(['movimientos.csv', 'atajos.csv', 'palabras-clave.csv']))
    const csv = fs.readFileSync(path.join(dir, 'csv', 'atajos.csv'), 'utf8')
    expect(csv).toContain('12,99')
  })
})

describe('mover categorías y fusionar subcategorías arrastra los atajos', () => {
  it('borrar una categoría pasándola a otra mueve sus atajos (sin subcategoría)', async () => {
    const { s, h, cuenta } = await app()
    const ropa = cat(s, 'Ropa')
    const otros = cat(s, 'Otros gastos')
    escribir(s, () => s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB901', ?, 'Zapatos')", [ropa]))
    tx(s, { accountId: cuenta.id, amountCents: -3000, description: 'Zapatería', categoryId: ropa })
    await atajo(h, { name: 'Zapatería', keywords: ['zapateria'], categoryId: ropa, subcategoryId: 'SUB901' })
    await atajo(h, { name: 'Ajeno', keywords: ['ajeno'], categoryId: cat(s, 'Libros') })
    await h['finanzas:categories.delete'](ropa, otros)
    const l = h['finanzas:shortcuts.list']()
    expect(l.find((x) => x.name === 'Zapatería')).toMatchObject({ categoryId: otros, subcategoryId: null })
    expect(l.find((x) => x.name === 'Ajeno')).toMatchObject({ categoryId: cat(s, 'Libros') })
  })

  it('fusionar subcategorías pasa los atajos a la de destino (y a su categoría)', async () => {
    const { s, h } = await app()
    const gym = cat(s, 'Gimnasio')
    const alim = cat(s, 'Alimentación')
    escribir(s, () => {
      s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB910', ?, 'Cuota Gimasio')", [alim])
      s.db.run("INSERT INTO subcategories (id, category_id, name) VALUES ('SUB911', ?, 'Cuota gimnasio')", [gym])
    })
    await atajo(h, { name: 'Gimnasio', keywords: ['gym'], categoryId: alim, subcategoryId: 'SUB910' })
    await h['finanzas:subcategories.merge']('SUB910', 'SUB911')
    expect(h['finanzas:shortcuts.list']()[0]).toMatchObject({ categoryId: gym, subcategoryId: 'SUB911' })
  })
})
