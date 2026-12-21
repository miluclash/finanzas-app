// Huecos de F8 (cierre): `.env` sin filtrar el valor en errores, almacén (eventos únicos por periodo,
// estados finales, auditoría sin el texto), comprobación de Finanzas de solo lectura y esperas crecientes
// del programador tras fallos. Todo con datos inventados y sin red.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEnvVar, writeEnvVar } from '../../src/main/core/envFile'
import { memoryTokenStore } from '../../src/main/core/reminders/bot'
import { RemindersService } from '../../src/main/core/reminders/service'
import { applyAction, findEvent, listReminders, prepareEvent, recordSent, recordSkip } from '../../src/main/core/reminders/store'
import { saveAccount } from '../../src/main/modules/finanzas/catalog'
import { saveRecurring } from '../../src/main/modules/finanzas/planning'
import { AppState } from '../../src/main/modules/finanzas/state'
import { entrenoApp, escribir } from '../entreno/helpers'

// Token inventado construido al ejecutar (nada con forma de token real en el repo).
const TOKEN = ['100000009', 'z'.repeat(31) + 'Hole'].join(':')
const CHAT = 5550009

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const method = url.split('/').pop()!
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      const result = method === 'getMe' ? { id: 1, is_bot: true, username: 'mi_bot' } : method === 'sendMessage' ? { message_id: 7, chat: { id: body.chat_id } } : method === 'getUpdates' ? [] : true
      return new Response(JSON.stringify({ ok: true, result }), { status: 200 })
    })
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('.env: errores sin el valor', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzas-env2-'))
    dirs.push(d)
    return d
  }

  it('valor con salto de línea o clave mala: el error no contiene el valor', () => {
    const f = path.join(tmp(), '.env')
    for (const [k, v] of [['OK', `${TOKEN}\nOTRA=1`], ['mala clave', TOKEN]] as const) {
      let msg = ''
      try {
        writeEnvVar(f, k, v)
      } catch (e) {
        msg = (e as Error).message
      }
      expect(msg).not.toBe('')
      expect(msg).not.toContain(TOKEN)
    }
    expect(fs.existsSync(f)).toBe(false)
  })

  it('fallo al guardar (la ruta es una carpeta): error en español sin el valor y sin temporales', () => {
    const d = tmp()
    const f = path.join(d, '.env')
    fs.mkdirSync(f)
    let msg = ''
    try {
      writeEnvVar(f, 'TELEGRAM_BOT_TOKEN', TOKEN)
    } catch (e) {
      msg = (e as Error).message
    }
    expect(msg).toMatch(/No se ha podido/)
    expect(msg).not.toContain(TOKEN)
    expect(fs.readdirSync(d)).toEqual(['.env'])
  })

  it('crea la carpeta si falta, deja las otras claves y una clave similar no se confunde', () => {
    const f = path.join(tmp(), 'sub', '.env')
    writeEnvVar(f, 'TOKEN_X', 'a')
    writeEnvVar(f, 'TOKEN', 'b')
    expect(readEnvVar(f, 'TOKEN_X')).toBe('a')
    expect(readEnvVar(f, 'TOKEN')).toBe('b')
    writeEnvVar(f, 'TOKEN', null)
    expect(readEnvVar(f, 'TOKEN_X')).toBe('a')
    expect(readEnvVar(f, 'TOKEN')).toBeNull()
  })
})

describe('almacén: eventos', () => {
  it('prepareEvent es idempotente por recordatorio+periodo; recordatorio inexistente: null; UNIQUE en SQL', async () => {
    const { ctx, db } = await entrenoApp()
    const a = await prepareEvent(ctx, 'rec-transferencia', '2026-12')
    const b = await prepareEvent(ctx, 'rec-transferencia', '2026-12')
    expect(a).toBeTruthy()
    expect(b).toBe(a)
    expect(await prepareEvent(ctx, 'no-existe', '2026-12')).toBeNull()
    expect(db.all('SELECT id FROM core_reminder_events')).toHaveLength(1)
    expect(() => escribir(ctx, () => db.run("INSERT INTO core_reminder_events (id, reminder_id, period_key, state, send_count, updated_at) VALUES ('dup', 'rec-transferencia', '2026-12', 'SENT', 0, 'x')"))).toThrow()
  })

  it('un evento DONE o SKIPPED no cambia con botones, saltos ni envíos tardíos', async () => {
    const { ctx, db } = await entrenoApp()
    const id = (await prepareEvent(ctx, 'rec-transferencia', '2026-12'))!
    expect((await applyAction(ctx, id, 'DONE', '2026-12-09')).kind).toBe('applied')
    expect((await applyAction(ctx, id, 'SNOOZE', '2026-12-09')).kind).toBe('final')
    expect((await applyAction(ctx, 'inexistente', 'READ', '2026-12-09')).kind).toBe('missing')
    await recordSkip(ctx, 'rec-transferencia', '2026-12')
    await recordSent(ctx, { eventId: id, reminderId: 'rec-transferencia', periodKey: '2026-12', date: '2026-12-09', messageId: 5 })
    expect(findEvent(db, 'rec-transferencia', '2026-12')).toMatchObject({ state: 'DONE', sendCount: 1 })
    // Salto sobre un periodo nuevo: crea SKIPPED sin envíos; repetirlo no cambia nada.
    await recordSkip(ctx, 'rec-transferencia', '2027-01')
    await recordSkip(ctx, 'rec-transferencia', '2027-01')
    expect(findEvent(db, 'rec-transferencia', '2027-01')).toMatchObject({ state: 'SKIPPED', sendCount: 0 })
    expect(db.all("SELECT 1 FROM core_reminder_events WHERE period_key = '2027-01'")).toHaveLength(1)
  })

  it('la auditoría de eventos y recordatorios nunca contiene el texto del mensaje', async () => {
    const { ctx, db, h } = await entrenoApp()
    const [r] = listReminders(db)
    const secreto = 'Texto muy particular del mensaje 123'
    await h['core:recordatorios.save']({ ...r, message: secreto })
    const id = (await prepareEvent(ctx, r.id, '2026-12'))!
    await recordSent(ctx, { eventId: id, reminderId: r.id, periodKey: '2026-12', date: '2026-12-08', messageId: 9 })
    await applyAction(ctx, id, 'READ', '2026-12-08')
    const filas = db.all<Record<string, unknown>>("SELECT * FROM audit_log WHERE entity IN ('core_reminders', 'core_reminder_events')")
    expect(filas.length).toBeGreaterThan(0)
    expect(JSON.stringify(filas)).not.toContain(secreto)
  })
})

describe('finanzas.recurrenteCubierta es de solo lectura', () => {
  it('no cambia ninguna tabla ni toca la cola de escritura', async () => {
    const { ctx, db } = await entrenoApp()
    const s = AppState.for(ctx)
    s.todayOverride = '2026-12-14'
    const c1 = escribir(ctx, () => saveAccount(s, { name: 'A', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: true }))
    const c2 = escribir(ctx, () => saveAccount(s, { name: 'B', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: false }))
    const regla = escribir(ctx, () => saveRecurring(s, { concept: 'T', kind: 'TRANSFER', amountCents: 100, frequency: 'MONTHLY', startDate: '2026-10-09', accountId: c1.id, toAccountId: c2.id }))
    const tablas = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name)
    const foto = () => JSON.stringify(tablas.map((t) => db.all(`SELECT * FROM "${t}"`)))
    const antes = foto()
    const enqueue = vi.spyOn(ctx.queue, 'enqueue')
    const runNow = vi.spyOn(ctx.queue, 'runNow')
    const def = ctx.registry.reminderCheck('finanzas.recurrenteCubierta')!
    def.isCovered(ctx, { ruleId: regla.id }, { from: '2026-12-01', to: '2026-12-31' })
    def.isCovered(ctx, { ruleId: 'no-existe' }, { from: '2026-12-01', to: '2026-12-31' })
    def.isCovered(ctx, {}, { from: '2026-12-01', to: '2026-12-31' })
    def.choices(ctx)
    expect(enqueue).not.toHaveBeenCalled()
    expect(runNow).not.toHaveBeenCalled()
    expect(foto()).toBe(antes)
  })

  it('una regla desactivada no cubre (se avisa igual)', async () => {
    const { ctx } = await entrenoApp()
    const s = AppState.for(ctx)
    s.todayOverride = '2026-12-14'
    const c1 = escribir(ctx, () => saveAccount(s, { name: 'A', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: true }))
    const c2 = escribir(ctx, () => saveAccount(s, { name: 'B', type: 'CHECKING', openingBalanceCents: 0, openingDate: '2026-06-01', active: true, includeNetWorth: true, includeLiquidity: false }))
    const regla = escribir(ctx, () => saveRecurring(s, { concept: 'T', kind: 'TRANSFER', amountCents: 100, frequency: 'MONTHLY', startDate: '2026-10-09', accountId: c1.id, toAccountId: c2.id, active: false }))
    expect(ctx.registry.reminderCheck('finanzas.recurrenteCubierta')!.isCovered(ctx, { ruleId: regla.id }, { from: '2026-12-01', to: '2026-12-31' })).toBe(false)
  })
})

describe('programador: esperas crecientes tras fallos', () => {
  it('15, 30 y 60 minutos entre intentos y sin duplicar al recuperarse', async () => {
    const app = await entrenoApp()
    escribir(app.ctx, () => app.db.run('UPDATE core_reminders SET created_at = ?', [new Date(2026, 11, 7, 0, 0).toISOString()]))
    let real = new Date(2026, 11, 7, 12, 0).getTime()
    let fecha = new Date(2026, 11, 7, 12, 0)
    const svc = new RemindersService(app.ctx, { tokens: memoryTokenStore(), now: () => fecha, realNow: () => new Date(real) })
    await svc.handlers()['telegram.setToken'](TOKEN)
    const st = await svc.handlers()['telegram.linkStart']()
    await svc.bot.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: CHAT, type: 'private' }, text: `/start ${st.linking!.code}` } })
    await svc.evaluate()
    real = new Date(2026, 11, 8, 10, 0).getTime()
    fecha = new Date(2026, 11, 8, 10, 0)
    const fetchMock = vi.mocked(fetch)
    const envios = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/sendMessage')).length
    const base = envios()
    const buenaImpl = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (u, i) => {
      if (String(u).endsWith('/sendMessage')) throw new TypeError('fetch failed')
      return buenaImpl(u, i)
    })
    const pasar = async (min: number) => {
      real += min * 60_000
      fecha = new Date(fecha.getTime() + min * 60_000)
      await svc.evaluate()
    }
    // Hay envíos del día 8 (transferencia): se cuenta cuántos intentos hace cada vuelta.
    await svc.evaluate()
    const t0 = envios() - base
    expect(t0).toBe(1)
    await pasar(14)
    expect(envios() - base).toBe(1) // aún espera 15 min
    await pasar(1)
    expect(envios() - base).toBe(2) // segundo intento a los 15
    await pasar(29)
    expect(envios() - base).toBe(2) // ahora espera 30
    await pasar(1)
    expect(envios() - base).toBe(3)
    await pasar(59)
    expect(envios() - base).toBe(3) // ahora espera 60
    await pasar(1)
    expect(envios() - base).toBe(4)
    // Se recupera: un solo envío bueno y se apunta una sola vez.
    fetchMock.mockImplementation(buenaImpl)
    await pasar(60)
    expect(findEvent(app.db, 'rec-transferencia', '2026-12')).toMatchObject({ sendCount: 1 })
  })
})
