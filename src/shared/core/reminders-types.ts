// Contrato de los recordatorios por Telegram (F8). Lo comparten el núcleo (programador, almacén,
// cliente de Telegram), los módulos (comprobaciones «ya está hecho») y la interfaz (Ajustes ›
// Recordatorios). Ver el plan de F8 y docs/EVOLUCION.md.
//
// Reglas que fija este contrato:
// - Los mensajes son genéricos: el texto lo escribe Michael y no se añade ningún dato de la base
//   (ni importes, ni saldos, ni nombres de cuentas). Telegram puede leerlos.
// - Desde el móvil solo se cambia el estado del recordatorio (Leído, Hecho, Recordar mañana).
//   Nada de lo que llega por Telegram escribe datos financieros.
// - Toda escritura (recordatorios, eventos, ajustes) pasa por la cola de escritura.
// - Horas locales del equipo. Semanas de lunes a domingo (clave ISO `YYYY-Www`).
import { z } from 'zod'
import type { ISODate } from '../types'

// ---------------------------------------------------------------------------------------------------
// Recordatorios
// ---------------------------------------------------------------------------------------------------

/**
 * Cuándo salta un recordatorio.
 * - `MONTHLY`: cada mes desde el día `fromDay` (1–28) a la hora fijada, y vuelve a avisar una vez al
 *   día hasta que se marque «Hecho» o acabe el mes (el mes siguiente es otro periodo).
 * - `WEEKLY`: una vez por semana, el día `weekday` (1 = lunes … 7 = domingo) a la hora fijada.
 */
export type ReminderSchedule = { kind: 'MONTHLY'; fromDay: number } | { kind: 'WEEKLY'; weekday: number }

/**
 * Comprobación opcional «ya está hecho»: la registra un módulo (`<módulo>.<id>`, por ejemplo
 * `finanzas.recurrenteCubierta` con `{ ruleId }`). Si dice que el periodo está cubierto, ese periodo
 * no se avisa (`SKIPPED`).
 */
export interface ReminderCheck {
  provider: string
  params: Record<string, string>
}

export interface Reminder {
  id: string
  /** Nombre corto para la lista de Ajustes (no se envía). */
  title: string
  /** Texto que llega al móvil, tal cual. */
  message: string
  schedule: ReminderSchedule
  /** Hora local 0–23 y minuto 0–59. */
  hour: number
  minute: number
  check: ReminderCheck | null
  active: boolean
  createdAt: string
  updatedAt: string
}

export const REMINDER_TITLE_MAX = 60
export const REMINDER_MESSAGE_MAX = 300

const ScheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('MONTHLY'), fromDay: z.number().int().min(1).max(28) }),
  z.object({ kind: z.literal('WEEKLY'), weekday: z.number().int().min(1).max(7) })
])

const CheckSchema = z.object({
  provider: z.string().regex(/^[a-z]+\.[A-Za-z][A-Za-z0-9]*$/),
  params: z.record(z.string(), z.string().max(100))
})

/** Alta (sin `id`) o edición (con `id`) desde Ajustes. */
export const ReminderInputSchema = z.object({
  id: z.string().min(1).optional(),
  title: z.string().trim().min(1, 'Ponle un nombre.').max(REMINDER_TITLE_MAX),
  message: z.string().trim().min(1, 'Escribe el texto del aviso.').max(REMINDER_MESSAGE_MAX),
  schedule: ScheduleSchema,
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  check: CheckSchema.nullable(),
  active: z.boolean()
})
export type ReminderInput = z.infer<typeof ReminderInputSchema>

// ---------------------------------------------------------------------------------------------------
// Eventos (un registro por recordatorio y periodo)
// ---------------------------------------------------------------------------------------------------

/**
 * - `SENT`: enviado y sin respuesta.
 * - `READ`: «Leído». En un mensual, no se repite ese día; al día siguiente vuelve a avisar.
 * - `DONE`: «Hecho». No se avisa más en ese periodo.
 * - `SNOOZED`: «Recordar mañana». Vuelve a avisar el día `snoozeUntil` a la hora fijada.
 * - `SKIPPED`: la comprobación del módulo dijo que ya estaba hecho. No se avisa en ese periodo.
 */
export type ReminderEventState = 'SENT' | 'READ' | 'DONE' | 'SNOOZED' | 'SKIPPED'

export interface ReminderEvent {
  id: string
  reminderId: string
  /** `YYYY-MM` en los mensuales, `YYYY-Www` (semana ISO) en los semanales. */
  periodKey: string
  state: ReminderEventState
  /** Envíos hechos en este periodo. */
  sendCount: number
  /** Día local del último envío (como mucho uno al día). */
  lastSentDate: ISODate | null
  snoozeUntil: ISODate | null
  /** Id del último mensaje enviado, para quitarle los botones al responder. */
  telegramMessageId: number | null
  updatedAt: string
}

/** Reloj local que recibe la lógica pura (nunca lee la hora por su cuenta). */
export interface ReminderClock {
  date: ISODate
  /** Minutos desde medianoche, hora local. */
  minutes: number
}

/** Resultado de `dueReminders`: qué hacer ahora con cada recordatorio. */
export interface DueReminder {
  reminderId: string
  periodKey: string
  action: 'SEND' | 'SKIP'
  /** El envío va fuera de su hora (el equipo estaba apagado): el mensaje lleva «(atrasado)». */
  late: boolean
}

/** Botones del mensaje. `callback_data` = `r:<eventId>:<acción>`. */
export type ReminderAction = 'READ' | 'DONE' | 'SNOOZE'
export const REMINDER_ACTION_LABELS: Record<ReminderAction, string> = {
  READ: 'Leído',
  DONE: 'Hecho',
  SNOOZE: 'Recordar mañana'
}

export interface ReminderHistoryItem {
  eventId: string
  reminderId: string
  title: string
  periodKey: string
  state: ReminderEventState
  sendCount: number
  lastSentDate: ISODate | null
  updatedAt: string
}

/** Opciones de una comprobación para el selector de Ajustes (p. ej. las reglas de transferencia). */
export interface ReminderCheckOption {
  provider: string
  label: string
  /** Nombre del único parámetro que se elige (p. ej. `ruleId`). */
  param: string
  choices: Array<{ value: string; label: string }>
}

// ---------------------------------------------------------------------------------------------------
// Telegram y segundo plano
// ---------------------------------------------------------------------------------------------------

export type TelegramErrorCode = 'no_token' | 'bad_token' | 'unreachable' | 'timeout' | 'bad_response' | 'not_linked'

export interface TelegramStatus {
  /** Hay token guardado en el `.env` de la carpeta de datos. */
  tokenSet: boolean
  /** Últimos 4 caracteres del token, para reconocerlo. Nunca el token entero. */
  tokenHint: string | null
  /** Nombre del bot (`@…`) si se pudo comprobar. */
  botUsername: string | null
  /** Hay un chat vinculado. */
  linked: boolean
  /** Envíos activados. */
  enabled: boolean
  /** Vinculación en curso: enviar `/start <code>` al bot antes de `expiresAt`. */
  linking: { code: string; expiresAt: string } | null
  lastError: { code: TelegramErrorCode; message: string } | null
}

export interface BackgroundSettings {
  /** Cerrar la ventana deja la app en la bandeja. */
  tray: boolean
  /** Abrir al iniciar sesión en Windows (oculta, en la bandeja). */
  openAtLogin: boolean
}

export const TelegramTokenSchema = z
  .string()
  .trim()
  .regex(/^\d{5,15}:[A-Za-z0-9_-]{30,50}$/, 'Ese no parece un token de bot de Telegram (número:letras).')

export const BackgroundSettingsPatchSchema = z
  .object({ tray: z.boolean(), openAtLogin: z.boolean() })
  .partial()
export type BackgroundSettingsPatch = z.infer<typeof BackgroundSettingsPatchSchema>

/** Métodos IPC del núcleo (`core:<método>`). */
export interface RemindersHandlers {
  'recordatorios.list': () => Reminder[]
  'recordatorios.save': (input: ReminderInput) => Promise<Reminder>
  'recordatorios.delete': (id: string) => Promise<void>
  /** Últimos eventos, del más nuevo al más antiguo (por defecto 20). */
  'recordatorios.history': (limit?: number) => ReminderHistoryItem[]
  'recordatorios.checks': () => ReminderCheckOption[]
  'telegram.status': () => TelegramStatus
  /** Guarda el token en el `.env` y comprueba el bot (`getMe`). */
  'telegram.setToken': (token: string) => Promise<TelegramStatus>
  'telegram.clearToken': () => Promise<TelegramStatus>
  /** Genera un código de un solo uso (10 minutos). La interfaz consulta `telegram.status`. */
  'telegram.linkStart': () => Promise<TelegramStatus>
  'telegram.unlink': () => Promise<TelegramStatus>
  'telegram.setEnabled': (enabled: boolean) => Promise<TelegramStatus>
  'telegram.test': () => Promise<TelegramStatus>
  'background.get': () => BackgroundSettings
  'background.save': (patch: BackgroundSettingsPatch) => Promise<BackgroundSettings>
}
