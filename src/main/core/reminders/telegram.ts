// Cliente de la API de bots de Telegram (F8). Con `ollama.ts`, es el único sitio del proceso principal
// que habla por la red (lo comprueba tests/core/reglas.test.ts), y solo con `api.telegram.org`: la URL
// base es fija y no se siguen redirecciones (`redirect: 'error'`).
//
// - El token va solo en la ruta de la URL. Nunca aparece en errores, consola, auditoría ni en lo que
//   va a la interfaz: los errores llevan un código (`TelegramErrorCode`) y un mensaje en español, y
//   cualquier texto que venga de Telegram pasa por `redact` antes de usarse.
// - Tiempos de espera con AbortController: `REQUEST_TIMEOUT_MS` en las llamadas normales y, en
//   `getUpdates` (long polling), el `timeout` del servidor más un margen.
// - Métodos: getMe, sendMessage (con botones), answerCallbackQuery, editMessageReplyMarkup y getUpdates.
import {
  REMINDER_ACTION_LABELS,
  TelegramTokenSchema,
  type ReminderAction,
  type TelegramErrorCode
} from '@shared/core/reminders-types'

/** Única dirección a la que se habla. */
export const TELEGRAM_API = 'https://api.telegram.org'
export const REQUEST_TIMEOUT_MS = 15_000
/** Segundos que Telegram mantiene abierta una petición `getUpdates` sin novedades. */
export const POLL_TIMEOUT_S = 50
const POLL_MARGIN_MS = 15_000

export class TelegramError extends Error {
  constructor(
    readonly code: TelegramErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'TelegramError'
  }
}

/** Mensajes en español de cada código (los que no dependen de la respuesta). */
export const TELEGRAM_MESSAGES: Record<TelegramErrorCode, string> = {
  no_token: 'Falta el token del bot. Guárdalo en Ajustes › Recordatorios.',
  bad_token: 'Telegram no reconoce el token del bot. Revisa que lo hayas copiado entero de @BotFather.',
  unreachable: 'No se ha podido conectar con Telegram. Comprueba la conexión a internet.',
  timeout: 'Telegram no ha respondido a tiempo. Se volverá a intentar.',
  bad_response: 'Telegram ha devuelto una respuesta inesperada.',
  not_linked: 'Primero vincula tu chat de Telegram.'
}

// ---------------------------------------------------------------------------------------------------
// Tipos mínimos de la API (solo lo que se usa)
// ---------------------------------------------------------------------------------------------------

export interface TgChat {
  id: number
  type?: string
}

export interface TgMessage {
  message_id: number
  chat: TgChat
  text?: string
}

export interface TgCallbackQuery {
  id: string
  from: { id: number }
  message?: TgMessage
  data?: string
}

export interface TgUpdate {
  update_id: number
  message?: TgMessage
  callback_query?: TgCallbackQuery
}

export interface InlineButton {
  text: string
  callback_data: string
}
export type InlineKeyboard = InlineButton[][]

// ---------------------------------------------------------------------------------------------------
// Botones
// ---------------------------------------------------------------------------------------------------

export type CallbackAction = ReminderAction | 'NOOP'

/** `r:<eventId>:<acción>` (como mucho 64 bytes: un UUID y la acción caben de sobra). */
export function callbackData(eventId: string, action: CallbackAction): string {
  return `r:${eventId}:${action}`
}

export function parseCallbackData(data: unknown): { eventId: string; action: CallbackAction } | null {
  if (typeof data !== 'string') return null
  const m = /^r:([A-Za-z0-9_-]{1,50}):(READ|DONE|SNOOZE|NOOP)$/.exec(data)
  return m ? { eventId: m[1], action: m[2] as CallbackAction } : null
}

/** Botones de un recordatorio: Leído, Hecho y Recordar mañana. */
export function reminderKeyboard(eventId: string): InlineKeyboard {
  const actions: ReminderAction[] = ['READ', 'DONE', 'SNOOZE']
  return [actions.map((a) => ({ text: REMINDER_ACTION_LABELS[a], callback_data: callbackData(eventId, a) }))]
}

/** Un único botón que deja el mensaje con su estado (`✓ Hecho`…); pulsarlo no hace nada. */
export function stateKeyboard(eventId: string, label: string): InlineKeyboard {
  return [[{ text: label, callback_data: callbackData(eventId, 'NOOP') }]]
}

// ---------------------------------------------------------------------------------------------------
// Cliente
// ---------------------------------------------------------------------------------------------------

/** Quita el token de un texto (por si Telegram o la red lo repitieran). */
function redactWith(token: string, text: string): string {
  if (!token) return text
  const [id] = token.split(':')
  return text.split(token).join('…').split(`bot${id}`).join('bot…')
}

function shortText(s: string, max = 160): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

export interface TelegramClientOptions {
  requestTimeoutMs?: number
  pollTimeoutS?: number
}

export class TelegramClient {
  private readonly requestTimeoutMs: number
  private readonly pollTimeoutS: number

  constructor(
    private readonly token: string,
    opts: TelegramClientOptions = {}
  ) {
    this.requestTimeoutMs = opts.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.pollTimeoutS = opts.pollTimeoutS ?? POLL_TIMEOUT_S
  }

  /** Quita el token de un texto. */
  redact(text: string): string {
    return redactWith(this.token, text)
  }

  /** Llama a un método de la API y devuelve `result`. Lanza `TelegramError` (sin el token). */
  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    if (!TelegramTokenSchema.safeParse(this.token).success) throw new TelegramError('bad_token', TELEGRAM_MESSAGES.bad_token)
    if (!/^[A-Za-z]+$/.test(method)) throw new Error(`Método de Telegram no válido: ${method}`)
    const ctrl = new AbortController()
    let reason: 'timeout' | 'aborted' | null = null
    const timer = setTimeout(() => {
      reason = 'timeout'
      ctrl.abort()
    }, timeoutMs)
    const onAbort = (): void => {
      reason = 'aborted'
      ctrl.abort()
    }
    if (signal) {
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    }
    let status = 0
    let text = ''
    try {
      const res = await fetch(`${TELEGRAM_API}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: ctrl.signal
      })
      status = res.status
      text = await res.text()
    } catch {
      // El error de red puede llevar la URL (con el token): no se usa nada de él.
      if (reason === 'timeout') throw new TelegramError('timeout', TELEGRAM_MESSAGES.timeout)
      if (reason === 'aborted') throw new TelegramError('timeout', 'Petición a Telegram cancelada.')
      throw new TelegramError('unreachable', TELEGRAM_MESSAGES.unreachable)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    let json: { ok?: unknown; result?: unknown; description?: unknown; error_code?: unknown }
    try {
      json = JSON.parse(text) as typeof json
    } catch {
      throw new TelegramError('bad_response', TELEGRAM_MESSAGES.bad_response)
    }
    if (status === 401 || status === 404 || json.error_code === 401 || json.error_code === 404)
      throw new TelegramError('bad_token', TELEGRAM_MESSAGES.bad_token)
    if (json.ok === true) return json.result as T
    const desc = typeof json.description === 'string' ? shortText(this.redact(json.description)) : ''
    if (status === 403 || json.error_code === 403)
      throw new TelegramError('bad_response', 'El bot no puede escribirte: ¿lo has bloqueado o has borrado el chat? Vuelve a abrirlo en Telegram.')
    if (status === 429 || json.error_code === 429)
      throw new TelegramError('bad_response', 'Telegram pide esperar un poco antes de enviar más mensajes.')
    if (status === 409 || json.error_code === 409)
      throw new TelegramError('bad_response', 'Otro programa está leyendo los mensajes de este bot. Usa un bot solo para esta app.')
    throw new TelegramError('bad_response', desc ? `Telegram ha respondido con un error: ${desc}` : TELEGRAM_MESSAGES.bad_response)
  }

  /** Nombre del bot (`@usuario`) o null si no tiene. */
  async getMe(): Promise<{ username: string | null }> {
    const r = await this.call<{ username?: unknown }>('getMe', {}, this.requestTimeoutMs)
    return { username: typeof r?.username === 'string' ? `@${r.username}` : null }
  }

  /**
   * Envía un texto sin formato (con botones si se dan). Devuelve el id del mensaje. Con `signal` se puede
   * cancelar (al cerrar la app); entonces lanza `TelegramError` y no se sabe si llegó.
   */
  async sendMessage(chatId: number, text: string, keyboard?: InlineKeyboard, signal?: AbortSignal): Promise<number> {
    const body: Record<string, unknown> = { chat_id: chatId, text, disable_web_page_preview: true }
    if (keyboard) body.reply_markup = { inline_keyboard: keyboard }
    const r = await this.call<{ message_id?: unknown }>('sendMessage', body, this.requestTimeoutMs, signal)
    if (typeof r?.message_id !== 'number') throw new TelegramError('bad_response', TELEGRAM_MESSAGES.bad_response)
    return r.message_id
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.call('answerCallbackQuery', text ? { callback_query_id: callbackQueryId, text } : { callback_query_id: callbackQueryId }, this.requestTimeoutMs)
  }

  /** Cambia los botones de un mensaje (`null` los quita). */
  async editMessageReplyMarkup(chatId: number, messageId: number, keyboard: InlineKeyboard | null): Promise<void> {
    await this.call(
      'editMessageReplyMarkup',
      { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: keyboard ?? [] } },
      this.requestTimeoutMs
    )
  }

  /**
   * Novedades desde `offset` (long polling: Telegram espera hasta `POLL_TIMEOUT_S` segundos si no hay
   * nada). Pedir con `offset` confirma las anteriores. Solo mensajes y pulsaciones de botones.
   */
  async getUpdates(offset: number, signal?: AbortSignal): Promise<TgUpdate[]> {
    const r = await this.call<unknown>(
      'getUpdates',
      { offset, timeout: this.pollTimeoutS, allowed_updates: ['message', 'callback_query'] },
      this.pollTimeoutS * 1000 + POLL_MARGIN_MS,
      signal
    )
    if (!Array.isArray(r)) throw new TelegramError('bad_response', TELEGRAM_MESSAGES.bad_response)
    return r.filter((u): u is TgUpdate => !!u && typeof (u as TgUpdate).update_id === 'number')
  }
}
