// Almacén de recordatorios (`core_reminders`, `core_reminder_events`, migración 1005) y de los ajustes
// de Telegram y de segundo plano (`core_settings`).
//
// - Lecturas síncronas desde la base en memoria (siempre la actual del contexto).
// - Escrituras por la cola, con etiquetas `core:recordatorios.*` y auditoría (salvo los datos técnicos:
//   el evento preparado antes de enviar y el `offset` de Telegram). La auditoría nunca lleva el texto
//   del mensaje (lo que llega al móvil): solo el nombre corto, el horario y el estado.
// - Ids nuevos con `randomUUID`.
import { randomUUID } from 'node:crypto'
import type { ISODate } from '@shared/types'
import { addDays } from '@shared/dates'
import {
  ReminderInputSchema,
  type BackgroundSettings,
  type Reminder,
  type ReminderAction,
  type ReminderEvent,
  type ReminderEventState,
  type ReminderHistoryItem,
  type ReminderInput
} from '@shared/core/reminders-types'
import { firstZodMessage } from '@shared/core/charts/schema'
import { audit } from '../audit'
import { coreOf, type CoreRef } from '../context'
import { readSetting, writeSetting, deleteSetting } from '../coreSettings'
import type { Db } from '../db'
import { UserError } from '../errors'

interface ReminderRow {
  id: string
  title: string
  message: string
  kind: 'MONTHLY' | 'WEEKLY'
  from_day: number | null
  weekday: number | null
  hour: number
  minute: number
  check_provider: string | null
  check_params: string | null
  active: number
  created_at: string
  updated_at: string
}

interface EventRow {
  id: string
  reminder_id: string
  period_key: string
  state: ReminderEventState
  send_count: number
  last_sent_date: string | null
  snooze_until: string | null
  telegram_message_id: number | null
  updated_at: string
}

function parseParams(text: string | null): Record<string, string> {
  if (!text) return {}
  try {
    const v = JSON.parse(text) as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Record<string, string> = {}
    for (const [k, x] of Object.entries(v)) if (typeof x === 'string') out[k] = x
    return out
  } catch {
    return {}
  }
}

const rowToReminder = (r: ReminderRow): Reminder => ({
  id: r.id,
  title: r.title,
  message: r.message,
  schedule: r.kind === 'MONTHLY' ? { kind: 'MONTHLY', fromDay: r.from_day ?? 1 } : { kind: 'WEEKLY', weekday: r.weekday ?? 7 },
  hour: r.hour,
  minute: r.minute,
  check: r.check_provider ? { provider: r.check_provider, params: parseParams(r.check_params) } : null,
  active: r.active === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const rowToEvent = (r: EventRow): ReminderEvent => ({
  id: r.id,
  reminderId: r.reminder_id,
  periodKey: r.period_key,
  state: r.state,
  sendCount: r.send_count,
  lastSentDate: r.last_sent_date,
  snoozeUntil: r.snooze_until,
  telegramMessageId: r.telegram_message_id,
  updatedAt: r.updated_at
})

/** Lo que se audita de un recordatorio: todo menos el texto del mensaje. */
function auditView(r: Reminder | null): unknown {
  if (!r) return null
  return { title: r.title, schedule: r.schedule, hour: r.hour, minute: r.minute, check: r.check, active: r.active }
}

/** Lo que se audita de un evento (no lleva texto). */
function eventAuditView(e: ReminderEvent | null): unknown {
  if (!e) return null
  return { reminderId: e.reminderId, periodKey: e.periodKey, state: e.state, sendCount: e.sendCount, lastSentDate: e.lastSentDate, snoozeUntil: e.snoozeUntil }
}

// ---------------------------------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------------------------------

export function listReminders(db: Db): Reminder[] {
  return db.all<ReminderRow>('SELECT * FROM core_reminders ORDER BY created_at, rowid').map(rowToReminder)
}

export function getReminder(db: Db, id: string): Reminder | null {
  const r = db.get<ReminderRow>('SELECT * FROM core_reminders WHERE id = ?', [id])
  return r ? rowToReminder(r) : null
}

export function getEvent(db: Db, id: string): ReminderEvent | null {
  const r = db.get<EventRow>('SELECT * FROM core_reminder_events WHERE id = ?', [id])
  return r ? rowToEvent(r) : null
}

export function findEvent(db: Db, reminderId: string, periodKey: string): ReminderEvent | null {
  const r = db.get<EventRow>('SELECT * FROM core_reminder_events WHERE reminder_id = ? AND period_key = ?', [reminderId, periodKey])
  return r ? rowToEvent(r) : null
}

/** Eventos de unos periodos (los en curso: el mes y la semana de hoy). */
export function eventsForPeriods(db: Db, periodKeys: readonly string[]): ReminderEvent[] {
  if (periodKeys.length === 0) return []
  const marks = periodKeys.map(() => '?').join(', ')
  return db.all<EventRow>(`SELECT * FROM core_reminder_events WHERE period_key IN (${marks})`, [...periodKeys]).map(rowToEvent)
}

/** Últimos eventos, del más nuevo al más antiguo. */
export function reminderHistory(db: Db, limit = 20): ReminderHistoryItem[] {
  const n = Math.min(Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 20)), 200)
  return db
    .all<EventRow & { title: string }>(
      // Los eventos preparados para un envío que aún no ha salido (SENT con 0 envíos) no se enseñan.
      `SELECT e.*, r.title AS title FROM core_reminder_events e JOIN core_reminders r ON r.id = e.reminder_id
       WHERE NOT (e.state = 'SENT' AND e.send_count = 0)
       ORDER BY e.updated_at DESC, e.rowid DESC LIMIT ${n}`
    )
    .map((r) => ({
      eventId: r.id,
      reminderId: r.reminder_id,
      title: r.title,
      periodKey: r.period_key,
      state: r.state,
      sendCount: r.send_count,
      lastSentDate: r.last_sent_date,
      updatedAt: r.updated_at
    }))
}

// ---------------------------------------------------------------------------------------------------
// Recordatorios: alta, edición y borrado
// ---------------------------------------------------------------------------------------------------

export interface SaveReminderOptions {
  /** Comprueba la comprobación elegida (proveedor registrado y parámetro). Lanza `UserError` si no vale. */
  validateCheck?: (check: NonNullable<ReminderInput['check']>) => void
  now?: () => string
  newId?: () => string
}

export function saveReminder(ref: CoreRef, input: ReminderInput, opts: SaveReminderOptions = {}): Promise<Reminder> {
  const ctx = coreOf(ref)
  const r = ReminderInputSchema.safeParse(input)
  if (!r.success) return Promise.reject(new UserError(firstZodMessage(r.error, 'Recordatorio no válido.')))
  const data = r.data
  try {
    if (data.check) opts.validateCheck?.(data.check)
  } catch (e) {
    return Promise.reject(e)
  }
  const label = data.id ? 'core:recordatorios.update' : 'core:recordatorios.create'
  return ctx.queue.enqueue(label, () => {
    const db = ctx.db
    const ts = opts.now?.() ?? new Date().toISOString()
    const s = data.schedule
    const cols = {
      title: data.title,
      message: data.message,
      kind: s.kind,
      from_day: s.kind === 'MONTHLY' ? s.fromDay : null,
      weekday: s.kind === 'WEEKLY' ? s.weekday : null,
      hour: data.hour,
      minute: data.minute,
      check_provider: data.check?.provider ?? null,
      check_params: data.check ? JSON.stringify(data.check.params) : null,
      active: data.active ? 1 : 0
    }
    if (data.id) {
      const before = getReminder(db, data.id)
      if (!before) throw new UserError('Ese recordatorio ya no existe.')
      db.run(
        `UPDATE core_reminders SET title = ?, message = ?, kind = ?, from_day = ?, weekday = ?, hour = ?, minute = ?,
           check_provider = ?, check_params = ?, active = ?, updated_at = ? WHERE id = ?`,
        [cols.title, cols.message, cols.kind, cols.from_day, cols.weekday, cols.hour, cols.minute, cols.check_provider, cols.check_params, cols.active, ts, data.id]
      )
      const after = getReminder(db, data.id)!
      audit(db, 'core_reminders', data.id, 'update', `Recordatorio «${after.title}»`, auditView(before), auditView(after))
      return after
    }
    const id = opts.newId?.() ?? randomUUID()
    db.run(
      `INSERT INTO core_reminders (id, title, message, kind, from_day, weekday, hour, minute, check_provider, check_params, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, cols.title, cols.message, cols.kind, cols.from_day, cols.weekday, cols.hour, cols.minute, cols.check_provider, cols.check_params, cols.active, ts, ts]
    )
    const after = getReminder(db, id)!
    audit(db, 'core_reminders', id, 'create', `Recordatorio «${after.title}»`, null, auditView(after))
    return after
  })
}

/** Borra un recordatorio y su historial (ON DELETE CASCADE). */
export function deleteReminder(ref: CoreRef, id: string): Promise<void> {
  const ctx = coreOf(ref)
  if (typeof id !== 'string' || !id) return Promise.reject(new UserError('Falta el recordatorio.'))
  return ctx.queue.enqueue('core:recordatorios.delete', () => {
    const db = ctx.db
    const before = getReminder(db, id)
    if (!before) throw new UserError('Ese recordatorio ya no existe.')
    db.run('DELETE FROM core_reminder_events WHERE reminder_id = ?', [id])
    db.run('DELETE FROM core_reminders WHERE id = ?', [id])
    audit(db, 'core_reminders', id, 'delete', `Recordatorio «${before.title}»`, auditView(before), null)
  })
}

// ---------------------------------------------------------------------------------------------------
// Eventos: envío, salto y botones
// ---------------------------------------------------------------------------------------------------

/** Apunta que la comprobación del módulo dijo «ya está hecho» en ese periodo. */
export function recordSkip(ref: CoreRef, reminderId: string, periodKey: string, now: () => string = () => new Date().toISOString()): Promise<void> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.saltar', () => {
    const db = ctx.db
    if (!getReminder(db, reminderId)) return
    const before = findEvent(db, reminderId, periodKey)
    if (before && (before.state === 'DONE' || before.state === 'SKIPPED')) return
    const ts = now()
    if (before) db.run("UPDATE core_reminder_events SET state = 'SKIPPED', snooze_until = NULL, updated_at = ? WHERE id = ?", [ts, before.id])
    else
      db.run(
        "INSERT INTO core_reminder_events (id, reminder_id, period_key, state, send_count, updated_at) VALUES (?, ?, ?, 'SKIPPED', 0, ?)",
        [randomUUID(), reminderId, periodKey, ts]
      )
    const after = findEvent(db, reminderId, periodKey)!
    audit(db, 'core_reminder_events', after.id, 'skip', 'Recordatorio no enviado: ya estaba hecho', eventAuditView(before), eventAuditView(after))
  })
}

/**
 * Crea el evento del periodo (`SENT` sin envíos) antes de enviar y devuelve su id, que es el que va en
 * los botones. Así, si Telegram entrega el mensaje pero la respuesta no llega (tiempo de espera), sus
 * botones siguen funcionando. Si ya existe, devuelve el suyo. Sin auditoría: la lleva el envío.
 */
export function prepareEvent(ref: CoreRef, reminderId: string, periodKey: string, now: () => string = () => new Date().toISOString()): Promise<string | null> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.preparar', () => {
    const db = ctx.db
    if (!getReminder(db, reminderId)) return null
    const ev = findEvent(db, reminderId, periodKey)
    if (ev) return ev.id
    const id = randomUUID()
    db.run(
      "INSERT INTO core_reminder_events (id, reminder_id, period_key, state, send_count, updated_at) VALUES (?, ?, ?, 'SENT', 0, ?)",
      [id, reminderId, periodKey, now()]
    )
    return id
  })
}

export interface SentRecord {
  /** Id del evento (el que ya existía o uno nuevo, el mismo que va en los botones). */
  eventId: string
  reminderId: string
  periodKey: string
  date: ISODate
  messageId: number | null
}

/**
 * Apunta un envío que ya ha salido bien: un envío más, `lastSentDate` y el id del mensaje. El estado
 * pasa a `SENT`, salvo que mientras tanto se haya pulsado «Hecho» (o se haya saltado): eso se respeta.
 */
export function recordSent(ref: CoreRef, rec: SentRecord, now: () => string = () => new Date().toISOString()): Promise<ReminderEvent | null> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.enviado', () => {
    const db = ctx.db
    if (!getReminder(db, rec.reminderId)) return null
    const before = findEvent(db, rec.reminderId, rec.periodKey)
    const ts = now()
    if (before) {
      const final = before.state === 'DONE' || before.state === 'SKIPPED'
      db.run(
        `UPDATE core_reminder_events SET state = ?, send_count = send_count + 1, last_sent_date = ?, snooze_until = ?,
           telegram_message_id = ?, updated_at = ? WHERE id = ?`,
        [final ? before.state : 'SENT', rec.date, final ? before.snoozeUntil : null, rec.messageId, ts, before.id]
      )
    } else
      db.run(
        `INSERT INTO core_reminder_events (id, reminder_id, period_key, state, send_count, last_sent_date, telegram_message_id, updated_at)
         VALUES (?, ?, ?, 'SENT', 1, ?, ?, ?)`,
        [rec.eventId, rec.reminderId, rec.periodKey, rec.date, rec.messageId, ts]
      )
    const after = findEvent(db, rec.reminderId, rec.periodKey)!
    audit(db, 'core_reminder_events', after.id, 'send', 'Recordatorio enviado por Telegram', eventAuditView(before), eventAuditView(after))
    return after
  })
}

const ACTION_STATE: Record<ReminderAction, ReminderEventState> = { READ: 'READ', DONE: 'DONE', SNOOZE: 'SNOOZED' }
const ACTION_SUMMARY: Record<ReminderAction, string> = {
  READ: 'Recordatorio marcado como leído desde Telegram',
  DONE: 'Recordatorio marcado como hecho desde Telegram',
  SNOOZE: 'Recordatorio aplazado a mañana desde Telegram'
}

export type ActionResult = { kind: 'missing' } | { kind: 'final'; event: ReminderEvent } | { kind: 'applied'; event: ReminderEvent }

/**
 * Botón del mensaje. «Leído» y «Recordar mañana» guardan en `snoozeUntil` el día siguiente a `today`
 * (nada antes de ese día); «Hecho» cierra el periodo. Un evento ya `DONE` o `SKIPPED` no cambia.
 */
export function applyAction(ref: CoreRef, eventId: string, action: ReminderAction, today: ISODate, now: () => string = () => new Date().toISOString()): Promise<ActionResult> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue(`core:recordatorios.${action === 'SNOOZE' ? 'aplazar' : action === 'DONE' ? 'hecho' : 'leido'}`, (): ActionResult => {
    const db = ctx.db
    const before = getEvent(db, eventId)
    if (!before) return { kind: 'missing' }
    if (before.state === 'DONE' || before.state === 'SKIPPED') return { kind: 'final', event: before }
    const state = ACTION_STATE[action]
    const until = action === 'DONE' ? null : addDays(today, 1)
    db.run('UPDATE core_reminder_events SET state = ?, snooze_until = ?, updated_at = ? WHERE id = ?', [state, until, now(), eventId])
    const after = getEvent(db, eventId)!
    audit(db, 'core_reminder_events', eventId, 'update', ACTION_SUMMARY[action], eventAuditView(before), eventAuditView(after))
    return { kind: 'applied', event: after }
  })
}

// ---------------------------------------------------------------------------------------------------
// Ajustes (`core_settings`)
// ---------------------------------------------------------------------------------------------------

export const REMINDER_SETTING_KEYS = {
  telegramEnabled: 'telegram.enabled',
  telegramChatId: 'telegram.chatId',
  telegramUpdateOffset: 'telegram.updateOffset',
  tray: 'app.tray',
  openAtLogin: 'app.openAtLogin'
} as const

export interface TelegramSettings {
  enabled: boolean
  chatId: number | null
}

export function readTelegramSettings(db: Db): TelegramSettings {
  const enabled = readSetting(db, REMINDER_SETTING_KEYS.telegramEnabled)
  const chat = readSetting(db, REMINDER_SETTING_KEYS.telegramChatId)
  const chatId = typeof chat === 'number' && Number.isSafeInteger(chat) ? chat : null
  return { enabled: enabled === true && chatId !== null, chatId }
}

/**
 * Siguiente `offset` de `getUpdates` guardado para un bot (el número antes de «:» en su token; no es
 * secreto). Con otro bot, o si no hay nada guardado, 0.
 */
export function readUpdateOffset(db: Db, botId: string): number {
  const v = readSetting(db, REMINDER_SETTING_KEYS.telegramUpdateOffset)
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 0
  const { bot, offset } = v as { bot?: unknown; offset?: unknown }
  return bot === botId && typeof offset === 'number' && Number.isSafeInteger(offset) && offset > 0 ? offset : 0
}

/**
 * Guarda el `offset` de `getUpdates` (por la cola) para que, tras reiniciar, no se vuelva a atender
 * una pulsación ya atendida. Solo si avanza. Sin auditoría: es un dato técnico, no un cambio de Michael.
 */
export function saveUpdateOffset(ref: CoreRef, botId: string, offset: number): Promise<void> {
  const ctx = coreOf(ref)
  if (!botId || !Number.isSafeInteger(offset) || offset <= 0) return Promise.resolve()
  return ctx.queue.enqueue('core:recordatorios.offset', () => {
    if (offset <= readUpdateOffset(ctx.db, botId)) return
    writeSetting(ctx.db, REMINDER_SETTING_KEYS.telegramUpdateOffset, { bot: botId, offset })
  })
}

export function readBackgroundSettings(db: Db): BackgroundSettings {
  return {
    tray: readSetting(db, REMINDER_SETTING_KEYS.tray) === true,
    openAtLogin: readSetting(db, REMINDER_SETTING_KEYS.openAtLogin) === true
  }
}

/**
 * Vincula un chat: guarda el `chatId`, activa los envíos y, si nunca se ha elegido nada de la bandeja,
 * la activa (por defecto activada al vincular, según el plan). Devuelve si cambió la bandeja.
 */
export function linkChat(ref: CoreRef, chatId: number): Promise<{ trayChanged: boolean }> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.vincular', () => {
    const db = ctx.db
    const before = readTelegramSettings(db)
    const ts = new Date().toISOString()
    writeSetting(db, REMINDER_SETTING_KEYS.telegramChatId, chatId, ts)
    writeSetting(db, REMINDER_SETTING_KEYS.telegramEnabled, true, ts)
    const trayChanged = readSetting(db, REMINDER_SETTING_KEYS.tray) === undefined
    if (trayChanged) writeSetting(db, REMINDER_SETTING_KEYS.tray, true, ts)
    // El id del chat no se audita: solo que hay uno.
    audit(db, 'core_settings', 'telegram', 'update', 'Telegram vinculado', { linked: before.chatId !== null, enabled: before.enabled }, { linked: true, enabled: true })
    return { trayChanged }
  })
}

export function unlinkChat(ref: CoreRef): Promise<void> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.desvincular', () => {
    const db = ctx.db
    const before = readTelegramSettings(db)
    if (before.chatId === null && readSetting(db, REMINDER_SETTING_KEYS.telegramEnabled) === undefined) return
    deleteSetting(db, REMINDER_SETTING_KEYS.telegramChatId)
    deleteSetting(db, REMINDER_SETTING_KEYS.telegramEnabled)
    audit(db, 'core_settings', 'telegram', 'update', 'Telegram desvinculado', { linked: before.chatId !== null, enabled: before.enabled }, { linked: false, enabled: false })
  })
}

export function setTelegramEnabled(ref: CoreRef, enabled: boolean): Promise<void> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.activar', () => {
    const db = ctx.db
    const before = readTelegramSettings(db)
    if (enabled && before.chatId === null) throw new UserError('Primero vincula tu chat de Telegram.')
    if (before.enabled === enabled) return
    writeSetting(db, REMINDER_SETTING_KEYS.telegramEnabled, enabled)
    audit(db, 'core_settings', 'telegram', 'update', enabled ? 'Recordatorios por Telegram activados' : 'Recordatorios por Telegram desactivados', { enabled: before.enabled }, { enabled })
  })
}

export function saveBackgroundSettings(ref: CoreRef, patch: Partial<BackgroundSettings>): Promise<BackgroundSettings> {
  const ctx = coreOf(ref)
  return ctx.queue.enqueue('core:recordatorios.segundo-plano', () => {
    const db = ctx.db
    const before = readBackgroundSettings(db)
    const ts = new Date().toISOString()
    // Se guarda también si coincide con el valor por defecto pero nunca se había elegido: así vincular
    // Telegram ya no activa la bandeja por su cuenta (ver `linkChat`).
    for (const [field, key] of [['tray', REMINDER_SETTING_KEYS.tray], ['openAtLogin', REMINDER_SETTING_KEYS.openAtLogin]] as const) {
      const v = patch[field]
      if (v === undefined || readSetting(db, key) === v) continue
      writeSetting(db, key, v, ts)
    }
    const after = readBackgroundSettings(db)
    const changed = after.tray !== before.tray || after.openAtLogin !== before.openAtLogin
    if (changed) audit(db, 'core_settings', 'app', 'update', 'Bandeja y arranque con Windows', before, after)
    return after
  })
}
