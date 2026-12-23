// Herramienta de la IA local para consultar los recordatorios (F8): estado del periodo en curso, qué
// se respondió desde Telegram y próximo aviso. Solo lee de la base: ni escribe ni habla con Telegram,
// y no devuelve ni el token ni el chat.
import { z } from 'zod'
import type { AiToolDef } from '@shared/core/ai-types'
import type { Reminder, ReminderEventState } from '@shared/core/reminders-types'
import { clockOf, nextAlertDay, periodOf } from '@shared/core/reminders/schedule'
import type { CoreContext } from '../context'
import { findEvent, listReminders, readTelegramSettings, reminderHistory } from '../reminders/store'
import { fecha, params, readTool } from './toolkit'

/** Envíos anteriores que se mandan al modelo. */
export const AI_REMINDER_HISTORY_MAX = 10

const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const

const STATE_TEXT: Record<ReminderEventState, string> = {
  SENT: 'Enviado, sin respuesta',
  READ: 'Marcado como leído (no como hecho)',
  DONE: 'Marcado como hecho',
  SNOOZED: 'Aplazado con «Recordar mañana»',
  SKIPPED: 'No hizo falta avisar: ya estaba hecho'
}

const two = (n: number) => String(n).padStart(2, '0')
const timeOf = (r: Reminder) => `${two(r.hour)}:${two(r.minute)}`

function scheduleText(r: Reminder): string {
  return r.schedule.kind === 'MONTHLY'
    ? `Cada mes desde el día ${r.schedule.fromDay} a las ${timeOf(r)}, a diario hasta marcarlo como hecho`
    : `Cada ${DAYS[r.schedule.weekday - 1]} a las ${timeOf(r)}`
}

/** Momento guardado (UTC) → «23/12/2026 14:15», en hora local. */
function localMoment(iso: string): string {
  const c = clockOf(new Date(iso))
  return `${fecha(c.date)} ${two(Math.floor(c.minutes / 60))}:${two(c.minutes % 60)}`
}

const answered = (s: ReminderEventState) => s === 'DONE' || s === 'READ' || s === 'SNOOZED'

const NoArgs = z.object({}).strict()

export const REMINDER_AI_TOOLS: readonly AiToolDef<CoreContext>[] = [
  readTool<CoreContext, z.infer<typeof NoArgs>>({
    name: 'core_recordatorios',
    label: 'Consultando los recordatorios',
    description:
      'Recordatorios que la app envía al móvil por Telegram: cuáles hay, cuáles están pendientes, qué se pulsó en Telegram (Hecho, Leído, Recordar mañana) y cuándo, el próximo aviso y los últimos envíos. Solo consulta. «Hecho» cierra el aviso, pero NO demuestra que el movimiento esté apuntado en Finanzas.',
    parameters: params({}),
    args: NoArgs,
    run: (ctx) => {
      const db = ctx.db
      const clock = { date: ctx.today(), minutes: clockOf(new Date()).minutes }
      const sending = readTelegramSettings(db).enabled
      const recordatorios = listReminders(db).map((r) => {
        const period = periodOf(r, clock)
        const found = findEvent(db, r.id, period.key)
        // Un evento SENT sin envíos es uno preparado que aún no ha salido.
        const ev = found && !(found.state === 'SENT' && found.sendCount === 0) ? found : null
        const next = sending ? nextAlertDay(r, found ? [found] : [], clock) : null
        return {
          nombre: r.title,
          texto: r.message,
          cuando: scheduleText(r),
          activo: r.active,
          periodo: `${fecha(period.from)} a ${fecha(period.to)}`,
          estado: ev ? STATE_TEXT[ev.state] : 'Todavía no ha avisado en este periodo (nadie lo ha marcado)',
          pendiente: r.active && ev !== null && ev.state !== 'DONE' && ev.state !== 'SKIPPED',
          ...(ev && answered(ev.state) ? { respondido: localMoment(ev.updatedAt) } : {}),
          ...(ev?.lastSentDate ? { ultimoEnvio: fecha(ev.lastSentDate) } : {}),
          proximoAviso: next ? `${fecha(next)} ${timeOf(r)}` : null
        }
      })
      const pendientes = recordatorios.filter((r) => r.pendiente).length
      return {
        resumen: `${recordatorios.length} ${recordatorios.length === 1 ? 'recordatorio' : 'recordatorios'}, ${pendientes} ${pendientes === 1 ? 'pendiente' : 'pendientes'}`,
        ...(sending ? {} : { aviso: 'Los envíos por Telegram están desactivados o sin vincular: no saldrá ningún aviso.' }),
        nota: 'Aquí solo se ve si se marcó el aviso. No digas si el movimiento está o no apuntado en Finanzas: eso se comprueba buscando el movimiento.',
        recordatorios,
        ultimosEnvios: reminderHistory(db, AI_REMINDER_HISTORY_MAX).map((h) => ({
          nombre: h.title,
          periodo: h.periodKey,
          estado: STATE_TEXT[h.state],
          ...(answered(h.state) ? { respondido: localMoment(h.updatedAt) } : {}),
          ...(h.lastSentDate ? { ultimoEnvio: fecha(h.lastSentDate) } : {})
        }))
      }
    }
  })
]
