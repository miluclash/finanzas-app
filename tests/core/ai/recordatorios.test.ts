// Herramienta `core_recordatorios` del asistente: estado, respuestas de Telegram y próximo aviso. Datos inventados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CORE_AI_TOOLS } from '../../../src/main/core/ai/coreTools'
import { classifyQuestion, toolsForScope } from '../../../src/main/core/ai/toolFilter'
import type { CoreContext } from '../../../src/main/core/context'
import { applyAction, linkChat, listReminders, recordSent, saveReminder } from '../../../src/main/core/reminders/store'
import type { AiReadToolDef } from '../../../src/shared/core/ai-types'
import { entrenoApp } from '../../entreno/helpers'

interface Fila {
  nombre: string
  estado: string
  pendiente: boolean
  respondido?: string
  proximoAviso: string | null
}
interface Salida {
  resumen: string
  aviso?: string
  nota: string
  recordatorios: Fila[]
  ultimosEnvios: Array<{ nombre: string; estado: string }>
}

const CHAT = 987654
const AHORA = new Date(2026, 11, 23, 14, 30)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 1, 9, 0) })
})
afterEach(() => {
  vi.useRealTimers()
})

async function montar(vincular = true) {
  const { ctx } = await entrenoApp()
  for (const r of listReminders(ctx.db)) await saveReminder(ctx, { ...r, active: false })
  const base = { hour: 10, minute: 0, check: null, active: true }
  const mensual = await saveReminder(ctx, { ...base, title: 'Mensual ficticio', message: 'Haz lo del mes', schedule: { kind: 'MONTHLY', fromDay: 8 } })
  const semanal = await saveReminder(ctx, { ...base, title: 'Semanal ficticio', message: 'Haz lo de la semana', schedule: { kind: 'WEEKLY', weekday: 7 } })
  if (vincular) await linkChat(ctx, CHAT)
  vi.setSystemTime(AHORA)
  const enviar = (eventId = 'ev1') => recordSent(ctx, { eventId, reminderId: mensual.id, periodKey: '2026-12', date: '2026-12-22', messageId: 1 })
  const leer = () => {
    const t = CORE_AI_TOOLS.find((x) => x.name === 'core_recordatorios') as AiReadToolDef<CoreContext>
    return t.run(ctx, {}) as Salida
  }
  const fila = (nombre: string) => leer().recordatorios.find((r) => r.nombre === nombre)!
  return { ctx, mensual, semanal, enviar, leer, fila }
}

describe('core_recordatorios', () => {
  it('enviado y sin respuesta: pendiente, y mañana vuelve a avisar si hoy ya ha salido', async () => {
    const m = await montar()
    await recordSent(m.ctx, { eventId: 'ev1', reminderId: m.mensual.id, periodKey: '2026-12', date: '2026-12-23', messageId: 1 })
    expect(m.fila('Mensual ficticio')).toMatchObject({ estado: 'Enviado, sin respuesta', pendiente: true, proximoAviso: '24/12/2026 10:00' })
    expect(m.leer().resumen).toMatch(/, 1 pendiente$/)
  })

  it('«Hecho» en Telegram: ya no está pendiente, dice cuándo se marcó y el próximo aviso es el mes siguiente', async () => {
    const m = await montar()
    await m.enviar()
    await applyAction(m.ctx, 'ev1', 'DONE', '2026-12-23')
    expect(m.fila('Mensual ficticio')).toMatchObject({
      estado: 'Marcado como hecho',
      pendiente: false,
      respondido: '23/12/2026 14:30',
      proximoAviso: '08/01/2027 10:00'
    })
    // El modelo no debe deducir que el movimiento está apuntado.
    expect(m.leer().nota).toMatch(/No digas si el movimiento está o no apuntado/)
    expect(m.leer().ultimosEnvios).toMatchObject([{ nombre: 'Mensual ficticio', estado: 'Marcado como hecho' }])
  })

  it.each(['READ', 'SNOOZE'] as const)('«%s» no cuenta como hecho: sigue pendiente y avisa mañana', async (accion) => {
    const m = await montar()
    await m.enviar()
    await applyAction(m.ctx, 'ev1', accion, '2026-12-23')
    expect(m.fila('Mensual ficticio')).toMatchObject({ pendiente: true, respondido: '23/12/2026 14:30', proximoAviso: '24/12/2026 10:00' })
  })

  it('semanal ya enviado: el próximo aviso es el domingo siguiente', async () => {
    const m = await montar()
    await recordSent(m.ctx, { eventId: 'ev2', reminderId: m.semanal.id, periodKey: '2026-W51', date: '2026-12-20', messageId: 2 })
    expect(m.fila('Semanal ficticio')).toMatchObject({ estado: 'Enviado, sin respuesta', proximoAviso: '27/12/2026 10:00' })
  })

  it('sin Telegram vinculado lo avisa y no promete ningún aviso; los inactivos no están pendientes', async () => {
    const m = await montar(false)
    await m.enviar()
    await saveReminder(m.ctx, { ...m.mensual, active: false })
    const r = m.leer()
    expect(r.aviso).toMatch(/desactivados o sin vincular/)
    expect(r.recordatorios.every((x) => x.proximoAviso === null && !x.pendiente)).toBe(true)
  })

  it('no escribe nada ni devuelve el chat vinculado, y va en todas las preguntas', async () => {
    const m = await montar()
    await m.enviar()
    const antes = m.ctx.queue.committedCount
    expect(JSON.stringify(m.leer())).not.toContain(String(CHAT))
    expect(m.ctx.queue.committedCount).toBe(antes)
    for (const s of ['finanzas', 'entreno', 'core', 'all'] as const)
      expect(toolsForScope(CORE_AI_TOOLS, s).map((t) => t.name)).toContain('core_recordatorios')
  })
})

describe('alcance de las preguntas de recordatorios', () => {
  it.each([
    ['¿Qué recordatorios tengo pendientes?', 'core'],
    ['El bot de Telegram me escribió y le di a hecho', 'core'],
    ['¿Marqué el recordatorio de la transferencia?', 'finanzas'],
    ['¿Tengo un aviso para entrenar?', 'entreno'],
    ['¿Qué tal todo?', 'all']
  ])('«%s» → %s', (q, scope) => {
    expect(classifyQuestion(q)).toBe(scope)
  })

  it('una pregunta de seguimiento conserva el alcance; con otras herramientas usadas, no', () => {
    expect(classifyQuestion('¿Y el otro?', ['core_recordatorios'])).toBe('core')
    expect(classifyQuestion('¿Y el otro?', ['core_recordatorios', 'finanzas_cuentas'])).toBe('finanzas')
  })
})
