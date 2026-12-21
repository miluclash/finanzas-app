// Recordatorios por Telegram (F8): junta el almacén, el bot y el programador, y construye los handlers
// IPC del núcleo (`core:recordatorios.*`, `core:telegram.*`, `core:background.*`) con las firmas exactas
// de `RemindersHandlers` del contrato.
//
// Nada arranca solo: la app llama a `start()` después de los pasos de arranque de los módulos y a
// `stop()` al cerrar. Los tests usan los handlers sin arrancar nada (ni temporizador ni red).
import {
  BackgroundSettingsPatchSchema,
  type BackgroundSettings,
  type BackgroundSettingsPatch,
  type ReminderCheckOption,
  type ReminderInput,
  type RemindersHandlers
} from '@shared/core/reminders-types'
import { firstZodMessage } from '@shared/core/charts/schema'
import type { IsCovered } from '@shared/core/reminders/schedule'
import { coreOf, type CoreContext, type CoreRef } from '../context'
import { UserError } from '../errors'
import { TelegramBot, memoryTokenStore, type TelegramBotOptions, type TokenStore } from './bot'
import { ReminderScheduler } from './scheduler'
import { deleteReminder, listReminders, readBackgroundSettings, reminderHistory, saveBackgroundSettings, saveReminder } from './store'

export interface RemindersOptions {
  /** Dónde está el token (en la app, el `.env` de la carpeta de datos). Por defecto, en memoria. */
  tokens?: TokenStore
  /** Cliente de Telegram (tests). */
  client?: TelegramBotOptions['client']
  /** Hora de los recordatorios (tests; en desarrollo se puede desplazar con `RECORDATORIOS_AHORA`). */
  now?: () => Date
  /** Hora real (caducidad del código de vinculación y esperas tras un fallo). Por defecto, la del equipo. */
  realNow?: () => Date
  /** Cambiaron la bandeja o el arranque con Windows (la app los aplica). */
  onBackgroundChange?: (settings: BackgroundSettings) => void
  /** Espera entre reintentos del long polling. */
  backoff?: TelegramBotOptions['backoff']
}

/** `isCovered` del programador a partir de las comprobaciones registradas por los módulos. */
export function registryIsCovered(ctx: CoreContext): IsCovered {
  return (reminder, period) => {
    const check = reminder.check
    if (!check) return false
    const def = ctx.registry.reminderCheck(check.provider)
    if (!def) return false
    return def.isCovered(ctx, check.params, { from: period.from, to: period.to })
  }
}

export class RemindersService {
  readonly ctx: CoreContext
  readonly bot: TelegramBot
  readonly scheduler: ReminderScheduler

  constructor(
    ref: CoreRef,
    private readonly opts: RemindersOptions = {}
  ) {
    this.ctx = coreOf(ref)
    this.bot = new TelegramBot(this.ctx, {
      tokens: opts.tokens ?? memoryTokenStore(),
      client: opts.client,
      now: opts.now,
      realNow: opts.realNow,
      backoff: opts.backoff,
      onLinked: (trayChanged) => {
        if (trayChanged) opts.onBackgroundChange?.(readBackgroundSettings(this.ctx.db))
        void this.scheduler.evaluate()
      }
    })
    this.scheduler = new ReminderScheduler(this.ctx, this.bot, {
      isCovered: registryIsCovered(this.ctx),
      now: opts.now,
      realNow: opts.realNow ? () => opts.realNow!().getTime() : undefined
    })
  }

  /** Arranca el long polling (si hay token) y el programador. */
  start(): void {
    this.bot.start()
    this.scheduler.start()
  }

  /** Para todo y espera a lo que esté en curso. */
  async stop(): Promise<void> {
    await Promise.all([this.scheduler.stop(), this.bot.stop()])
  }

  /** Hay una vuelta del programador o un long polling en curso. */
  get busy(): boolean {
    return this.scheduler.busy || this.bot.busy
  }

  /** Evalúa ya (p. ej. al volver de suspensión). */
  evaluate(): Promise<void> {
    return this.scheduler.evaluate()
  }

  private validateCheck = (check: { provider: string; params: Record<string, string> }): void => {
    const def = this.ctx.registry.reminderCheck(check.provider)
    if (!def) throw new UserError('Esa comprobación ya no existe.')
    const v = check.params[def.param]
    if (!v || !v.trim()) throw new UserError('Elige una opción para la comprobación o quítala.')
    const extra = Object.keys(check.params).filter((k) => k !== def.param)
    if (extra.length) throw new UserError('La comprobación tiene parámetros que no conoce.')
  }

  checks(): ReminderCheckOption[] {
    return this.ctx.registry.reminderChecks.map((c) => {
      let choices: Array<{ value: string; label: string }> = []
      try {
        choices = c.choices(this.ctx)
      } catch (e) {
        console.warn(`[recordatorios] No se han podido leer las opciones de ${c.id}:`, e instanceof Error ? e.message : 'error')
      }
      return { provider: c.id, label: c.label, param: c.param, choices }
    })
  }

  handlers(): RemindersHandlers {
    return {
      'recordatorios.list': () => listReminders(this.ctx.db),
      'recordatorios.save': async (input: ReminderInput) => {
        const r = await saveReminder(this.ctx, input, { validateCheck: this.validateCheck })
        void this.scheduler.evaluate()
        return r
      },
      'recordatorios.delete': (id: string) => deleteReminder(this.ctx, id),
      'recordatorios.history': (limit?: number) => reminderHistory(this.ctx.db, limit ?? 20),
      'recordatorios.checks': () => this.checks(),
      'telegram.status': () => this.bot.status(),
      'telegram.setToken': (token: string) => this.bot.setToken(token),
      'telegram.clearToken': () => this.bot.clearToken(),
      'telegram.linkStart': () => this.bot.linkStart(),
      'telegram.unlink': () => this.bot.unlink(),
      'telegram.setEnabled': async (enabled: boolean) => {
        const s = await this.bot.setEnabled(enabled)
        if (enabled) void this.scheduler.evaluate()
        return s
      },
      'telegram.test': () => this.bot.test(),
      'background.get': () => readBackgroundSettings(this.ctx.db),
      'background.save': async (patch: BackgroundSettingsPatch) => {
        const r = BackgroundSettingsPatchSchema.safeParse(patch ?? {})
        if (!r.success) throw new UserError(firstZodMessage(r.error, 'Ajustes no válidos.'))
        const s = await saveBackgroundSettings(this.ctx, r.data)
        this.opts.onBackgroundChange?.(s)
        return s
      }
    }
  }
}
