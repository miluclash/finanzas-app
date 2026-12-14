// Programador de recordatorios (F8). Evalúa al arrancar, cada minuto y al volver de suspensión
// (`evaluate`, que llama la app con `powerMonitor`). Nunca solapa dos vueltas.
//
// Cada vuelta, solo si hay token, chat vinculado y envíos activados:
// 1. `dueReminders` con los recordatorios, los eventos del mes y la semana en curso y el reloj local.
// 2. `SKIP` → el evento pasa a `SKIPPED` (por la cola).
// 3. `SEND` → envía el texto de Michael (+ « (atrasado)») con sus botones y, SOLO si sale bien, apunta
//    el envío por la cola. Si Telegram falla, se para la vuelta y se reintenta en la siguiente (no se
//    duplica nada: sin apunte, el envío sigue pendiente).
// No se añade al mensaje ningún dato de la base.
import { randomUUID } from 'node:crypto'
import { clockOf, dueReminders, isoWeekKeyOf, monthKeyOf, reminderText, type IsCovered } from '@shared/core/reminders/schedule'
import { coreOf, type CoreContext, type CoreRef } from '../context'
import type { TelegramBot } from './bot'
import { eventsForPeriods, findEvent, listReminders, recordSent, recordSkip } from './store'

export const SCHEDULER_INTERVAL_MS = 60_000

export interface SchedulerOptions {
  /** ¿Está cubierto el periodo? (comprobaciones de los módulos). */
  isCovered: IsCovered
  /** Hora actual (en desarrollo se puede adelantar para probar). */
  now?: () => Date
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

  constructor(
    ref: CoreRef,
    private readonly bot: TelegramBot,
    private readonly opts: SchedulerOptions
  ) {
    this.ctx = coreOf(ref)
    this.now = opts.now ?? (() => new Date())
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
    const events = eventsForPeriods(db, [monthKeyOf(clock.date), isoWeekKeyOf(clock.date)])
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
      const reminder = reminders.find((r) => r.id === due.reminderId)!
      const eventId = findEvent(this.ctx.db, due.reminderId, due.periodKey)?.id ?? randomUUID()
      let messageId: number
      try {
        messageId = await this.bot.sendReminder(reminderText(reminder, due.late), eventId)
      } catch {
        // El error queda en el estado de Telegram; se reintenta en la siguiente vuelta.
        return
      }
      await recordSent(this.ctx, { eventId, reminderId: due.reminderId, periodKey: due.periodKey, date: clock.date, messageId })
    }
  }
}
