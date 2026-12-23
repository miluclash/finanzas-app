// Lógica pura de los recordatorios (F8): qué toca enviar ahora. No lee la hora ni la base: recibe los
// recordatorios, sus eventos, el reloj local y una función que dice si un periodo ya está cubierto.
//
// Periodos:
// - Mensual: `YYYY-MM` (del día 1 al último del mes).
// - Semanal: los 7 días que empiezan en el momento programado (p. ej. del domingo a las 18:00 al
//   domingo siguiente a las 17:59). La clave es la semana ISO `YYYY-Www` del día programado (el año es
//   el del jueves de esa semana: el 31/12/2029, lunes, es `2030-W01`). Así, lo del domingo puede
//   seguir el lunes: «Recordar mañana» reenvía el lunes, y si el equipo estuvo apagado del domingo a
//   las 18:00 al lunes, al encender sale con «(atrasado)».
//
// Reglas (contrato `src/shared/core/reminders-types.ts` y plan de F8):
// - Como mucho un envío al día por recordatorio (`lastSentDate`).
// - Mensual: desde el día `fromDay` a su hora; mientras no esté `DONE` (o `SKIPPED`), vuelve a avisar
//   cada día a su hora hasta que acabe el mes. El mes siguiente es otro periodo.
// - Semanal: un envío por periodo. Si el equipo estaba apagado a la hora, sale al encender dentro del
//   periodo, pero no el día del siguiente momento programado: ese día sale solo el del periodo nuevo,
//   a su hora (nunca dos envíos el mismo día).
// - Lo que se pierde con el equipo apagado se envía al encender (decisión de Michael), salvo lo
//   programado antes de la creación del recordatorio: un recordatorio nuevo no avisa «atrasado» de
//   algo que aún no existía. Un mensual creado después de su día empieza a avisar en la siguiente hora
//   programada tras crearlo (y repite cada día hasta fin de mes); un semanal, en el periodo siguiente.
// - `READ` («Leído»): no se repite ese día. El almacén guarda en `snoozeUntil` el día siguiente al de
//   la pulsación, así que aquí `READ` y `SNOOZED` se tratan igual: nada antes de `snoozeUntil`. En un
//   semanal, «Leído» cierra el periodo (como `SENT`).
// - `SNOOZED` («Recordar mañana»): vuelve a avisar el día `snoozeUntil` a su hora, si ese momento sigue
//   dentro del periodo (si no, el periodo queda así y el siguiente empieza de cero).
// - Los reenvíos (repetición diaria, después de «Leído» o de «Recordar mañana») salen a su hora del día
//   que toque: si el equipo se enciende antes, se espera a la hora; si se enciende después, sale ya.
// - Primer envío del periodo: sale en cuanto ha pasado el momento previsto (día y hora). Va marcado
//   `late` («(atrasado)») si sale otro día posterior al previsto o el mismo día más de
//   `LATE_GRACE_MINUTES` después de la hora (el equipo estaba apagado o la app cerrada, o Telegram
//   falló). Los reenvíos nunca van marcados. Un evento creado sin envíos (`sendCount` 0, el programador
//   lo crea justo antes de enviar) cuenta como «sin envío».
// - Comprobación del módulo (`check`): solo se pregunta cuando algo iba a salir. Si dice que el
//   periodo está cubierto, `SKIP` (el evento pasa a `SKIPPED` y ya no se avisa en ese periodo).
import type { ISODate } from '../../types'
import { addDays, daysInMonth, makeDate, monthEnd, parts } from '../../dates'
import type { DueReminder, Reminder, ReminderClock, ReminderEvent } from '../reminders-types'

/** Minutos de margen tras la hora prevista para que un primer envío no cuente como atrasado. */
export const LATE_GRACE_MINUTES = 30

export interface ReminderPeriod {
  key: string
  /** Primer día del periodo (en un semanal, el día programado). */
  from: ISODate
  /**
   * Último día del periodo (incluido). En un semanal, el día anterior al siguiente día programado (la
   * mañana de ese día, antes de la hora, también es del periodo, pero no cuenta para las comprobaciones).
   */
  to: ISODate
  /** Día del primer aviso del periodo (a la hora del recordatorio). */
  start: ISODate
}

/** Día de la semana ISO: 1 = lunes … 7 = domingo. */
export function isoWeekdayOf(d: ISODate): number {
  const p = parts(d)
  const w = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()
  return w === 0 ? 7 : w
}

/** Clave de mes `YYYY-MM` de una fecha. */
export function monthKeyOf(d: ISODate): string {
  return d.slice(0, 7)
}

/** Clave de semana ISO `YYYY-Www` de una fecha (el año es el del jueves de su semana). */
export function isoWeekKeyOf(d: ISODate): string {
  const thursday = addDays(d, 4 - isoWeekdayOf(d))
  const y = parts(thursday).y
  const jan4 = `${y}-01-04`
  const week1Monday = addDays(jan4, 1 - isoWeekdayOf(jan4))
  const p = parts(thursday)
  const q = parts(week1Monday)
  const days = Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(q.y, q.m - 1, q.d)) / 86400000)
  const week = Math.floor(days / 7) + 1
  return `${y}-W${String(week).padStart(2, '0')}`
}

/** Lunes de una semana ISO `YYYY-Www`. */
export function isoWeekMonday(key: string): ISODate {
  const m = /^(\d{4})-W(\d{2})$/.exec(key)
  if (!m) throw new Error(`Semana no válida: «${key}».`)
  const y = Number(m[1])
  const w = Number(m[2])
  const jan4 = `${y}-01-04`
  return addDays(addDays(jan4, 1 - isoWeekdayOf(jan4)), (w - 1) * 7)
}

/** ¿Ya ha llegado el momento `date` + `atMinutes` según el reloj? */
function reached(clock: ReminderClock, date: ISODate, atMinutes: number): boolean {
  return clock.date > date || (clock.date === date && clock.minutes >= atMinutes)
}

/** Periodo del recordatorio en el que cae el reloj. */
export function periodOf(reminder: Pick<Reminder, 'schedule' | 'hour' | 'minute'>, clock: ReminderClock): ReminderPeriod {
  const s = reminder.schedule
  if (s.kind === 'MONTHLY') {
    const key = monthKeyOf(clock.date)
    const { y, m } = parts(`${key}-01`)
    return { key, from: `${key}-01`, to: monthEnd(key), start: makeDate(y, m, Math.min(s.fromDay, daysInMonth(y, m))) }
  }
  // Último momento programado que ya ha llegado (hoy si ya es la hora; si no, hace 1–7 días).
  let start = addDays(clock.date, -((isoWeekdayOf(clock.date) - s.weekday + 7) % 7))
  if (!reached(clock, start, reminder.hour * 60 + reminder.minute)) start = addDays(start, -7)
  return { key: isoWeekKeyOf(start), from: start, to: addDays(start, 6), start }
}

/** Reloj local de una fecha de JavaScript (hora del equipo). */
export function clockOf(now: Date): ReminderClock {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return { date: `${y}-${m}-${d}`, minutes: now.getHours() * 60 + now.getMinutes() }
}

/** Momento (local) de creación del recordatorio; null si no se puede leer. */
function createdClock(r: Pick<Reminder, 'createdAt'>): ReminderClock | null {
  const t = Date.parse(r.createdAt)
  return Number.isFinite(t) ? clockOf(new Date(t)) : null
}

/**
 * Día del primer envío del periodo (a la hora `at`), o null si ese periodo no avisa. Normalmente es
 * `period.start`. Si el recordatorio se creó después de ese momento:
 * - Mensual: el primer aviso es la siguiente hora programada tras la creación (hoy si aún no ha
 *   llegado la hora; si no, mañana), siempre que caiga dentro del mes. Desde ahí, todo como siempre.
 * - Semanal: ese periodo no avisa (el siguiente, sí).
 */
function firstSendDay(r: Reminder, period: ReminderPeriod, at: number): ISODate | null {
  const created = createdClock(r)
  const start = period.start
  if (created === null || created.date < start || (created.date === start && created.minutes <= at)) return start
  if (r.schedule.kind === 'WEEKLY') return null
  const day = created.minutes <= at ? created.date : addDays(created.date, 1)
  return day <= period.to ? day : null
}

/**
 * Comprueba si el periodo está cubierto (la comprobación del módulo dice que ya está hecho). Solo se
 * llama para recordatorios con `check` y cuando algo iba a salir. Si lanza, el que llama decide (el
 * programador lo trata como «no cubierto»).
 */
export type IsCovered = (reminder: Reminder, period: ReminderPeriod) => boolean

/**
 * Qué hay que hacer ahora: `SEND` (enviar; `late` si va fuera de su hora) o `SKIP` (la comprobación
 * dice que el periodo ya está cubierto). Un elemento como mucho por recordatorio, en el orden de
 * `reminders`. Los recordatorios inactivos no dan nada.
 */
export function dueReminders(
  reminders: readonly Reminder[],
  events: readonly ReminderEvent[],
  clock: ReminderClock,
  isCovered: IsCovered
): DueReminder[] {
  const out: DueReminder[] = []
  for (const r of reminders) {
    if (!r.active) continue
    const period = periodOf(r, clock)
    const ev = events.find((e) => e.reminderId === r.id && e.periodKey === period.key) ?? null
    const at = r.hour * 60 + r.minute
    let send: { late: boolean } | null = null

    if (ev && ev.lastSentDate === clock.date) send = null
    else if (!ev || ev.sendCount === 0) {
      // Primer envío del periodo (también si el evento existe pero aún no ha salido nada).
      const first = firstSendDay(r, period, at)
      if (first === null) send = null
      // Semanal: el día del siguiente momento programado (antes de su hora) ya no sale el atrasado de
      // este periodo; a su hora sale el del periodo nuevo (así nunca hay dos envíos el mismo día).
      else if (r.schedule.kind === 'WEEKLY' && clock.date > period.to) send = null
      else if (ev && (ev.state === 'DONE' || ev.state === 'SKIPPED')) send = null
      else if (ev && (ev.state === 'READ' || ev.state === 'SNOOZED') && ev.snoozeUntil && !reached(clock, ev.snoozeUntil, at)) send = null
      else if (reached(clock, first, at)) {
        const late = clock.date > first || clock.minutes > at + LATE_GRACE_MINUTES
        send = { late }
      }
    } else {
      switch (ev.state) {
        case 'DONE':
        case 'SKIPPED':
          break
        case 'SENT':
          // Mensual: repetición diaria a su hora. Semanal: un envío por periodo.
          if (r.schedule.kind === 'MONTHLY' && reached(clock, clock.date, at)) send = { late: false }
          break
        case 'READ':
          if (r.schedule.kind === 'MONTHLY' && (!ev.snoozeUntil || clock.date >= ev.snoozeUntil) && reached(clock, clock.date, at))
            send = { late: false }
          break
        case 'SNOOZED':
          if (ev.snoozeUntil && clock.date >= ev.snoozeUntil && reached(clock, clock.date, at)) send = { late: false }
          break
      }
    }
    if (!send) continue
    if (r.check && isCovered(r, period)) out.push({ reminderId: r.id, periodKey: period.key, action: 'SKIP', late: false })
    else out.push({ reminderId: r.id, periodKey: period.key, action: 'SEND', late: send.late })
  }
  return out
}

/** Texto que se envía: el de Michael, tal cual, con « (atrasado)» si va fuera de su hora. */
export function reminderText(reminder: Pick<Reminder, 'message'>, late: boolean): string {
  return late ? `${reminder.message} (atrasado)` : reminder.message
}

/** Días que mira `nextAlertDay` hacia delante: cubre de sobra el siguiente periodo de un mensual. */
const NEXT_ALERT_DAYS = 62

/**
 * Día del próximo aviso (a la hora del recordatorio) si nadie lo marca antes, o null si está inactivo.
 * Usa las reglas de `dueReminders` día a día. No tiene en cuenta la comprobación del módulo, que se
 * hace al ir a enviar.
 */
export function nextAlertDay(reminder: Reminder, events: readonly ReminderEvent[], clock: ReminderClock): ISODate | null {
  const at = reminder.hour * 60 + reminder.minute
  for (let i = 0; i <= NEXT_ALERT_DAYS; i++) {
    const date = addDays(clock.date, i)
    const minutes = i === 0 ? Math.max(clock.minutes, at) : at
    if (dueReminders([reminder], events, { date, minutes }, () => false).length > 0) return date
  }
  return null
}
