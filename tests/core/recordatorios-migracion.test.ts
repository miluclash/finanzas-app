// Migración del núcleo 1005 (core_reminders y core_reminder_events) sobre una base vacía, sobre una base
// de la versión anterior (núcleo hasta 1004) con datos y al restaurar una copia de antes de F8. Además:
// restricciones SQL, almacén (por la cola, con auditoría sin el texto) y la comprobación de Finanzas.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { APP_MODULES } from '../../src/main/app'
import { restoreBackup } from '../../src/main/core/backup'
import { CORE_MIGRATIONS, INITIAL_REMINDERS } from '../../src/main/core/coreMigrations'
import { createCoreContext, initCore } from '../../src/main/core/context'
import { Db } from '../../src/main/core/db'
import { UserError } from '../../src/main/core/errors'
import { createRegistry, defineModule } from '../../src/main/core/registry'
import { applyAction, listReminders, recordSent, recordSkip, reminderHistory } from '../../src/main/core/reminders/store'
import { saveRecurring } from '../../src/main/modules/finanzas/planning'
import { AppState } from '../../src/main/modules/finanzas/state'
import { saveAccount } from '../../src/main/modules/finanzas/catalog'
import { saveTransfer } from '../../src/main/modules/finanzas/transactions'
import { entrenoApp, escribir } from '../entreno/helpers'

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzas-f8-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const now = '2026-12-01T10:00:00.000Z'
const NUEVAS = ['core_reminder_events', 'core_reminders']
const tablas = (db: Db) =>
  db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => r.name)
const versiones = (db: Db) => db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version').map((r) => r.version)

function volcado(db: Db): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {}
  for (const t of tablas(db)) if (t !== 'schema_migrations' && !NUEVAS.includes(t)) out[t] = db.all(`SELECT * FROM "${t}" ORDER BY rowid`)
  return out
}

/** Base tal como la dejaba F7/1.0.1 (núcleo hasta la 1004), con datos de los tres dueños. */
async function baseF7(file: string): Promise<void> {
  const previas = CORE_MIGRATIONS.filter((m) => m.version <= 1004)
  const ctx = createCoreContext(await Db.open(file), { dbPath: file, backupsDir: null }, createRegistry(APP_MODULES, previas))
  initCore(ctx)
  const db = ctx.db
  escribir(ctx, () => {
    db.run("INSERT INTO accounts (id, name, type, opening_balance_cents, opening_date, created_at, updated_at) VALUES ('acc-ficticia', 'Cuenta ficticia', 'CHECKING', 1000, '2026-01-01', ?, ?)", [now, now])
    db.run("INSERT INTO trn_exercises (title, created_at, updated_at) VALUES ('Press ficticio', ?, ?)", [now, now])
    db.run("INSERT INTO core_settings (key, value, updated_at) VALUES ('ai.think', 'true', ?)", [now])
  })
  expect(versiones(db)).toContain(1004)
  expect(versiones(db)).not.toContain(1005)
  db.close()
}

describe('migración del núcleo 1005', () => {
  it('base vacía: crea las tablas con los tres recordatorios iniciales y sin eventos', async () => {
    const { ctx, db } = await entrenoApp()
    expect(versiones(db)).toContain(1005)
    for (const t of NUEVAS) expect(tablas(db)).toContain(t)
    const lista = listReminders(db)
    expect(lista.map((r) => [r.id, r.title, r.message, r.schedule, r.hour, r.minute, r.check, r.active])).toEqual([
      ['rec-transferencia', 'Transferencia a Inversiones', 'Recuerda hacer la transferencia del salario a Inversiones', { kind: 'MONTHLY', fromDay: 8 }, 10, 0, null, true],
      ['rec-plan-inversion', 'Plan de inversión', 'Recuerda revisar y crear el plan de inversión del mes', { kind: 'MONTHLY', fromDay: 15 }, 10, 0, null, true],
      ['rec-verificacion', 'Verificación semanal', 'Recuerda hacer la verificación de saldos de las cuentas de Finanzas', { kind: 'WEEKLY', weekday: 7 }, 18, 0, null, true]
    ])
    expect(INITIAL_REMINDERS).toHaveLength(3)
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM core_reminder_events')!.n).toBe(0)
    expect(reminderHistory(ctx.db)).toEqual([])
  })

  it('sobre una base de la versión anterior con datos: copia antes de migrar, añade las tablas y no toca nada más', async () => {
    const dir = tmpDir()
    const file = path.join(dir, 'finanzas.sqlite')
    const backups = path.join(dir, 'backups')
    await baseF7(file)
    const vieja = await Db.open(file)
    const antes = volcado(vieja)
    expect(antes.accounts).toHaveLength(1)
    expect(antes.core_settings).toHaveLength(1)
    vieja.close()

    const app = await entrenoApp({ dbPath: file, backupsDir: backups })
    const copias = fs.readdirSync(backups).filter((f) => f.endsWith('-antes-de-migrar.sqlite'))
    expect(copias).toHaveLength(1)
    expect(versiones(app.db)).toContain(1005)
    expect(volcado(app.db)).toEqual(antes)
    expect(listReminders(app.db)).toHaveLength(3)
    const copia = await Db.open(path.join(backups, copias[0]))
    expect(tablas(copia).filter((t) => NUEVAS.includes(t))).toEqual([])
    copia.close()

    // Lo guardado sigue al volver a abrir, sin migrar ni copiar otra vez ni duplicar los iniciales.
    await app.h['core:recordatorios.save']({ title: 'Otro', message: 'Texto', schedule: { kind: 'WEEKLY', weekday: 1 }, hour: 9, minute: 30, check: null, active: false })
    app.db.close()
    const again = await entrenoApp({ dbPath: file, backupsDir: backups })
    expect(fs.readdirSync(backups).filter((f) => f.endsWith('-antes-de-migrar.sqlite'))).toHaveLength(1)
    expect(listReminders(again.db).map((r) => r.title)).toEqual(['Transferencia a Inversiones', 'Plan de inversión', 'Verificación semanal', 'Otro'])
    again.db.close()
  })

  it('restaurar una copia de antes de F8 la deja al día con los recordatorios iniciales', async () => {
    const dir = tmpDir()
    const file = path.join(dir, 'f7.sqlite')
    await baseF7(file)
    const app = await entrenoApp({ dbPath: path.join(dir, 'actual.sqlite'), backupsDir: path.join(dir, 'backups') })
    await app.h['core:recordatorios.delete']('rec-plan-inversion')
    expect(listReminders(app.db)).toHaveLength(2)
    await restoreBackup(app.ctx, file)
    expect(versiones(app.ctx.db)).toContain(1005)
    expect(listReminders(app.ctx.db)).toHaveLength(3)
    app.ctx.db.close()
  })

  it('restricciones SQL: tipo y campos coherentes, periodo con formato, único por periodo y borrado en cascada', async () => {
    const { ctx, db } = await entrenoApp()
    const falla = (sql: string, params: unknown[] = []) => expect(() => escribir(ctx, () => db.run(sql, params as never))).toThrow()
    const ins = 'INSERT INTO core_reminders (id, title, message, kind, from_day, weekday, hour, minute, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    falla(ins, ['x', 'T', 'M', 'MONTHLY', null, 3, 10, 0, now, now])
    falla(ins, ['x', 'T', 'M', 'WEEKLY', 8, null, 10, 0, now, now])
    falla(ins, ['x', 'T', 'M', 'MONTHLY', 29, null, 10, 0, now, now])
    falla(ins, ['x', 'T', 'M', 'MONTHLY', 8, null, 24, 0, now, now])
    falla(ins, ['x', ' ', 'M', 'MONTHLY', 8, null, 10, 0, now, now])
    falla(ins, ['x', 'T', 'M', 'DAILY', 8, null, 10, 0, now, now])
    falla("INSERT INTO core_reminders (id, title, message, kind, from_day, hour, minute, check_provider, created_at, updated_at) VALUES ('y', 'T', 'M', 'MONTHLY', 8, 10, 0, 'finanzas.x', ?, ?)", [now, now])
    const ev = "INSERT INTO core_reminder_events (id, reminder_id, period_key, state, snooze_until, updated_at) VALUES (?, 'rec-transferencia', ?, ?, ?, ?)"
    falla(ev, ['e1', '2026-12-01', 'SENT', null, now])
    falla(ev, ['e1', '2026-12', 'PENDIENTE', null, now])
    falla(ev, ['e1', '2026-12', 'SNOOZED', null, now])
    falla("INSERT INTO core_reminder_events (id, reminder_id, period_key, state, updated_at) VALUES ('e9', 'no-existe', '2026-12', 'SENT', ?)", [now])
    escribir(ctx, () => db.run(ev, ['e1', '2026-12', 'SENT', null, now]))
    escribir(ctx, () => db.run(ev, ['e2', '2026-W51', 'SNOOZED', '2026-12-15', now]))
    falla(ev, ['e3', '2026-12', 'SENT', null, now])
    escribir(ctx, () => db.run("DELETE FROM core_reminders WHERE id = 'rec-transferencia'"))
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM core_reminder_events')!.n).toBe(0)
  })
})

describe('almacén de recordatorios', () => {
  it('alta, edición y borrado por la cola, con auditoría sin el texto del mensaje', async () => {
    const { ctx, db, h } = await entrenoApp()
    const spy = vi.spyOn(ctx.queue, 'enqueue')
    const r = await h['core:recordatorios.save']({ title: 'Seguro', message: 'TEXTO-SECRETO', schedule: { kind: 'MONTHLY', fromDay: 3 }, hour: 9, minute: 15, check: null, active: true })
    await h['core:recordatorios.save']({ ...r, id: r.id, title: 'Seguro del coche', message: 'OTRO-TEXTO' })
    await recordSent(ctx, { eventId: 'ev-1', reminderId: r.id, periodKey: '2026-12', date: '2026-12-03', messageId: 5 })
    await h['core:recordatorios.delete'](r.id)
    expect(spy.mock.calls.map((c) => c[0])).toEqual([
      'core:recordatorios.create',
      'core:recordatorios.update',
      'core:recordatorios.enviado',
      'core:recordatorios.delete'
    ])
    // El borrado se lleva también sus eventos.
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM core_reminder_events WHERE id = 'ev-1'")!.n).toBe(0)
    const filas = db.all<{ entity: string; action: string; summary: string; before_json: string | null; after_json: string | null }>(
      "SELECT entity, action, summary, before_json, after_json FROM audit_log WHERE entity LIKE 'core_reminder%' ORDER BY id"
    )
    expect(filas.map((f) => [f.entity, f.action])).toEqual([
      ['core_reminders', 'create'],
      ['core_reminders', 'update'],
      ['core_reminder_events', 'send'],
      ['core_reminders', 'delete']
    ])
    expect(JSON.stringify(filas)).not.toMatch(/TEXTO/)
  })

  it('validación: Zod, comprobación desconocida o sin opción, y edición de uno que no existe', async () => {
    const { h } = await entrenoApp()
    const base = { title: 'X', message: 'Y', schedule: { kind: 'MONTHLY' as const, fromDay: 8 }, hour: 10, minute: 0, check: null, active: true }
    await expect(h['core:recordatorios.save']({ ...base, title: ' ' })).rejects.toBeInstanceOf(UserError)
    await expect(h['core:recordatorios.save']({ ...base, schedule: { kind: 'MONTHLY', fromDay: 31 } })).rejects.toBeInstanceOf(UserError)
    await expect(h['core:recordatorios.save']({ ...base, check: { provider: 'finanzas.noExiste', params: { ruleId: 'a' } } })).rejects.toThrow('Esa comprobación ya no existe.')
    await expect(h['core:recordatorios.save']({ ...base, check: { provider: 'finanzas.recurrenteCubierta', params: {} } })).rejects.toBeInstanceOf(UserError)
    await expect(h['core:recordatorios.save']({ ...base, id: 'no-existe' })).rejects.toThrow('Ese recordatorio ya no existe.')
  })

  it('historial: título actual, del más nuevo al más antiguo; botones y salto', async () => {
    const { ctx, h } = await entrenoApp()
    const ts = (s: string) => () => s
    await recordSent(ctx, { eventId: 'ev-a', reminderId: 'rec-transferencia', periodKey: '2026-12', date: '2026-12-08', messageId: 1 }, ts('2026-12-08T09:00:00Z'))
    await recordSkip(ctx, 'rec-verificacion', '2026-W51', ts('2026-12-08T10:00:00Z'))
    const t = listReminders(ctx.db).find((r) => r.id === 'rec-transferencia')!
    await h['core:recordatorios.save']({ ...t, title: 'Traspaso' })
    const hist = h['core:recordatorios.history']()
    expect(hist.map((x) => [x.eventId === 'ev-a' ? 'ev-a' : 'otro', x.title, x.state, x.sendCount])).toEqual([
      ['otro', 'Verificación semanal', 'SKIPPED', 0],
      ['ev-a', 'Traspaso', 'SENT', 1]
    ])
    expect((await applyAction(ctx, 'ev-a', 'SNOOZE', '2026-12-08')).kind).toBe('applied')
    expect(h['core:recordatorios.history']()[0]).toMatchObject({ eventId: 'ev-a', state: 'SNOOZED' })
    expect((await applyAction(ctx, 'ev-a', 'DONE', '2026-12-09')).kind).toBe('applied')
    // Ya hecho: otro botón no lo reabre.
    expect((await applyAction(ctx, 'ev-a', 'READ', '2026-12-09')).kind).toBe('final')
    expect((await applyAction(ctx, 'no-existe', 'DONE', '2026-12-09')).kind).toBe('missing')
    // Un envío que llega después de «Hecho» no lo reabre.
    const e = await recordSent(ctx, { eventId: 'ev-a', reminderId: 'rec-transferencia', periodKey: '2026-12', date: '2026-12-10', messageId: 2 })
    expect(e).toMatchObject({ state: 'DONE', sendCount: 2, telegramMessageId: 2 })
  })
})

describe('comprobaciones de recordatorios en el registro', () => {
  const modulo = (checks: unknown) =>
    defineModule({ id: 'entreno', name: 'Prueba', migrations: [], ipc: () => ({}), metrics: [], aiTools: [], reminderChecks: checks as never })
  const ok = { id: 'entreno.algo', label: 'Algo', param: 'x', choices: () => [], isCovered: () => false }

  it('valida id <módulo>.<nombre>, prefijo, únicos y funciones', () => {
    expect(createRegistry([modulo([ok])]).reminderCheck('entreno.algo')).toBe(ok)
    expect(() => createRegistry([modulo([{ ...ok, id: 'finanzas.algo' }])])).toThrow(/tiene que empezar por «entreno.»/)
    expect(() => createRegistry([modulo([{ ...ok, id: 'algo' }])])).toThrow(/<módulo>.<nombre>/)
    expect(() => createRegistry([modulo([ok, ok])])).toThrow(/repetida/)
    expect(() => createRegistry([modulo([{ ...ok, isCovered: undefined }])])).toThrow(/choices e isCovered/)
    expect(() => createRegistry([modulo([{ ...ok, label: '' }])])).toThrow(/etiqueta/)
  })

  it('la app registra finanzas.recurrenteCubierta', async () => {
    const { h } = await entrenoApp()
    expect(h['core:recordatorios.checks']()).toEqual([
      { provider: 'finanzas.recurrenteCubierta', label: 'No avisar si esta transferencia ya está apuntada', param: 'ruleId', choices: [] }
    ])
  })
})

describe('finanzas.recurrenteCubierta', () => {
  it('opciones = reglas de transferencia activas; cubierta = la ocurrencia del mes tiene movimiento emparejado', async () => {
    const { ctx, h } = await entrenoApp()
    const s = AppState.for(ctx)
    s.todayOverride = '2026-12-14'
    const cuenta = escribir(ctx, () =>
      saveAccount(s, { name: 'Principal', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: true })
    )
    const inv = escribir(ctx, () =>
      saveAccount(s, { name: 'Inversiones', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: false })
    )
    const regla = escribir(ctx, () =>
      saveRecurring(s, { concept: 'Salario a inversión', kind: 'TRANSFER', amountCents: 30000, frequency: 'MONTHLY', startDate: '2026-10-09', accountId: cuenta.id, toAccountId: inv.id })
    )
    escribir(ctx, () =>
      saveRecurring(s, { concept: 'Gimnasio', kind: 'EXPENSE', amountCents: 3000, frequency: 'MONTHLY', startDate: '2026-10-01', accountId: cuenta.id, categoryId: s.snap().categories[0].id })
    )
    escribir(ctx, () =>
      saveRecurring(s, { concept: 'Vieja', kind: 'TRANSFER', amountCents: 100, frequency: 'MONTHLY', startDate: '2026-10-01', accountId: cuenta.id, toAccountId: inv.id, active: false })
    )
    const opciones = h['core:recordatorios.checks']()[0].choices
    expect(opciones).toEqual([{ value: regla.id, label: 'Salario a inversión (Principal → Inversiones)' }])

    const def = ctx.registry.reminderCheck('finanzas.recurrenteCubierta')!
    const dic = { from: '2026-12-01', to: '2026-12-31' }
    expect(def.isCovered(ctx, { ruleId: regla.id }, dic)).toBe(false)
    expect(def.isCovered(ctx, { ruleId: 'no-existe' }, dic)).toBe(false)
    escribir(ctx, () => saveTransfer(s, { date: '2026-12-09', fromAccountId: cuenta.id, toAccountId: inv.id, amountCents: 30000, description: 'Traspaso' }))
    expect(def.isCovered(ctx, { ruleId: regla.id }, dic)).toBe(true)
    // Una semana sin fecha prevista de la regla ni movimiento emparejado no está cubierta.
    expect(def.isCovered(ctx, { ruleId: regla.id }, { from: '2026-12-14', to: '2026-12-20' })).toBe(false)
    // Regla anclada el día 28 y transferencia hecha el 9: el movimiento (emparejado con la fecha prevista
    // del 28 de noviembre, dentro del margen) cae en diciembre, así que diciembre cuenta como cubierto.
    const tarde = escribir(ctx, () =>
      saveRecurring(s, { concept: 'Anclada el 28', kind: 'TRANSFER', amountCents: 50000, frequency: 'MONTHLY', startDate: '2026-10-28', accountId: cuenta.id, toAccountId: inv.id })
    )
    expect(def.isCovered(ctx, { ruleId: tarde.id }, dic)).toBe(false)
    escribir(ctx, () => saveTransfer(s, { date: '2026-12-08', fromAccountId: cuenta.id, toAccountId: inv.id, amountCents: 50000, description: 'Traspaso' }))
    expect(def.isCovered(ctx, { ruleId: tarde.id }, dic)).toBe(true)
    // Y se puede elegir en un recordatorio.
    const t = listReminders(ctx.db)[0]
    const guardado = await h['core:recordatorios.save']({ ...t, check: { provider: 'finanzas.recurrenteCubierta', params: { ruleId: regla.id } } })
    expect(guardado.check).toEqual({ provider: 'finanzas.recurrenteCubierta', params: { ruleId: regla.id } })
  })
})
