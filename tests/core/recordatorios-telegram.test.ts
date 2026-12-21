// Telegram (F8) con un `fetch` falso (nada sale a la red): cliente (URL fija, sin redirecciones, token
// fuera de los errores), bot (vincular con código, chat ajeno ignorado, botones), programador (envía,
// apunta solo tras éxito, no duplica, salta si está cubierto) y el `.env` de la carpeta de datos.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEnvVar, writeEnvVar } from '../../src/main/core/envFile'
import { UserError } from '../../src/main/core/errors'
import { envTokenStore, memoryTokenStore, TELEGRAM_TOKEN_VAR, type TokenStore } from '../../src/main/core/reminders/bot'
import { RemindersService } from '../../src/main/core/reminders/service'
import { findEvent, listReminders, readBackgroundSettings, readUpdateOffset } from '../../src/main/core/reminders/store'
import { TelegramClient, TelegramError, callbackData, parseCallbackData } from '../../src/main/core/reminders/telegram'
import { entrenoApp, escribir } from '../entreno/helpers'

// Tokens inventados que se construyen al ejecutar: ningún texto del repo tiene forma de token real
// (así los escáneres de secretos no los confunden con uno de verdad).
const tokenFalso = (id: string, relleno: string, fin: string): string => [id, relleno.repeat(31) + fin].join(':')
const TOKEN = tokenFalso('100000001', 'a', 'Prue')
const OTRO_TOKEN = tokenFalso('100000002', 'b', 'Otro')
const MI_CHAT = 5550001
const OTRO_CHAT = 5550002

interface Llamada {
  url: string
  method: string
  body: Record<string, unknown>
  init: RequestInit
}

/** Telegram falso: responde según el método; `respuestas[método]` cambia la respuesta. */
function telegramFalso() {
  const llamadas: Llamada[] = []
  const updates: unknown[][] = []
  let msgId = 100
  const respuestas: Record<string, (body: Record<string, unknown>) => Response | Promise<Response>> = {}
  const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }), { status: 200 })
  const fake = vi.fn(async (url: string, init: RequestInit) => {
    const method = url.split('/').pop()!
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    llamadas.push({ url, method, body, init })
    if (respuestas[method]) return respuestas[method](body)
    switch (method) {
      case 'getMe':
        return ok({ id: 1, is_bot: true, username: 'mi_bot' })
      case 'sendMessage':
        return ok({ message_id: ++msgId, chat: { id: body.chat_id } })
      case 'getUpdates':
        return ok(updates.shift() ?? [])
      default:
        return ok(true)
    }
  })
  return { fake, llamadas, updates, respuestas, metodos: () => llamadas.map((l) => l.method) }
}

let tg: ReturnType<typeof telegramFalso>
beforeEach(() => {
  tg = telegramFalso()
  vi.stubGlobal('fetch', tg.fake)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function montar(opts: { tokens?: TokenStore; now?: () => Date; realNow?: () => Date } = {}) {
  const app = await entrenoApp()
  // Los recordatorios iniciales se crean al migrar (hoy de verdad): para el reloj de los tests, se
  // crearon el lunes 07/12/2026 a las 00:00 (así el semanal del domingo 6 no cuenta).
  escribir(app.ctx, () => app.db.run('UPDATE core_reminders SET created_at = ?', [new Date(2026, 11, 7, 0, 0).toISOString()]))
  // Lunes 07/12/2026 a mediodía: aún no toca ningún recordatorio inicial.
  let fecha = new Date(2026, 11, 7, 12, 0)
  const now = opts.now ?? (() => fecha)
  const svc = new RemindersService(app.ctx, { tokens: opts.tokens ?? memoryTokenStore(), now, realNow: opts.realNow ?? now })
  return {
    ...app,
    svc,
    h: svc.handlers(),
    ponerHora: (d: Date) => {
      fecha = d
    }
  }
}

/** Vincula `MI_CHAT` como lo haría Michael: código y `/start <código>`. */
async function vincular(m: Awaited<ReturnType<typeof montar>>) {
  await m.h['telegram.setToken'](TOKEN)
  const st = await m.h['telegram.linkStart']()
  await m.svc.bot.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st.linking!.code}` } })
  // Al vincular se evalúa enseguida: se espera a esa vuelta.
  await m.svc.evaluate()
}

describe('cliente de Telegram', () => {
  it('URL fija de api.telegram.org, POST JSON, sin redirecciones y con señal de tiempo', async () => {
    const c = new TelegramClient(TOKEN)
    expect(await c.getMe()).toEqual({ username: '@mi_bot' })
    const id = await c.sendMessage(MI_CHAT, 'Hola', [[{ text: 'Hecho', callback_data: 'r:e:DONE' }]])
    expect(id).toBe(101)
    for (const l of tg.llamadas) {
      expect(l.url.startsWith(`https://api.telegram.org/bot${TOKEN}/`)).toBe(true)
      expect(l.init.redirect).toBe('error')
      expect(l.init.method).toBe('POST')
      expect(l.init.signal).toBeInstanceOf(AbortSignal)
    }
    expect(tg.llamadas[1].body).toMatchObject({ chat_id: MI_CHAT, text: 'Hola', reply_markup: { inline_keyboard: [[{ text: 'Hecho', callback_data: 'r:e:DONE' }]] } })
    await c.getUpdates(7)
    expect(tg.llamadas[2].body).toEqual({ offset: 7, timeout: 50, allowed_updates: ['message', 'callback_query'] })
  })

  it('errores con código y mensaje en español, sin el token', async () => {
    const c = new TelegramClient(TOKEN)
    const casos: Array<[() => Response | Promise<Response>, string]> = [
      [() => new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), { status: 401 }), 'bad_token'],
      [() => new Response('<html>', { status: 502 }), 'bad_response'],
      [() => new Response(JSON.stringify({ ok: false, error_code: 400, description: `Bad Request: algo con ${TOKEN} y bot100000001` }), { status: 400 }), 'bad_response'],
      [() => Promise.reject(new TypeError(`fetch failed https://api.telegram.org/bot${TOKEN}/getMe`)), 'unreachable']
    ]
    for (const [resp, code] of casos) {
      tg.respuestas.getMe = resp
      const e = await c.getMe().then(
        () => null,
        (x: unknown) => x
      )
      expect(e).toBeInstanceOf(TelegramError)
      expect((e as TelegramError).code).toBe(code)
      expect((e as TelegramError).message).not.toContain(TOKEN)
      expect((e as TelegramError).message).not.toContain('100000001')
      expect(JSON.stringify(e)).not.toContain(TOKEN)
    }
  })

  it('tiempo de espera: aborta y da `timeout`', async () => {
    tg.respuestas.getMe = () => new Promise<Response>(() => undefined)
    const fake = tg.fake
    fake.mockImplementationOnce(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('abort', 'AbortError'))))
    )
    const e = await new TelegramClient(TOKEN, { requestTimeoutMs: 20 }).getMe().catch((x: unknown) => x)
    expect((e as TelegramError).code).toBe('timeout')
  })

  it('un token con mal formato no llega a la red', async () => {
    const e = await new TelegramClient('nada/../otra').getMe().catch((x: unknown) => x)
    expect((e as TelegramError).code).toBe('bad_token')
    expect(tg.fake).not.toHaveBeenCalled()
  })

  it('callback_data: r:<evento>:<acción>', () => {
    expect(parseCallbackData(callbackData('abc-1', 'SNOOZE'))).toEqual({ eventId: 'abc-1', action: 'SNOOZE' })
    expect(parseCallbackData('r:abc:BORRAR')).toBeNull()
    expect(parseCallbackData('x')).toBeNull()
    expect(parseCallbackData(undefined)).toBeNull()
    expect(callbackData('6f1c2b8e-1111-4222-8333-944455556666', 'SNOOZE').length).toBeLessThanOrEqual(64)
  })
})

describe('bot: token, vincular y estado', () => {
  it('setToken comprueba con getMe; el estado solo enseña los 4 últimos caracteres', async () => {
    const m = await montar()
    const st = await m.h['telegram.setToken'](TOKEN)
    expect(st).toEqual({ tokenSet: true, tokenHint: TOKEN.slice(-4), botUsername: '@mi_bot', linked: false, enabled: false, linking: null, lastError: null })
    expect(JSON.stringify(st)).not.toContain(TOKEN.slice(0, 20))
  })

  it('token con mal formato o que Telegram no reconoce: UserError y no se guarda', async () => {
    const m = await montar()
    await expect(m.h['telegram.setToken']('hola')).rejects.toBeInstanceOf(UserError)
    tg.respuestas.getMe = () => new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), { status: 401 })
    const e = await m.h['telegram.setToken'](TOKEN).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(UserError)
    expect((e as Error).message).not.toContain(TOKEN)
    expect(m.h['telegram.status']().tokenSet).toBe(false)
  })

  it('sin conexión: se guarda el token y el error queda en lastError', async () => {
    const m = await montar()
    tg.respuestas.getMe = () => Promise.reject(new TypeError('fetch failed'))
    const st = await m.h['telegram.setToken'](TOKEN)
    expect(st.tokenSet).toBe(true)
    expect(st.lastError?.code).toBe('unreachable')
  })

  it('vincular con /start <código>: guarda el chat, activa envíos y la bandeja (si nunca se eligió), y contesta', async () => {
    const m = await montar()
    await expect(m.h['telegram.linkStart']()).rejects.toBeInstanceOf(UserError)
    await m.h['telegram.setToken'](TOKEN)
    const st = await m.h['telegram.linkStart']()
    expect(st.linking?.code).toMatch(/^[A-Z2-9]{6}$/)
    expect(Date.parse(st.linking!.expiresAt) - new Date(2026, 11, 7, 12, 0).getTime()).toBe(10 * 60_000)
    // Un código equivocado o de un grupo no vincula.
    await m.svc.bot.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: OTRO_CHAT, type: 'private' }, text: '/start ZZZZZZ' } })
    await m.svc.bot.handleUpdate({ update_id: 2, message: { message_id: 2, chat: { id: OTRO_CHAT, type: 'group' }, text: `/start ${st.linking!.code}` } })
    expect(m.h['telegram.status']().linked).toBe(false)
    tg.llamadas.length = 0
    await m.svc.bot.handleUpdate({ update_id: 3, message: { message_id: 3, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st.linking!.code.toLowerCase()}` } })
    const after = m.h['telegram.status']()
    expect(after).toMatchObject({ linked: true, enabled: true, linking: null })
    expect(readBackgroundSettings(m.db).tray).toBe(true)
    expect(tg.llamadas.map((l) => [l.method, l.body.chat_id])).toEqual([['sendMessage', MI_CHAT]])
    // El código es de un solo uso.
    await m.h['telegram.unlink']()
    await m.svc.bot.handleUpdate({ update_id: 4, message: { message_id: 4, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st.linking!.code}` } })
    expect(m.h['telegram.status']().linked).toBe(false)
    // La auditoría no guarda el id del chat.
    expect(JSON.stringify(m.db.all("SELECT * FROM audit_log WHERE entity = 'core_settings'"))).not.toContain(String(MI_CHAT))
  })

  it('el código caduca a los 10 minutos; si la bandeja ya se eligió, vincular no la cambia', async () => {
    const m = await montar()
    await m.h['background.save']({ tray: false })
    await m.h['telegram.setToken'](TOKEN)
    const st = await m.h['telegram.linkStart']()
    m.ponerHora(new Date(2026, 11, 7, 12, 11))
    await m.svc.bot.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st.linking!.code}` } })
    expect(m.h['telegram.status']().linked).toBe(false)
    m.ponerHora(new Date(2026, 11, 7, 12, 0))
    const st2 = await m.h['telegram.linkStart']()
    await m.svc.bot.handleUpdate({ update_id: 2, message: { message_id: 2, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st2.linking!.code}` } })
    expect(m.h['telegram.status']().linked).toBe(true)
    expect(readBackgroundSettings(m.db).tray).toBe(false)
  })

  it('el código caduca en hora real aunque el reloj de los recordatorios vaya desplazado, y caducado sale del estado', async () => {
    let real = new Date(2026, 11, 14, 19, 0).getTime()
    const m = await montar({ now: () => new Date(2026, 11, 8, 10, 0), realNow: () => new Date(real) })
    await m.h['telegram.setToken'](TOKEN)
    const st = await m.h['telegram.linkStart']()
    expect(Date.parse(st.linking!.expiresAt)).toBe(real + 10 * 60_000)
    real += 10 * 60_000
    expect(m.h['telegram.status']().linking).toBeNull()
    await m.svc.bot.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: MI_CHAT, type: 'private' }, text: `/start ${st.linking!.code}` } })
    expect(m.h['telegram.status']().linked).toBe(false)
  })

  it('mensaje de prueba, activar/pausar y quitar el token (desvincula)', async () => {
    const m = await montar()
    await expect(m.h['telegram.test']()).rejects.toBeInstanceOf(UserError)
    await expect(m.h['telegram.setEnabled'](true)).rejects.toBeInstanceOf(UserError)
    await vincular(m)
    tg.llamadas.length = 0
    expect((await m.h['telegram.test']()).lastError).toBeNull()
    expect(tg.llamadas.map((l) => [l.method, l.body.chat_id])).toEqual([['sendMessage', MI_CHAT]])
    tg.respuestas.sendMessage = () => new Response(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }), { status: 403 })
    expect((await m.h['telegram.test']()).lastError?.code).toBe('bad_response')
    expect((await m.h['telegram.setEnabled'](false)).enabled).toBe(false)
    expect((await m.h['telegram.setEnabled'](true)).enabled).toBe(true)
    const st = await m.h['telegram.clearToken']()
    expect(st).toMatchObject({ tokenSet: false, tokenHint: null, linked: false, enabled: false })
  })
})

describe('bot: botones y chats ajenos', () => {
  async function conEvento() {
    const m = await montar()
    await vincular(m)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    await m.svc.evaluate()
    const ev = findEvent(m.db, 'rec-transferencia', '2026-12')!
    tg.llamadas.length = 0
    return { ...m, ev }
  }
  const pulsar = (chat: number, data: string, messageId = 101) => ({
    update_id: 50,
    callback_query: { id: 'cq1', from: { id: chat }, message: { message_id: messageId, chat: { id: chat } }, data }
  })

  it('Hecho desde el chat vinculado: estado DONE por la cola, respuesta y un único botón «✓ Hecho»', async () => {
    const m = await conEvento()
    const spy = vi.spyOn(m.ctx.queue, 'enqueue')
    await m.svc.bot.handleUpdate(pulsar(MI_CHAT, callbackData(m.ev.id, 'DONE'), m.ev.telegramMessageId!))
    expect(spy.mock.calls.map((c) => c[0])).toEqual(['core:recordatorios.hecho'])
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')!.state).toBe('DONE')
    expect(tg.metodos()).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup'])
    expect(tg.llamadas[1].body).toEqual({
      chat_id: MI_CHAT,
      message_id: m.ev.telegramMessageId,
      reply_markup: { inline_keyboard: [[{ text: '✓ Hecho', callback_data: callbackData(m.ev.id, 'NOOP') }]] }
    })
  })

  it('Recordar mañana y Leído guardan el día siguiente', async () => {
    const m = await conEvento()
    await m.svc.bot.handleUpdate(pulsar(MI_CHAT, callbackData(m.ev.id, 'SNOOZE')))
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ state: 'SNOOZED', snoozeUntil: '2026-12-09' })
    await m.svc.bot.handleUpdate(pulsar(MI_CHAT, callbackData(m.ev.id, 'READ')))
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ state: 'READ', snoozeUntil: '2026-12-09' })
  })

  it('un chat ajeno se ignora del todo (ni respuesta ni cambios)', async () => {
    const m = await conEvento()
    const spy = vi.spyOn(m.ctx.queue, 'enqueue')
    await m.svc.bot.handleUpdate(pulsar(OTRO_CHAT, callbackData(m.ev.id, 'DONE')))
    await m.svc.bot.handleUpdate({ update_id: 51, message: { message_id: 9, chat: { id: OTRO_CHAT, type: 'private' }, text: 'hola' } })
    expect(tg.llamadas).toEqual([])
    expect(spy).not.toHaveBeenCalled()
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')!.state).toBe('SENT')
  })

  it('evento inexistente o datos raros: se responde sin hacer nada', async () => {
    const m = await conEvento()
    await m.svc.bot.handleUpdate(pulsar(MI_CHAT, callbackData('no-existe', 'DONE')))
    await m.svc.bot.handleUpdate(pulsar(MI_CHAT, 'r:x:BORRAR_TODO'))
    expect(tg.metodos()).toEqual(['answerCallbackQuery', 'answerCallbackQuery'])
    expect(tg.llamadas[0].body).toEqual({ callback_query_id: 'cq1', text: 'Este recordatorio ya no existe.' })
  })

  it('pollOnce: lee con offset, atiende y confirma (el siguiente offset es el último + 1)', async () => {
    const m = await conEvento()
    tg.updates.push([{ ...pulsar(MI_CHAT, callbackData(m.ev.id, 'DONE')), update_id: 700 }])
    await m.svc.bot.pollOnce()
    await m.svc.bot.pollOnce()
    const gets = tg.llamadas.filter((l) => l.method === 'getUpdates').map((l) => l.body.offset)
    expect(gets).toEqual([0, 701])
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')!.state).toBe('DONE')
  })

  it('el offset se guarda en core_settings por la cola solo cuando avanza, y tras reiniciar no se repite la pulsación', async () => {
    const m = await conEvento()
    const spy = vi.spyOn(m.ctx.queue, 'enqueue')
    // Vuelta vacía: no escribe nada.
    await m.svc.bot.pollOnce()
    expect(spy).not.toHaveBeenCalled()
    tg.updates.push([{ ...pulsar(MI_CHAT, callbackData(m.ev.id, 'SNOOZE')), update_id: 700 }])
    await m.svc.bot.pollOnce()
    expect(spy.mock.calls.map((c) => c[0])).toEqual(['core:recordatorios.aplazar', 'core:recordatorios.offset'])
    expect(readUpdateOffset(m.db, TOKEN.split(':')[0])).toBe(701)
    // Sin auditoría del offset.
    expect(m.db.all("SELECT 1 FROM audit_log WHERE entity_id = 'telegram' AND summary LIKE '%offset%'")).toEqual([])
    // Otra vuelta vacía: tampoco escribe.
    spy.mockClear()
    await m.svc.bot.pollOnce()
    expect(spy).not.toHaveBeenCalled()

    // «Reinicio»: otro servicio sobre la misma base. Lee el offset guardado y no vuelve a atender la
    // pulsación (si Telegram la devolviera con offset 0, el aplazamiento se repetiría con otro día).
    const tokens = memoryTokenStore(TOKEN)
    const svc2 = new RemindersService(m.ctx, { tokens, now: () => new Date(2026, 11, 10, 9, 0) })
    tg.llamadas.length = 0
    await svc2.bot.pollOnce()
    expect(tg.llamadas.filter((l) => l.method === 'getUpdates').map((l) => l.body.offset)).toEqual([701])
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ state: 'SNOOZED', snoozeUntil: '2026-12-09' })
    // Con otro bot, el offset guardado no vale: empieza en 0.
    tokens.set(OTRO_TOKEN)
    tg.llamadas.length = 0
    await svc2.bot.pollOnce()
    expect(tg.llamadas.filter((l) => l.method === 'getUpdates').map((l) => l.body.offset)).toEqual([0])
  })
})

describe('bot: long polling', () => {
  it('cambiar el token (reinicio) y vincular a la vez no arranca dos bucles', async () => {
    const m = await montar()
    // Sin espera entre reintentos: si quedara un segundo bucle vivo, volvería a leer enseguida.
    const svc = new RemindersService(m.ctx, { tokens: memoryTokenStore(TOKEN), now: () => new Date(2026, 11, 7, 12, 0), backoff: () => 0 })
    const h = svc.handlers()
    let activos = 0
    let maximo = 0
    const base = tg.fake.getMockImplementation()!
    tg.fake.mockImplementation(async (url: string, init: RequestInit) => {
      if (!url.endsWith('/getUpdates')) return base(url, init)
      activos++
      maximo = Math.max(maximo, activos)
      // Al cancelarla, la lectura tarda un poco en terminar: así el bucle anterior sigue vivo cuando
      // «Vincular» pide arrancar el long polling.
      return new Promise<Response>((_res, rej) =>
        init.signal!.addEventListener('abort', () =>
          setTimeout(() => {
            activos--
            rej(new DOMException('abort', 'AbortError'))
          }, 15)
        )
      )
    })
    const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
    svc.bot.start()
    await espera(20)
    expect(activos).toBe(1)
    // Cambiar el token reinicia el bucle; mientras el anterior termina, «Vincular» pide arrancarlo.
    await h['telegram.setToken'](OTRO_TOKEN)
    await h['telegram.linkStart']()
    await espera(80)
    expect(activos).toBe(1)
    expect(maximo).toBe(1)
    expect(svc.bot.busy).toBe(true)
    await svc.bot.stop()
    expect(activos).toBe(0)
    expect(svc.bot.busy).toBe(false)
  })
})

describe('programador', () => {
  it('sin token, sin vincular o en pausa: no hace nada', async () => {
    const m = await montar()
    await m.svc.evaluate()
    expect(tg.fake).not.toHaveBeenCalled()
    await vincular(m)
    await m.h['telegram.setEnabled'](false)
    tg.llamadas.length = 0
    await m.svc.evaluate()
    expect(tg.llamadas).toEqual([])
  })

  it('día 8 a las 10:00: envía el texto tal cual con sus botones y lo apunta; no repite el mismo día', async () => {
    const m = await montar()
    await vincular(m)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    tg.llamadas.length = 0
    await m.svc.evaluate()
    const envios = tg.llamadas.filter((l) => l.method === 'sendMessage')
    expect(envios.map((l) => l.body.text)).toEqual(['Recuerda hacer la transferencia del salario a Inversiones'])
    const ev = findEvent(m.db, 'rec-transferencia', '2026-12')!
    expect(ev).toMatchObject({ state: 'SENT', sendCount: 1, lastSentDate: '2026-12-08', telegramMessageId: 102 })
    const teclado = (envios[0].body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard
    expect(teclado).toEqual([
      [
        { text: 'Leído', callback_data: `r:${ev.id}:READ` },
        { text: 'Hecho', callback_data: `r:${ev.id}:DONE` },
        { text: 'Recordar mañana', callback_data: `r:${ev.id}:SNOOZE` }
      ]
    ])
    tg.llamadas.length = 0
    await m.svc.evaluate()
    expect(tg.llamadas).toEqual([])
    m.ponerHora(new Date(2026, 11, 9, 10, 0))
    await m.svc.evaluate()
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ id: ev.id, sendCount: 2, lastSentDate: '2026-12-09' })
  })

  it('el evento se crea antes de enviar (sus botones valen aunque la respuesta no llegue); tras un fallo espera 15 min, sin duplicar', async () => {
    let real = new Date(2026, 11, 8, 10, 0).getTime()
    const m = await montar({ realNow: () => new Date(real) })
    await vincular(m)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    tg.respuestas.sendMessage = () => Promise.reject(new TypeError('fetch failed'))
    await m.svc.evaluate()
    const preparado = findEvent(m.db, 'rec-transferencia', '2026-12')!
    expect(preparado).toMatchObject({ state: 'SENT', sendCount: 0, lastSentDate: null })
    // El intento llevaba en los botones el id de ese evento.
    const intento = tg.llamadas.filter((l) => l.method === 'sendMessage').pop()!
    expect(JSON.stringify(intento.body.reply_markup)).toContain(preparado.id)
    expect(m.h['telegram.status']().lastError?.code).toBe('unreachable')
    // El historial no enseña el evento preparado sin envíos.
    expect(m.h['recordatorios.history']()).toEqual([])
    delete tg.respuestas.sendMessage
    tg.llamadas.length = 0
    // Un minuto después: aún espera (no reintenta cada minuto).
    real += 60_000
    m.ponerHora(new Date(2026, 11, 8, 10, 1))
    await m.svc.evaluate()
    expect(tg.llamadas.filter((l) => l.method === 'sendMessage')).toEqual([])
    // A los 15 minutos, reintenta con el mismo evento.
    real += 14 * 60_000
    m.ponerHora(new Date(2026, 11, 8, 10, 15))
    await m.svc.evaluate()
    expect(tg.llamadas.filter((l) => l.method === 'sendMessage')).toHaveLength(1)
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ id: preparado.id, sendCount: 1, lastSentDate: '2026-12-08' })
    expect(m.h['telegram.status']().lastError).toBeNull()
  })

  it('al parar, el envío en curso se cancela y no se apunta (el evento ya existe)', async () => {
    const m = await montar()
    await vincular(m)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    let empezado: () => void = () => undefined
    const enCurso = new Promise<void>((r) => (empezado = r))
    tg.fake.mockImplementation(async (url: string, init: RequestInit) => {
      empezado()
      return new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('abort', 'AbortError'))))
    })
    const vuelta = m.svc.evaluate()
    await enCurso
    await m.svc.stop()
    await vuelta
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ sendCount: 0 })
  })

  it('no solapa vueltas', async () => {
    const m = await montar()
    await vincular(m)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    tg.llamadas.length = 0
    await Promise.all([m.svc.evaluate(), m.svc.evaluate(), m.svc.evaluate()])
    expect(tg.llamadas.filter((l) => l.method === 'sendMessage')).toHaveLength(1)
  })

  it('atrasado al encender: «(atrasado)» y nada más; cubierto por la comprobación: SKIPPED sin enviar', async () => {
    const m = await montar()
    await vincular(m)
    const [t] = listReminders(m.db)
    await m.h['recordatorios.save']({ ...t, check: { provider: 'finanzas.recurrenteCubierta', params: { ruleId: 'regla' } } })
    const spy = vi.spyOn(m.ctx.registry.reminderCheck('finanzas.recurrenteCubierta')!, 'isCovered').mockReturnValue(true)
    m.ponerHora(new Date(2026, 11, 16, 9, 0))
    tg.llamadas.length = 0
    await m.svc.evaluate()
    expect(spy).toHaveBeenCalledWith(m.ctx, { ruleId: 'regla' }, { from: '2026-12-01', to: '2026-12-31' })
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')).toMatchObject({ state: 'SKIPPED', sendCount: 0 })
    // El semanal del domingo 13 a las 18:00 se perdió con el equipo apagado: también sale, atrasado.
    expect(tg.llamadas.filter((l) => l.method === 'sendMessage').map((l) => l.body.text)).toEqual([
      'Recuerda revisar y crear el plan de inversión del mes (atrasado)',
      'Recuerda hacer la verificación de saldos de las cuentas de Finanzas (atrasado)'
    ])
  })

  it('una comprobación que falla cuenta como «no cubierto»', async () => {
    const m = await montar()
    await vincular(m)
    const [t] = listReminders(m.db)
    await m.h['recordatorios.save']({ ...t, check: { provider: 'finanzas.recurrenteCubierta', params: { ruleId: 'regla' } } })
    vi.spyOn(m.ctx.registry.reminderCheck('finanzas.recurrenteCubierta')!, 'isCovered').mockImplementation(() => {
      throw new Error('roto')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    m.ponerHora(new Date(2026, 11, 8, 10, 0))
    await m.svc.evaluate()
    expect(findEvent(m.db, 'rec-transferencia', '2026-12')!.state).toBe('SENT')
  })
})

describe('segundo plano', () => {
  it('get/save por la cola, con auditoría y aviso a la app', async () => {
    const app = await entrenoApp()
    const cambios: unknown[] = []
    const svc = new RemindersService(app.ctx, { onBackgroundChange: (s) => cambios.push(s) })
    const h = svc.handlers()
    expect(h['background.get']()).toEqual({ tray: false, openAtLogin: false })
    expect(await h['background.save']({ openAtLogin: true })).toEqual({ tray: false, openAtLogin: true })
    expect(cambios).toEqual([{ tray: false, openAtLogin: true }])
    await expect(h['background.save']({ tray: 'sí' } as never)).rejects.toBeInstanceOf(UserError)
    expect(app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'core_settings' AND entity_id = 'app'")!.n).toBe(1)
  })

  it('los handlers del núcleo están registrados como core:<método>', async () => {
    const { h } = await entrenoApp()
    for (const k of ['core:recordatorios.list', 'core:recordatorios.history', 'core:telegram.status', 'core:background.get', 'core:background.save'])
      expect(typeof (h as unknown as Record<string, unknown>)[k]).toBe('function')
  })
})

describe('.env de la carpeta de datos', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzas-env-'))
    dirs.push(d)
    return path.join(d, '.env')
  }

  it('sin archivo: null; escribir lo crea; leer quita comillas y comentarios', () => {
    const f = tmp()
    expect(readEnvVar(f, 'A')).toBeNull()
    writeEnvVar(f, 'A', 'uno')
    expect(fs.readFileSync(f, 'utf8')).toBe('A=uno\n')
    fs.writeFileSync(f, '# nota\nB="dos"\nC=tres # comentario\nexport D=\'cuatro\'\nE=\n')
    expect([readEnvVar(f, 'B'), readEnvVar(f, 'C'), readEnvVar(f, 'D'), readEnvVar(f, 'E'), readEnvVar(f, 'Z')]).toEqual(['dos', 'tres', 'cuatro', null, null])
  })

  it('cambia solo su clave, conserva el resto (y CRLF), quita duplicados y borra con null', () => {
    const f = tmp()
    fs.writeFileSync(f, 'OTRA=1\r\n# comentario\r\nTELEGRAM_BOT_TOKEN=viejo\r\nMAS=2\r\nTELEGRAM_BOT_TOKEN=repetido\r\n')
    writeEnvVar(f, TELEGRAM_TOKEN_VAR, TOKEN)
    expect(fs.readFileSync(f, 'utf8')).toBe(`OTRA=1\r\n# comentario\r\nTELEGRAM_BOT_TOKEN=${TOKEN}\r\nMAS=2\r\n`)
    writeEnvVar(f, TELEGRAM_TOKEN_VAR, null)
    expect(fs.readFileSync(f, 'utf8')).toBe('OTRA=1\r\n# comentario\r\nMAS=2\r\n')
    expect(fs.readdirSync(path.dirname(f))).toEqual(['.env'])
    expect(() => writeEnvVar(f, 'X', 'a\nB=b')).toThrow()
    expect(() => writeEnvVar(f, 'mal nombre', 'a')).toThrow()
  })

  it('el bot guarda y quita el token en el .env (y el estado nunca lo muestra entero)', async () => {
    const f = tmp()
    fs.writeFileSync(f, 'OTRA=1\n')
    const m = await montar({ tokens: envTokenStore(f) })
    const st = await m.h['telegram.setToken'](TOKEN)
    expect(readEnvVar(f, TELEGRAM_TOKEN_VAR)).toBe(TOKEN)
    expect(JSON.stringify(st)).not.toContain(TOKEN)
    // Otro token: se cambia y se desvincula el chat anterior.
    await vincular(m)
    await m.h['telegram.setToken'](OTRO_TOKEN)
    expect(m.h['telegram.status']()).toMatchObject({ tokenHint: OTRO_TOKEN.slice(-4), linked: false })
    await m.h['telegram.clearToken']()
    expect(fs.readFileSync(f, 'utf8')).toBe('OTRA=1\n')
  })
})
