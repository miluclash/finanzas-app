// Bot de Telegram de la app (F8): token, estado, vinculación, lectura de novedades (long polling) y
// botones de los mensajes. La red la hace solo `telegram.ts`.
//
// - Token: en `<carpeta de datos>/.env` como `TELEGRAM_BOT_TOKEN` (ver `envTokenStore`). A la interfaz
//   solo llegan sus 4 últimos caracteres (`tokenHint`).
// - Vincular: `linkStart` genera un código de un solo uso que vale 10 minutos en hora real (solo en
//   memoria; caducado, se borra del estado). Un
//   `/start <código>` correcto desde un chat privado guarda ese chat (por la cola).
// - Todo lo que llega de otro chat se ignora. Una pulsación de un evento que no existe se responde sin
//   hacer nada. Nada de lo que llega por Telegram toca datos financieros: solo el estado del evento.
// - El long polling solo corre con token (un solo bucle a la vez); los envíos, solo si están activados
//   y hay chat vinculado. El `offset` de `getUpdates` se guarda en `core_settings`
//   (`telegram.updateOffset`, por la cola) cada vez que avanza, para no repetir pulsaciones al reiniciar.
// - Errores de Telegram (red, token…): van a `lastError` del estado, no se lanzan a la interfaz. Lo que
//   falta por parte de Michael (token con mal formato, sin vincular…) sí se lanza como `UserError`.
import { randomInt } from 'node:crypto'
import { TelegramTokenSchema, type ReminderEventState, type TelegramErrorCode, type TelegramStatus } from '@shared/core/reminders-types'
import { firstZodMessage } from '@shared/core/charts/schema'
import { clockOf } from '@shared/core/reminders/schedule'
import { coreOf, type CoreContext, type CoreRef } from '../context'
import { readEnvVar, writeEnvVar } from '../envFile'
import { UserError } from '../errors'
import { applyAction, linkChat, readTelegramSettings, readUpdateOffset, saveUpdateOffset, setTelegramEnabled, unlinkChat } from './store'
import {
  TELEGRAM_MESSAGES,
  TelegramClient,
  TelegramError,
  parseCallbackData,
  reminderKeyboard,
  stateKeyboard,
  type TgCallbackQuery,
  type TgMessage,
  type TgUpdate
} from './telegram'

export const TELEGRAM_TOKEN_VAR = 'TELEGRAM_BOT_TOKEN'
export const LINK_CODE_TTL_MS = 10 * 60_000
const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const LINK_CODE_LENGTH = 6
const BACKOFF_MIN_MS = 5_000
const BACKOFF_MAX_MS = 60_000

/** Dónde vive el token. */
export interface TokenStore {
  get(): string | null
  set(token: string): void
  clear(): void
}

/** Id del bot: el número antes de «:» en el token (no es secreto; sirve para saber de qué bot es el `offset`). */
function botIdOf(token: string): string {
  return token.split(':')[0]
}

/** Token en el `.env` de la carpeta de datos. */
export function envTokenStore(file: string): TokenStore {
  return {
    get: () => readEnvVar(file, TELEGRAM_TOKEN_VAR),
    set: (token) => writeEnvVar(file, TELEGRAM_TOKEN_VAR, token),
    clear: () => writeEnvVar(file, TELEGRAM_TOKEN_VAR, null)
  }
}

/** Token solo en memoria (tests y bases sin carpeta de datos). */
export function memoryTokenStore(initial: string | null = null): TokenStore {
  let t = initial
  return {
    get: () => t,
    set: (token) => {
      t = token
    },
    clear: () => {
      t = null
    }
  }
}

/** Etiqueta del único botón que queda en un mensaje ya respondido. */
const STATE_LABEL: Record<ReminderEventState, string> = {
  SENT: '✓ Enviado',
  READ: '✓ Leído',
  DONE: '✓ Hecho',
  SNOOZED: '↻ Mañana te lo recuerdo',
  SKIPPED: '✓ Ya estaba hecho'
}

const ANSWER: Record<ReminderEventState, string> = {
  SENT: 'Enviado',
  READ: 'Leído. Mañana te lo vuelvo a recordar si sigue pendiente.',
  DONE: '¡Hecho!',
  SNOOZED: 'Te lo recuerdo mañana.',
  SKIPPED: 'Ya estaba hecho.'
}

export interface TelegramBotOptions {
  tokens: TokenStore
  /** Cliente para un token (en tests, uno que use un `fetch` falso). */
  client?: (token: string) => TelegramClient
  /**
   * Hora de los recordatorios: el día de una pulsación («mañana», el día silenciado por «Leído»). En
   * desarrollo puede ir desplazada (`RECORDATORIOS_AHORA`), igual que la del programador.
   */
  now?: () => Date
  /** Hora real: caducidad del código de vinculación (la pantalla la compara con su reloj). */
  realNow?: () => Date
  /** Se llama al vincular un chat; `trayChanged` si se ha activado la bandeja por defecto. */
  onLinked?: (trayChanged: boolean) => void
  /** Espera entre reintentos del long polling (en tests, 0). */
  backoff?: (attempt: number) => number
}

export class TelegramBot {
  private readonly ctx: CoreContext
  private readonly tokens: TokenStore
  private readonly makeClient: (token: string) => TelegramClient
  private readonly now: () => Date
  private readonly realNow: () => Date
  private botUsername: string | null = null
  private usernameFor: string | null = null
  private lastError: { code: TelegramErrorCode; message: string } | null = null
  private linking: { code: string; expiresAt: string } | null = null
  /** Siguiente `offset` de `getUpdates` y bot al que corresponde (se lee de la base al empezar). */
  private offset = 0
  private offsetFor: string | null = null
  private polling = false
  private pollAbort: AbortController | null = null
  private loop: Promise<void> | null = null
  private wake: (() => void) | null = null

  constructor(
    ref: CoreRef,
    private readonly opts: TelegramBotOptions
  ) {
    this.ctx = coreOf(ref)
    this.tokens = opts.tokens
    this.makeClient = opts.client ?? ((t) => new TelegramClient(t))
    this.now = opts.now ?? (() => new Date())
    this.realNow = opts.realNow ?? (() => new Date())
  }

  /** Código de vinculación en curso; uno caducado se borra. */
  private activeLinking(): { code: string; expiresAt: string } | null {
    if (this.linking && Date.parse(this.linking.expiresAt) <= this.realNow().getTime()) this.linking = null
    return this.linking
  }

  private token(): string | null {
    try {
      return this.tokens.get()
    } catch {
      return null
    }
  }

  private client(): TelegramClient {
    const t = this.token()
    if (!t) throw new UserError(TELEGRAM_MESSAGES.no_token)
    return this.makeClient(t)
  }

  private setError(e: unknown): TelegramError | null {
    if (e instanceof TelegramError) {
      this.lastError = { code: e.code, message: e.message }
      return e
    }
    return null
  }

  /** Chat vinculado (null si no hay). */
  chatId(): number | null {
    return readTelegramSettings(this.ctx.db).chatId
  }

  /** Hay token, chat vinculado y envíos activados. */
  canSend(): boolean {
    const s = readTelegramSettings(this.ctx.db)
    return !!this.token() && s.enabled && s.chatId !== null
  }

  status(): TelegramStatus {
    const token = this.token()
    const s = readTelegramSettings(this.ctx.db)
    return {
      tokenSet: !!token,
      tokenHint: token ? token.slice(-4) : null,
      botUsername: token && this.usernameFor === token.slice(-4) ? this.botUsername : null,
      linked: s.chatId !== null,
      enabled: s.enabled,
      linking: token ? this.activeLinking() : null,
      lastError: this.lastError
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Acciones de Ajustes
  // -------------------------------------------------------------------------------------------------

  /** Comprueba el token con `getMe` y lo guarda. Si Telegram no lo reconoce, no se guarda. */
  async setToken(raw: string): Promise<TelegramStatus> {
    const r = TelegramTokenSchema.safeParse(raw)
    if (!r.success) throw new UserError(firstZodMessage(r.error, 'Token no válido.'))
    const token = r.data
    const previous = this.token()
    let username: string | null = null
    let error: TelegramError | null = null
    try {
      username = (await this.makeClient(token).getMe()).username
    } catch (e) {
      if (e instanceof TelegramError && e.code === 'bad_token') throw new UserError(e.message)
      error = e instanceof TelegramError ? e : new TelegramError('unreachable', TELEGRAM_MESSAGES.unreachable)
    }
    try {
      this.tokens.set(token)
    } catch (e) {
      throw new UserError(e instanceof Error ? e.message : 'No se ha podido guardar el token.')
    }
    if (previous && previous !== token) {
      this.linking = null
      await unlinkChat(this.ctx)
    }
    this.botUsername = username
    this.usernameFor = token.slice(-4)
    this.lastError = error ? { code: error.code, message: error.message } : null
    // El `offset` se vuelve a leer de la base para el bot de este token (con otro bot, 0).
    this.offsetFor = null
    this.restartPolling()
    return this.status()
  }

  /** Quita el token del `.env` y desvincula (con otro bot habría que vincular de nuevo). */
  async clearToken(): Promise<TelegramStatus> {
    try {
      this.tokens.clear()
    } catch (e) {
      throw new UserError(e instanceof Error ? e.message : 'No se ha podido quitar el token.')
    }
    this.linking = null
    this.botUsername = null
    this.usernameFor = null
    this.lastError = null
    await this.stopPolling()
    await unlinkChat(this.ctx)
    return this.status()
  }

  /** Código de un solo uso (10 minutos) para enviar `/start <código>` al bot. */
  async linkStart(): Promise<TelegramStatus> {
    if (!this.token()) throw new UserError(TELEGRAM_MESSAGES.no_token)
    let code = ''
    for (let i = 0; i < LINK_CODE_LENGTH; i++) code += LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)]
    this.linking = { code, expiresAt: new Date(this.realNow().getTime() + LINK_CODE_TTL_MS).toISOString() }
    if (this.lastError?.code === 'not_linked') this.lastError = null
    this.ensurePolling()
    return this.status()
  }

  async unlink(): Promise<TelegramStatus> {
    this.linking = null
    await unlinkChat(this.ctx)
    return this.status()
  }

  async setEnabled(enabled: boolean): Promise<TelegramStatus> {
    if (typeof enabled !== 'boolean') throw new UserError('Valor no válido.')
    await setTelegramEnabled(this.ctx, enabled)
    return this.status()
  }

  /** Mensaje de prueba al chat vinculado. Si falla, el error queda en `lastError`. */
  async test(): Promise<TelegramStatus> {
    const chatId = this.chatId()
    if (chatId === null) throw new UserError(TELEGRAM_MESSAGES.not_linked)
    try {
      await this.client().sendMessage(chatId, 'Mensaje de prueba: los recordatorios llegarán a este chat.')
      this.lastError = null
    } catch (e) {
      if (!this.setError(e)) throw e
    }
    return this.status()
  }

  // -------------------------------------------------------------------------------------------------
  // Envíos del programador
  // -------------------------------------------------------------------------------------------------

  /**
   * Envía un recordatorio con sus botones al chat vinculado y devuelve el id del mensaje. Si falla,
   * deja el error en `lastError` y lanza `TelegramError`.
   */
  async sendReminder(text: string, eventId: string, signal?: AbortSignal): Promise<number> {
    const chatId = this.chatId()
    if (chatId === null) throw new TelegramError('not_linked', TELEGRAM_MESSAGES.not_linked)
    const token = this.token()
    if (!token) throw new TelegramError('no_token', TELEGRAM_MESSAGES.no_token)
    try {
      const id = await this.makeClient(token).sendMessage(chatId, text, reminderKeyboard(eventId), signal)
      if (this.lastError && this.lastError.code !== 'bad_token') this.lastError = null
      return id
    } catch (e) {
      this.setError(e)
      throw e
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Novedades (long polling)
  // -------------------------------------------------------------------------------------------------

  /** Atiende una novedad de Telegram. No lanza: lo que falla se apunta en consola sin datos. */
  async handleUpdate(u: TgUpdate): Promise<void> {
    try {
      if (u.callback_query) await this.handleCallback(u.callback_query)
      else if (u.message) await this.handleMessage(u.message)
    } catch (e) {
      console.warn('[telegram] No se ha podido atender una novedad:', e instanceof Error ? e.name : 'error')
    }
  }

  private async handleMessage(m: TgMessage): Promise<void> {
    const text = typeof m.text === 'string' ? m.text.trim() : ''
    const link = this.activeLinking()
    const start = /^\/start(?:@\w+)?\s+([A-Za-z0-9]{4,12})$/.exec(text)
    if (!link || !start || m.chat?.type !== 'private' || typeof m.chat.id !== 'number') return
    if (start[1].toUpperCase() !== link.code) return
    this.linking = null
    const { trayChanged } = await linkChat(this.ctx, m.chat.id)
    this.lastError = null
    this.opts.onLinked?.(trayChanged)
    try {
      await this.client().sendMessage(m.chat.id, 'Listo: los recordatorios llegarán a este chat.')
    } catch (e) {
      this.setError(e)
    }
  }

  private async handleCallback(q: TgCallbackQuery): Promise<void> {
    const linked = this.chatId()
    const chat = q.message?.chat?.id ?? q.from?.id
    if (linked === null || chat !== linked) return
    const client = this.client()
    const parsed = parseCallbackData(q.data)
    const answer = async (text?: string): Promise<void> => {
      try {
        await client.answerCallbackQuery(q.id, text)
      } catch {
        // Una pulsación antigua (con el equipo apagado) ya no se puede responder: no pasa nada.
      }
    }
    if (!parsed || parsed.action === 'NOOP') return answer()
    // Día de la pulsación, en hora local. La API de bots no da la hora de una pulsación (un
    // `callback_query` no tiene `date`) y `message.date` es la hora a la que el bot envió el mensaje, no
    // la de la pulsación: con ella, «Recordar mañana» pulsado el día 9 en el mensaje del 8 volvería a
    // avisar ese mismo día 9. Por eso se usa la hora a la que se atiende (como mucho un día de más si se
    // pulsó con el equipo apagado y se atiende al día siguiente).
    const today = clockOf(this.now()).date
    const r = await applyAction(this.ctx, parsed.eventId, parsed.action, today)
    if (r.kind === 'missing') return answer('Este recordatorio ya no existe.')
    await answer(r.kind === 'final' ? (r.event.state === 'DONE' ? 'Ya estaba hecho.' : ANSWER[r.event.state]) : ANSWER[r.event.state])
    if (q.message) {
      try {
        await client.editMessageReplyMarkup(linked, q.message.message_id, stateKeyboard(parsed.eventId, STATE_LABEL[r.event.state]))
      } catch {
        // Si no se pueden cambiar los botones, el estado ya está guardado.
      }
    }
  }

  /** Una vuelta de `getUpdates` (la usa el bucle; en tests se llama a mano). */
  async pollOnce(signal?: AbortSignal): Promise<void> {
    const token = this.token()
    if (!token) return
    const client = this.makeClient(token)
    if (this.usernameFor !== token.slice(-4)) {
      try {
        this.botUsername = (await client.getMe()).username
        this.usernameFor = token.slice(-4)
      } catch (e) {
        this.setError(e)
        throw e
      }
    }
    // El `offset` guardado evita volver a atender, tras reiniciar, una pulsación ya atendida.
    const botId = botIdOf(token)
    if (this.offsetFor !== botId) {
      this.offset = readUpdateOffset(this.ctx.db, botId)
      this.offsetFor = botId
    }
    const updates = await client.getUpdates(this.offset, signal)
    if (this.lastError && (this.lastError.code === 'unreachable' || this.lastError.code === 'timeout')) this.lastError = null
    const before = this.offset
    for (const u of updates) {
      this.offset = Math.max(this.offset, u.update_id + 1)
      await this.handleUpdate(u)
    }
    // Solo se escribe en la base cuando avanza (las vueltas vacías no escriben).
    if (this.offset > before) {
      try {
        await saveUpdateOffset(this.ctx, botId, this.offset)
      } catch (e) {
        console.warn('[telegram] No se ha podido guardar el offset:', e instanceof Error ? e.name : 'error')
      }
    }
  }

  /**
   * Arranca el long polling si hay token. Si ya corre, o si el bucle anterior aún está terminando (un
   * reinicio en curso, que ya lo arrancará al acabar), no hace nada: nunca hay dos bucles a la vez.
   */
  ensurePolling(): void {
    if (!this.started || this.polling || this.loop || !this.token()) return
    this.polling = true
    const loop: Promise<void> = this.runLoop().finally(() => {
      if (this.loop !== loop) return
      this.polling = false
      this.loop = null
    })
    this.loop = loop
  }

  private restartPolling(): void {
    if (!this.started) return
    void this.stopPolling().then(() => this.ensurePolling())
  }

  /** El bucle solo arranca después de `start()` (la app lo llama al arrancar; los tests, no). */
  private started = false

  start(): void {
    this.started = true
    this.ensurePolling()
  }

  async stopPolling(): Promise<void> {
    this.polling = false
    this.pollAbort?.abort()
    this.wake?.()
    await this.loop
  }

  async stop(): Promise<void> {
    this.started = false
    await this.stopPolling()
  }

  get busy(): boolean {
    return this.loop !== null
  }

  private async runLoop(): Promise<void> {
    let attempt = 0
    while (this.polling && this.started) {
      // Sin token (p. ej. quitado a mano del .env) no hay nada que leer: se para.
      if (!this.token()) break
      this.pollAbort = new AbortController()
      try {
        await this.pollOnce(this.pollAbort.signal)
        attempt = 0
      } catch (e) {
        if (!this.polling) break
        this.setError(e)
        if (e instanceof TelegramError && e.code === 'bad_token') break
        attempt++
        const ms = this.opts.backoff ? this.opts.backoff(attempt) : Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** (attempt - 1))
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, ms)
          this.wake = () => {
            clearTimeout(t)
            resolve()
          }
        })
        this.wake = null
      } finally {
        this.pollAbort = null
      }
    }
  }
}
