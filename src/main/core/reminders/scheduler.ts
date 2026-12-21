// Programador de recordatorios (F8). Evalúa al arrancar, cada minuto y al volver de suspensión
// (`evaluate`, que llama la app con `powerMonitor`). Nunca solapa dos vueltas.
//
// Cada vuelta, solo si hay token, chat vinculado y envíos activados:
// 1. `dueReminders` con los recordatorios, los eventos de sus periodos en curso y el reloj local.
// 2. `SKIP` → el evento pasa a `SKIPPED` (por la cola).
// 3. `SEND` → crea el evento del periodo por la cola (sin envíos) si no existe, envía el texto de
//    Michael (+ « (atrasado)») con botones que llevan ese id y, SOLO si sale bien, apunta el envío. Si
//    Telegram falla, se para la vuelta y ese recordatorio espera un tiempo creciente antes de volver a
//    intentarlo (`RETRY_DELAYS_MS`, en hora real), para no reenviar cada minuto. Si el mensaje llegó pero
//    la respuesta no (tiempo de espera), sus botones funcionan porque el evento ya existe; en el
//    siguiente intento se puede recibir dos veces.
// 4. Al cerrar (`stop`), se cancela el envío en curso con su AbortController: no se queda esperando y,
//    como no se sabe si llegó, no se apunta (el evento ya existe, así que los botones sirven igual).
// No se añade al mensaje ningún dato de la base.
import { clockOf, dueReminders, periodOf, reminderText, type IsCovered } from '@shared/core/reminders/schedule'
import { coreOf, type CoreContext, type CoreRef } from '../context'
import type { TelegramBot } from './bot'
import { eventsForPeriods, listReminders, prepareEvent, recordSent, recordSkip } from './store'

export const SCHEDULER_INTERVAL_MS = 60_000
/** Esperas tras un envío fallido del mismo recordatorio y periodo (la última se repite). */
export const RETRY_DELAYS_MS = [15 * 60_000, 30 * 60_000, 60 * 60_000] as const

export interface SchedulerOptions {
  /** ¿Está cubierto el periodo? (comprobaciones de los módulos). */
  isCovered: IsCovered
  /** Hora actual para decidir qué toca (en desarrollo se puede adelantar para probar). */
  now?: () => Date
  /** Hora real en milisegundos (esperas tras un fallo). */
  realNow?: () => number
  intervalMs?: number
}

export class ReminderScheduler {
  private readonly ctx: CoreContext
  private readonly now: () => Date
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  /** Vuelta pedida mientras había otra en curso: se hace una sola más, al acabar esa. */
  private rerun: Promise<void> | null = null
  /** Parado al cerrar la app: ya no se empieza ninguna vuelta. */
  private halted = false
  /** Envío en curso (para cancelarlo al cerrar). */
  private sending: AbortController | null = null
  /** Fallos por `<recordatorio>|<periodo>`: cuántos seguidos y cuándo se puede volver a intentar. */
  private readonly failures = new Map<string, { count: number; retryAt: number }>()
  private readonly realNow: () => number

  constructor(
    ref: CoreRef,
    private readonly bot: TelegramBot,
    private readonly opts: SchedulerOptions
  ) {
    this.ctx = coreOf(ref)
    this.now = opts.now ?? (() => new Date())
    this.realNow = opts.realNow ?? (() => Date.now())
  }

  /** Hay una vuelta en curso. */
  get busy(): boolean {
    return this.running !== null
  }

  start(): void {
    if (this.timer) return
    this.halted = false
    this.timer = setInterval(() => void this.evaluate(), this.opts.intervalMs ?? SCHEDULER_INTERVAL_MS)
    void this.evaluate()
  }

  /** Para el temporizador y espera a la vuelta en curso. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.halted = true
    this.sending?.abort()
    await this.rerun
    await this.running
  }

  /**
   * Una vuelta. No se solapan: si ya hay una en curso, se hace otra al acabar (una sola, aunque se pida
   * varias veces), para que un cambio hecho mientras tanto (un recordatorio guardado, la hora) cuente.
   */
  evaluate(): Promise<void> {
    if (this.running) {
      this.rerun ??= this.running.then(() => {
        this.rerun = null
        return this.evaluate()
      })
      return this.rerun
    }
    this.running = this.round()
      .catch((e) => console.warn('[recordatorios] La vuelta del programador ha fallado:', e instanceof Error ? e.message : 'error'))
      .finally(() => {
        this.running = null
      })
    return this.running
  }

  private async round(): Promise<void> {
    if (this.halted || !this.bot.canSend()) return
    const clock = clockOf(this.now())
    const db = this.ctx.db
    const reminders = listReminders(db)
    const events = eventsForPeriods(db, [...new Set(reminders.map((r) => periodOf(r, clock).key))])
    const isCovered: IsCovered = (r, period) => {
      try {
        return this.opts.isCovered(r, period)
      } catch (e) {
        console.warn('[recordatorios] La comprobación ha fallado; se avisa igual:', e instanceof Error ? e.message : 'error')
        return false
      }
    }
    for (const due of dueReminders(reminders, events, clock, isCovered)) {
      if (due.action === 'SKIP') {
        await recordSkip(this.ctx, due.reminderId, due.periodKey)
        continue
      }
      if (this.halted || !this.bot.canSend()) return
      const fkey = `${due.reminderId}|${due.periodKey}`
      const fail = this.failures.get(fkey)
      if (fail && this.realNow() < fail.retryAt) continue
      const reminder = reminders.find((r) => r.id === due.reminderId)!
      const eventId = await prepareEvent(this.ctx, due.reminderId, due.periodKey)
      if (!eventId || this.halted) return
      let messageId: number
      const ctrl = new AbortController()
      this.sending = ctrl
      try {
        messageId = await this.bot.sendReminder(reminderText(reminder, due.late), eventId, ctrl.signal)
      } catch {
        // El error queda en el estado de Telegram. Ese recordatorio espera antes de reintentar.
        if (!ctrl.signal.aborted) {
          const count = (fail?.count ?? 0) + 1
          const delay = RETRY_DELAYS_MS[Math.min(count, RETRY_DELAYS_MS.length) - 1]
          this.failures.set(fkey, { count, retryAt: this.realNow() + delay })
        }
        return
      } finally {
        this.sending = null
      }
      this.failures.delete(fkey)
      await recordSent(this.ctx, { eventId, reminderId: due.reminderId, periodKey: due.periodKey, date: clock.date, messageId })
    }
  }
}
