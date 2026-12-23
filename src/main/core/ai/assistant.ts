// Orquestador del asistente local (F6). Junta el proveedor (Ollama), las herramientas del núcleo y
// de los módulos, el almacén de conversaciones y los ajustes. Todo con dependencias inyectadas para
// poder probarlo con un proveedor falso.
//
// Flujo de una petición (`send`):
// 1. Crea el hilo si hace falta, guarda el mensaje de Michael y devuelve `{ threadId, runId }` en
//    seguida. La respuesta sigue en segundo plano y llega por eventos (`AiEvent`).
// 2. Bucle de herramientas: el modelo pide herramientas, se ejecutan y se le devuelven los
//    resultados (JSON compacto y recortado), hasta `AI_MAX_TOOL_STEPS` pasos; después se le pide
//    que conteste sin más herramientas.
// 3. Las herramientas de acción SOLO proponen: su `plan` no escribe nada. Las propuestas se guardan
//    en el mensaje final del asistente y se escriben cuando Michael las confirma (`acceptProposal`),
//    con el `apply` de la herramienta (el mismo servicio que la página, por la cola).
//
// F7:
// - Herramientas por módulo (`toolFilter.ts`): solo se envían las del módulo de la pregunta (y las
//   `core_*`); en caso de duda, todas. Si el modelo pide una que no se le envió pero existe, se
//   ejecuta igual y desde ese paso se le envían todas. Si con las de un módulo el primer paso contesta
//   sin usar ninguna, se repite una vez con todas (por si la pregunta se clasificó mal).
// - Límite de contexto (`contextBudget.ts`): el historial se recorta por tokens estimados antes de
//   cada paso, con la proporción caracteres/token calibrada con la respuesta anterior.
// - Fechas relativas (`fechas.ts`): «hoy», «mañana», «lunes»… se resuelven antes de validar los
//   argumentos de cualquier herramienta, con la fecha de hoy de la app.
// - Eventos para ver el progreso: `loading` (esperando el primer trozo; `coldStart` si el modelo no
//   estaba cargado, según `/api/ps` antes de enviar), `thinking` (razonamiento) y `tool` con su paso
//   y un resumen breve del resultado.
//
// Datos exactos (parche del asistente):
// - Las herramientas de acción solo se envían si la pregunta puede pedir un cambio, y un resultado que
//   no cabe se acorta por elementos enteros diciendo cuántos faltan (`fitResult.ts`).
// - Antes de enseñar la respuesta se revisa (`review`): cifras y fechas que no salen de los datos
//   (`verify.ts`), una parte de la pregunta sin consultar o una orden sin propuesta. Se le pide que lo
//   corrija una vez; lo que siga sin comprobarse se avisa al final del mensaje.
// - El pie del mensaje lo escribe la app: qué se consultó, cuándo y hasta qué día llegan los datos.
import { randomUUID } from 'node:crypto'
import {
  AI_GROUP_MIN,
  AI_HISTORY_MAX_MESSAGES,
  AI_MAX_TOOL_STEPS,
  AI_TOOL_NAME_RE,
  AI_TOOL_RESULT_MAX_CHARS,
  type AiActionPlan,
  type AiActionToolDef,
  type AiChange,
  type AiEvent,
  type AiMessage,
  type AiProposal,
  type AiSendInput,
  type AiSendResult,
  type AiSettings,
  type AiSettingsStore,
  type AiStatus,
  type AiStore,
  type AiSuggestion,
  type AiToolDef,
  type LlmMessage,
  type LlmProvider,
  type LlmToolCall,
  type LlmToolSchema
} from '@shared/core/ai-types'
import { addDays, formatDate } from '@shared/dates'
import { UserError } from '../errors'
import {
  DEFAULT_CHARS_PER_TOKEN,
  DEFAULT_CONTEXT_TOKENS,
  calibrateCharsPerToken,
  fitHistory,
  historyBudgetTokens,
  messagesChars,
  toolsChars
} from './contextBudget'
import { RELATIVE_DATE_HELP, resolveDateArgs } from './fechas'
import { clip, fitResult, isIncomplete } from './fitResult'
import { LlmError } from './llmError'
import { StaleChangeError } from './toolkit'
import { asksBothModules, classifyQuestion, ordersChange, toolOwner, toolsForScope, wantsChange, type ToolScope } from './toolFilter'
import { collectFacts, fixWeekdays, unverified, type Facts } from './verify'

export { clip }

/** Tamaño máximo de un resultado de herramienta de turnos anteriores al reenviarlo como contexto. */
export const AI_HISTORY_TOOL_MAX_CHARS = 1500
/** Pasos con herramientas que se dan para corregir una respuesta revisada. */
export const REVIEW_EXTRA_STEPS = 3
/** Longitud máxima de un mensaje de Michael. */
export const AI_USER_TEXT_MAX = 8000
/** Cambios máximos de una propuesta (una acción que devuelva más se rechaza). */
export const AI_PROPOSAL_MAX_CHANGES = 200

export interface AssistantDeps<C> {
  /** Contexto que reciben las herramientas (en la app, el `CoreContext`). */
  ctx: C
  store: AiStore
  settings: AiSettingsStore
  /** Proveedor para unos ajustes (en la app, `OllamaProvider` con su URL). */
  provider: (settings: AiSettings) => LlmProvider
  tools: readonly AiToolDef<C>[]
  suggestions: () => AiSuggestion[]
  emit: (event: AiEvent) => void
  /** Fecha de hoy (`AAAA-MM-DD`) para el prompt de sistema. */
  today: () => string
  /** Hasta qué día llegan los datos de cada módulo. */
  dataAsOf?: () => DataAsOf[]
  now?: () => Date
  newId?: () => string
}

export interface DataAsOf {
  module: string
  label: string
  date: string
}

/** Lo consultado en la respuesta en curso, para revisarla y para el pie. */
interface Evidence {
  question: string
  results: string[]
  args: unknown[]
  /** Qué se consultó («los récords») y de qué módulos. */
  sources: Set<string>
  modules: Set<string>
  incomplete: boolean
}

interface Run {
  evidence: Evidence
  runId: string
  threadId: string
  controller: AbortController
  settings: AiSettings
  /** Contexto de sugerencias para esta petición (no se guarda en el hilo). */
  extra: string | null
  done: Promise<void>
}

/** Herramientas de la respuesta en curso: el alcance (módulo) y las que se enviaron en el último paso. */
interface StepState {
  scope: ToolScope
  /** Van también las herramientas de acción (la pregunta, o las dos anteriores, pueden pedir un cambio). */
  actions: boolean
  sent: Set<string>
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** «jueves, 27 de noviembre de 2026». */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${WEEKDAYS[wd]}, ${d} de ${MONTHS[m - 1]} de ${y}`
}

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const dayName = (iso: string) => DAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()]

/**
 * «ayer sábado 2026-12-05, hoy domingo 2026-12-06, mañana lunes 2026-12-07, martes 2026-12-08, …»: de
 * ayer a dentro de seis días. Con la regla de los días de la semana (el próximo, hoy incluido), cada
 * nombre de la lista es justo la fecha que le corresponde.
 */
export function nearbyDays(today: string): string {
  const out: string[] = []
  for (let i = -1; i <= 6; i++) {
    const d = addDays(today, i)
    const tag = i === -1 ? 'ayer ' : i === 0 ? 'hoy ' : i === 1 ? 'mañana ' : ''
    out.push(`${tag}${dayName(d)} ${d}`)
  }
  return out.join(', ')
}

/** Prompt de sistema (español de España, con la fecha de hoy). No nombra la app. */
export function systemPrompt(today: string, asOf: readonly DataAsOf[] = []): string {
  return [
    'Eres un asistente personal que funciona en local, dentro de una aplicación de escritorio con dos secciones:',
    'Finanzas (cuentas, movimientos, presupuestos, objetivos de ahorro y patrimonio) y Entreno (sesiones, plan de la semana, objetivos, récords y rutinas).',
    'También tiene recordatorios que llegan al móvil por Telegram: su estado y lo que se respondió se consultan con core_recordatorios.',
    `Hoy es ${longDate(today)} (${today}). Días: ${nearbyDays(today)}.`,
    ...(asOf.length
      ? [`Hasta dónde llegan los datos guardados: ${asOf.map((d) => `${d.label}, ${d.date}`).join('; ')}. Si preguntan por días posteriores, di que puede faltar por registrar o importar; no digas que no se hizo.`]
      : []),
    '',
    'Reglas:',
    '- Responde siempre en español de España, tuteando, de forma breve y clara.',
    '- No preguntes nunca qué día es: usa la fecha de hoy si no te dice otra.',
    `- En las herramientas, las fechas pueden ser ${RELATIVE_DATE_HELP}, y los meses AAAA-MM, «este mes» o «el mes pasado». Si una fecha es opcional y te preguntan por hoy, no la pongas.`,
    '- Un día de la semana sin más («el viernes») es el próximo, hoy incluido (el de la lista de días). Para uno ya pasado («¿qué hice el domingo?» dicho un lunes) usa «el domingo pasado» o su fecha AAAA-MM-DD. Si dudas, pon la fecha AAAA-MM-DD.',
    '- Para cualquier cifra, fecha o dato usa las herramientas. No inventes nada: si no puedes obtener un dato, dilo.',
    '- Copia las cifras y las fechas tal como vienen en los resultados. No sumes, restes, promedies ni estimes por tu cuenta: si hace falta un cálculo, pídeselo a una herramienta.',
    '- Los datos cambian: consulta de nuevo en cada pregunta, aunque ya aparezcan antes en la conversación.',
    '- Si la pregunta tiene varias partes, consulta y responde todas.',
    '- Si un resultado dice «incompleto», acota la consulta antes de responder.',
    '- Los importes, en euros con formato español (1.234,56 €).',
    '- Para encontrar ids (categorías, cuentas, ejercicios, rutinas…) usa las herramientas de listas o de búsqueda.',
    '- Solo propones cambios cuando te los piden explícitamente, y siempre con las herramientas de acción.',
    '- Las herramientas de acción SOLO preparan una propuesta: no cambian nada. Nunca digas que algo ya está hecho, guardado o cambiado; di que lo revise y lo confirme en la tarjeta de la propuesta.',
    '- Si una herramienta devuelve un error, corrige los argumentos o explica qué ha pasado.'
  ].join('\n')
}

/** Mismo modelo aunque uno lleve `:latest` y el otro no (y sin distinguir mayúsculas). */
export function sameModel(a: string, b: string): boolean {
  const n = (x: string) => {
    const t = x.trim().toLowerCase()
    return t.includes(':') ? t : `${t}:latest`
  }
  return n(a) === n(b)
}

/** Título del hilo: las primeras palabras del primer mensaje. */
export function threadTitle(text: string): string {
  const words = text.trim().replace(/\s+/g, ' ').split(' ')
  let t = words.slice(0, 8).join(' ')
  if (t.length > 60) t = t.slice(0, 60).trimEnd()
  return t.length < text.trim().replace(/\s+/g, ' ').length ? `${t}…` : t
}

/** Resultado de una herramienta en JSON compacto y recortado. */
export function toolResultText(result: unknown, max = AI_TOOL_RESULT_MAX_CHARS): string {
  let s: string
  try {
    s = result === undefined ? 'null' : typeof result === 'string' ? result : JSON.stringify(result)
  } catch {
    s = String(result)
  }
  return fitResult(s ?? 'null', max)
}

const WARNING_MARK = '\n\n**Aviso de la app:** '
const FOOTER_MARK = '\n\n_Datos consultados '

/** Respuesta del modelo sin lo que añade la app al final (no se le reenvía: lo imitaría). */
export function withoutFooter(content: string): string {
  const cuts = [content.indexOf(WARNING_MARK), content.indexOf(FOOTER_MARK)].filter((i) => i >= 0)
  return cuts.length ? content.slice(0, Math.min(...cuts)) : content
}

/** Longitud máxima del resumen de un paso que ve Michael. */
export const AI_STEP_SUMMARY_MAX = 120

/**
 * Texto acortado a `max` caracteres para que se lea entero: se corta por el último « · » o espacio que
 * quepa y se termina en «…» (nunca a mitad de palabra ni con «[resultado recortado]»).
 */
export function shortSummary(s: string, max = AI_STEP_SUMMARY_MAX): string {
  const t = s.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const room = t.slice(0, max - 1)
  const cut = Math.max(room.lastIndexOf(' · '), room.lastIndexOf(' '))
  return `${(cut > max / 2 ? room.slice(0, cut) : room).replace(/[\s·,;:]+$/, '')}…`
}

/** «mesAnterior» → «mes anterior». */
function humanKey(k: string): string {
  return k.replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, '$1 $2').toLowerCase()
}

/**
 * Resumen breve del resultado de una herramienta de lectura para la lista de pasos del panel (nunca
 * el resultado entero). Si la herramienta trae su propio `resumen` (texto, también útil para el
 * modelo), se usa ese; si no, los totales y las listas que trae («coincidencias: 34 · movimientos: 20»).
 * Siempre completo y legible, con `AI_STEP_SUMMARY_MAX` caracteres como mucho.
 */
export function summarizeToolResult(result: unknown): string {
  if (result === null || result === undefined) return 'Sin datos'
  if (Array.isArray(result)) return result.length === 1 ? '1 resultado' : `${result.length} resultados`
  if (typeof result !== 'object') return shortSummary(String(result))
  const o = result as Record<string, unknown>
  if (typeof o.resumen === 'string' && o.resumen.trim()) return shortSummary(o.resumen)
  const parts: string[] = []
  for (const k of ['total', 'coincidencias']) if (typeof o[k] === 'number') parts.push(`${humanKey(k)}: ${o[k]}`)
  for (const [k, v] of Object.entries(o)) {
    if (parts.length >= 3) break
    if (Array.isArray(v)) parts.push(`${humanKey(k)}: ${v.length}`)
  }
  if (parts.length) return shortSummary(parts.join(' · '))
  const filled = Object.values(o).filter((v) => v !== null && v !== undefined && v !== '')
  return filled.length ? 'Datos recibidos' : 'Sin datos'
}

/** Nombres de las herramientas usadas en los dos últimos turnos ANTERIORES a la última pregunta. */
export function recentToolNames(messages: readonly AiMessage[]): string[] {
  const out: string[] = []
  let users = 0
  let i = messages.length - 1
  while (i >= 0 && messages[i].role !== 'user') i--
  for (i--; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user' && ++users >= 2) break
    if (m.role === 'tool' && m.toolName) out.push(m.toolName)
  }
  return out
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

const OP_VERB = { create: 'Crear', update: 'Cambiar', delete: 'Borrar' } as const

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

export class Assistant<C> {
  private readonly runs = new Map<string, Run>()
  private readonly byThread = new Map<string, string>()
  private readonly resolving = new Set<string>()
  private readonly tools: ReadonlyMap<string, AiToolDef<C>>
  private readonly now: () => Date
  private readonly newId: () => string
  /** Caracteres por token, calibrado con el `promptTokens` de la última respuesta (F7). */
  private charsPerToken = DEFAULT_CHARS_PER_TOKEN

  constructor(private readonly deps: AssistantDeps<C>) {
    const map = new Map<string, AiToolDef<C>>()
    for (const t of deps.tools) {
      if (!AI_TOOL_NAME_RE.test(t.name)) throw new Error(`Nombre de herramienta de IA no válido: «${t.name}».`)
      if (map.has(t.name)) throw new Error(`Herramienta de IA repetida: «${t.name}».`)
      map.set(t.name, t)
    }
    this.tools = map
    this.now = deps.now ?? (() => new Date())
    this.newId = deps.newId ?? (() => randomUUID())
  }

  /** Esquemas de las herramientas tal como los recibe el modelo (`scope`: solo las de un módulo y las del núcleo). */
  toolSchemas(scope: ToolScope = 'all', actions = true): LlmToolSchema[] {
    return toolsForScope([...this.tools.values()], scope).filter((t) => actions || t.kind === 'read').map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))
  }

  /** Caracteres por token con los que se estima ahora el contexto (para pruebas y diagnóstico). */
  get estimatedCharsPerToken(): number {
    return this.charsPerToken
  }

  // -------------------------------------------------------------------------------------------------
  // Estado
  // -------------------------------------------------------------------------------------------------

  async status(): Promise<AiStatus> {
    const settings = this.deps.settings.get()
    if (!settings.enabled)
      return { state: 'disabled', settings, models: [], message: 'El asistente está apagado. Puedes activarlo en Ajustes → Asistente.' }
    let models
    try {
      models = await this.deps.provider(settings).listModels()
    } catch (e) {
      const why = e instanceof LlmError && e.code === 'bad_url' ? e.message : `No encuentro Ollama en ${settings.baseUrl}.`
      return {
        state: 'unreachable',
        settings,
        models: [],
        message: `${why} Si no lo tienes, instálalo desde ollama.com; si ya lo tienes, ábrelo (o ejecuta «ollama serve» en una terminal) y vuelve a probar. Mientras tanto, el resto de la app funciona igual.`
      }
    }
    if (!models.some((m) => sameModel(m.name, settings.model))) {
      const others = models.length ? ` Modelos descargados: ${models.map((m) => m.name).join(', ')}.` : ''
      return {
        state: 'model_missing',
        settings,
        models,
        message: `Ollama está en marcha, pero falta el modelo «${settings.model}». Descárgalo con «ollama pull ${settings.model}» en una terminal y vuelve a probar.${others}`
      }
    }
    return { state: 'ready', settings, models, message: `Listo: Ollama responde y el modelo «${settings.model}» está descargado.` }
  }

  // -------------------------------------------------------------------------------------------------
  // Respuestas
  // -------------------------------------------------------------------------------------------------

  async send(input: AiSendInput): Promise<AiSendResult> {
    const text = typeof input?.text === 'string' ? input.text.trim() : ''
    if (!text) throw new UserError('Escribe algo para preguntar.')
    if (text.length > AI_USER_TEXT_MAX) throw new UserError(`El mensaje es demasiado largo (máximo ${AI_USER_TEXT_MAX} caracteres).`)
    const settings = this.deps.settings.get()
    if (!settings.enabled) throw new UserError('El asistente está apagado. Actívalo en Ajustes → Asistente.')
    let threadId: string
    if (input.threadId != null) {
      if (typeof input.threadId !== 'string' || !this.deps.store.getThread(input.threadId)) throw new UserError('Esa conversación ya no existe.')
      threadId = input.threadId
      if (this.byThread.has(threadId)) throw new UserError('Espera a que termine la respuesta anterior (o cancélala).')
    } else {
      threadId = (await this.deps.store.createThread({ title: threadTitle(text), model: settings.model })).id
    }
    // Se reserva el hilo antes de cualquier espera para que no entren dos respuestas a la vez.
    if (this.byThread.has(threadId)) throw new UserError('Espera a que termine la respuesta anterior (o cancélala).')
    const runId = this.newId()
    this.byThread.set(threadId, runId)
    try {
      await this.deps.store.appendMessage(threadId, { role: 'user', content: text })
    } catch (e) {
      this.byThread.delete(threadId)
      throw e
    }
    const run: Run = {
      runId,
      threadId,
      controller: new AbortController(),
      settings,
      extra: this.suggestionContext(input.suggestionIds),
      evidence: { question: text, results: [], args: [], sources: new Set(), modules: new Set(), incomplete: false },
      done: Promise.resolve()
    }
    this.runs.set(runId, run)
    run.done = this.execute(run)
    return { threadId, runId }
  }

  /** Cancela una respuesta en curso. `false` si ya no estaba en marcha. */
  cancel(runId: string): boolean {
    const r = this.runs.get(runId)
    if (!r) return false
    r.controller.abort()
    return true
  }

  /**
   * Cancela todas las respuestas (al cerrar la app). La promesa se cumple cuando todas han terminado
   * y han guardado (por la cola) lo que llevaban escrito; nunca se rechaza.
   */
  cancelAll(): Promise<void> {
    for (const r of this.runs.values()) r.controller.abort()
    return this.wait()
  }

  /** Respuestas en marcha. */
  get running(): number {
    return this.runs.size
  }

  /** Cancela la respuesta en curso de un hilo, si la hay. */
  cancelThread(threadId: string): Promise<void> {
    const runId = this.byThread.get(threadId)
    if (!runId) return Promise.resolve()
    this.cancel(runId)
    return this.wait(runId)
  }

  isRunning(threadId: string): boolean {
    return this.byThread.has(threadId)
  }

  /** Espera a que termine una respuesta (para tests y para cerrar con orden). */
  async wait(runId?: string): Promise<void> {
    const list = runId ? [this.runs.get(runId)] : [...this.runs.values()]
    await Promise.all(list.map((r) => r?.done))
  }

  private suggestionContext(ids: unknown): string | null {
    if (!Array.isArray(ids) || ids.length === 0) return null
    let all: AiSuggestion[] = []
    try {
      all = this.deps.suggestions()
    } catch {
      return null
    }
    const picked = all.filter((s) => ids.includes(s.id)).slice(0, 10)
    if (!picked.length) return null
    const lines = picked.map((s) => `- [${s.module}] ${s.title}: ${s.detail} (a ${s.asOf})`)
    return `\n\nSugerencias de la app que quiero que me comentes:\n${lines.join('\n')}`
  }

  /**
   * Historial del hilo para el modelo: los últimos mensajes, sin resultados de herramienta huérfanos.
   * (Después, antes de cada paso, `fitHistory` lo recorta además por tokens.)
   */
  private history(run: Run, all: readonly AiMessage[]): LlmMessage[] {
    const msgs = all.slice(-AI_HISTORY_MAX_MESSAGES)
    while (msgs.length && msgs[0].role === 'tool') msgs.shift()
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user')
    return msgs.map((m, i): LlmMessage => {
      if (m.role === 'user') return { role: 'user', content: i === lastUser && run.extra ? m.content + run.extra : m.content }
      if (m.role === 'tool')
        return {
          role: 'tool',
          content: i > lastUser ? m.content : fitResult(m.content, AI_HISTORY_TOOL_MAX_CHARS),
          toolCallId: m.toolCallId ?? '',
          toolName: m.toolName ?? ''
        }
      return m.toolCalls?.length ? { role: 'assistant', content: m.content, toolCalls: m.toolCalls } : { role: 'assistant', content: withoutFooter(m.content) }
    })
  }

  private emit(e: AiEvent): void {
    try {
      this.deps.emit(e)
    } catch (err) {
      console.warn('No se ha podido enviar un evento del asistente', err)
    }
  }

  private async execute(run: Run): Promise<void> {
    const { runId, threadId } = run
    const signal = run.controller.signal
    const proposals: AiProposal[] = []
    let text = ''
    /** Borrador que se mandó corregir: si la corrección falla, es lo que queda (con su aviso). */
    let draft = ''
    this.emit({ type: 'start', runId, threadId })
    try {
      const provider = this.deps.provider(run.settings)
      const stored = this.deps.store.getThread(threadId)?.messages ?? []
      const convo: LlmMessage[] = this.history(run, stored)
      // Herramientas por módulo: la pregunta (con el contexto de sugerencias) y lo usado antes.
      const lastUser = [...stored].reverse().find((m) => m.role === 'user')
      const recent = recentToolNames(stored)
      if (run.extra) run.evidence.question += run.extra
      const state: StepState = {
        scope: classifyQuestion(`${lastUser?.content ?? ''}${run.extra ?? ''}`, recent),
        // «La de torso» puede completar una orden de antes, y «mejor el viernes», cambiar una propuesta.
        actions: stored.filter((m) => m.role === 'user').slice(-3).some((m) => wantsChange(m.content)) || recent.some((n) => this.tools.get(n)?.kind === 'action'),
        sent: new Set()
      }
      const system = systemPrompt(this.deps.today(), this.asOf())
      const noMoreTools = 'Ya no puedes usar más herramientas: responde con lo que tienes.'
      const contextTokens = provider.contextTokens ?? DEFAULT_CONTEXT_TOKENS
      const coldStart = await this.isColdStart(provider, run.settings.model, signal)
      let retried = false
      let reviewed = false
      let blank = false
      let maxSteps = AI_MAX_TOOL_STEPS
      for (let step = 0; ; step++) {
        const schemas = this.toolSchemas(state.scope, state.actions)
        const allowTools = step < maxSteps && schemas.length > 0
        // Primer paso con las herramientas de un solo módulo: si contesta sin usar ninguna, puede que la
        // pregunta se clasificara mal y se repite con todas. Mientras tanto su texto se retiene (no se
        // emite) para que Michael no lo vea dos veces; si no hace falta repetir, se emite de golpe.
        const tentative = step === 0 && !retried && allowTools && schemas.length < this.toolSchemas('all', state.actions).length
        const tools = allowTools ? schemas : undefined
        const tail: LlmMessage[] = allowTools ? [] : [{ role: 'system', content: noMoreTools }]
        const budgetFor = (think: boolean) =>
          historyBudgetTokens({
            contextTokens,
            systemChars: system.length + messagesChars(tail),
            toolsChars: toolsChars(tools),
            think,
            charsPerToken: this.charsPerToken
          })
        const turn = convo.slice(convo.map((m) => m.role).lastIndexOf('user'))
        // Si con razonamiento no caben los datos de este turno, en este paso van antes los datos.
        const think = run.settings.think && !blank && messagesChars(turn) <= budgetFor(true) * this.charsPerToken
        const fitted = fitHistory(convo, budgetFor(think), this.charsPerToken)
        run.evidence.incomplete = fitted.slice(fitted.map((m) => m.role).lastIndexOf('user')).some((m) => m.role === 'tool' && isIncomplete(m.content))
        const messages: LlmMessage[] = [{ role: 'system', content: system }, ...fitted, ...tail]
        const sentChars = messagesChars(messages) + toolsChars(tools)
        state.sent = new Set(tools?.map((t) => t.name) ?? [])
        const req = {
          model: run.settings.model,
          messages,
          ...(tools ? { tools } : {}),
          think,
          keepAlive: run.settings.keepAlive,
          signal
        }
        text = ''
        const calls: LlmToolCall[] = []
        let waiting = true
        const endLoading = () => {
          if (!waiting) return
          waiting = false
          this.emit({ type: 'loading', runId, threadId, state: 'end' })
        }
        this.emit({ type: 'loading', runId, threadId, state: 'start', ...(step === 0 && !retried && coldStart !== null ? { coldStart } : {}) })
        try {
          for await (const chunk of provider.chat(req)) {
            if (signal.aborted) throw new LlmError('aborted', 'Respuesta cancelada.')
            if (chunk.type === 'delta') {
              // No se enseña hasta revisar la respuesta entera.
              text += chunk.text
            } else if (chunk.type === 'thinking') {
              endLoading()
              this.emit({ type: 'thinking', runId, threadId, text: chunk.text })
            }
            else if (chunk.type === 'toolCalls') calls.push(...chunk.calls)
            else {
              this.charsPerToken = calibrateCharsPerToken(this.charsPerToken, sentChars, chunk.promptTokens)
              break
            }
          }
        } finally {
          endLoading()
        }
        if (signal.aborted) throw new LlmError('aborted', 'Respuesta cancelada.')
        if (tentative && calls.length === 0) {
          retried = true
          state.scope = 'all'
          step--
          continue
        }
        if (calls.length === 0 || !allowTools) {
          // Respuesta en blanco (a veces todo se queda en el razonamiento): se le pide otra vez, sin razonar.
          if (!text.trim()) {
            if (!blank) {
              blank = true
              convo.push({ role: 'system', content: 'No has escrito ninguna respuesta. Escríbela ahora con los datos que tienes o consulta lo que falte.' })
              maxSteps = Math.max(maxSteps, step + 1 + REVIEW_EXTRA_STEPS)
              continue
            }
            text = proposals.length ? 'Revisa la propuesta y confírmala en su tarjeta.' : 'No he conseguido preparar la respuesta. Vuelve a preguntármelo, si puede ser con algo más concreto.'
          }
          text = fixWeekdays(text, this.facts(run))
          const problems = reviewed ? null : this.review(run, text, proposals)
          if (problems) {
            reviewed = true
            draft = text
            // Aunque ya hubiera gastado los pasos, tiene margen para consultar lo que falta.
            maxSteps = Math.max(maxSteps, step + 1 + REVIEW_EXTRA_STEPS)
            if (problems.widen) state.scope = 'all'
            if (problems.change) state.actions = true
            convo.push({ role: 'assistant', content: text }, { role: 'system', content: problems.message })
            text = ''
            continue
          }
          text += this.closing(run, text)
          this.emit({ type: 'delta', runId, threadId, text })
          break
        }
        // Lo que diga antes de consultar no puede llevar datos sin respaldo.
        if (this.unverified(run, text).length) text = ''
        if (text) this.emit({ type: 'delta', runId, threadId, text })
        // Ids únicos dentro del paso (el proveedor puede no darlos).
        const seen = new Set<string>()
        const unique = calls.map((c) => {
          const id = c.id && !seen.has(c.id) ? c.id : `call_${this.newId()}`
          seen.add(id)
          return { ...c, id, arguments: c.arguments && typeof c.arguments === 'object' ? c.arguments : {} }
        })
        const saved = await this.deps.store.appendMessage(threadId, { role: 'assistant', content: text, toolCalls: unique })
        if (text.trim()) this.emit({ type: 'message', runId, threadId, message: saved })
        convo.push({ role: 'assistant', content: text, toolCalls: unique })
        text = ''
        for (const call of unique) {
          if (signal.aborted) throw new LlmError('aborted', 'Respuesta cancelada.')
          const result = this.runTool(run, call, proposals, step + 1, state)
          await this.deps.store.appendMessage(threadId, { role: 'tool', content: result, toolCallId: call.id, toolName: call.name })
          convo.push({ role: 'tool', content: result, toolCallId: call.id, toolName: call.name })
        }
      }
      await this.finish(run, text, proposals)
      this.emit({ type: 'done', runId, threadId })
    } catch (e) {
      // Cortada a mitad, la última cifra puede estar incompleta.
      text = text.replace(/[-−\d][\d.,:/-]*$/, '')
      if (!text.trim()) text = draft
      if (text.trim() || proposals.length) {
        text += this.closing(run, text)
        try {
          await this.finish(run, text, proposals)
        } catch (err) {
          console.warn('No se ha podido guardar la respuesta a medias', err)
        }
      }
      const code = e instanceof LlmError ? e.code : 'internal'
      const message =
        e instanceof LlmError || e instanceof UserError ? e.message : `Algo ha fallado al preparar la respuesta: ${errorMessage(e)}`
      if (code === 'internal') console.error('[asistente]', e)
      this.emit({ type: 'error', runId, threadId, code, message })
    } finally {
      this.runs.delete(runId)
      if (this.byThread.get(threadId) === runId) this.byThread.delete(threadId)
    }
  }

  private asOf(): DataAsOf[] {
    try {
      return this.deps.dataAsOf?.() ?? []
    } catch {
      return []
    }
  }

  private facts(run: Run): Facts {
    const e = run.evidence
    return collectFacts([...e.results, ...this.asOf().map((d) => JSON.stringify(d))], e.args, e.question, this.deps.today())
  }

  private unverified(run: Run, text: string): string[] {
    return unverified(text, this.facts(run))
  }

  /** Qué falla en una respuesta antes de enseñarla, dicho para el modelo. `null` si nada. */
  private review(run: Run, text: string, proposals: readonly AiProposal[]): { message: string; widen: boolean; change: boolean } | null {
    const e = run.evidence
    const out: string[] = []
    let widen = false
    let change = false
    if (e.sources.size && asksBothModules(e.question)) {
      const missing = (['finanzas', 'entreno'] as const).filter((m) => !e.modules.has(m))
      if (missing.length) {
        widen = true
        out.push(`La pregunta tiene también una parte de ${missing.join(' y ')} y no la has consultado, así que no puedes decir que no hay datos. Consúltala ahora y responde a todo.`)
      }
    }
    if (!proposals.length && ordersChange(e.question) && !text.includes('?')) {
      change = true
      out.push('Te ha pedido un cambio y no has preparado ninguna propuesta. Usa ahora la herramienta de acción que corresponda; si no se puede, explica por qué.')
    }
    const bad = this.unverified(run, text)
    if (bad.length)
      out.push(
        `Estos datos de tu respuesta no están en los resultados: ${bad.slice(0, 10).join(', ')}. Consúltalos con una herramienta, corrígelos o quítalos. No calcules ni inventes nada.`
      )
    if (!out.length) return null
    return { message: `Revisión automática de tu borrador (Michael no lo ha visto). ${out.join(' ')} Después escribe la respuesta definitiva y completa a su pregunta, «${withoutFooter(e.question).slice(0, 500)}», directa, sin disculparte ni mencionar esta revisión.`, widen, change }
  }

  /** Lo que añade la app al final: avisos y de dónde y de cuándo son los datos. */
  private closing(run: Run, text: string): string {
    if (!text.trim()) return ''
    const e = run.evidence
    const warnings: string[] = []
    const bad = this.unverified(run, text)
    if (bad.length) warnings.push(`no he podido comprobar con tus datos: ${bad.slice(0, 10).join(', ')}.`)
    if (e.incomplete) warnings.push('había más datos de los que caben en una consulta y la respuesta puede estar incompleta. Prueba con menos fechas o algo más concreto.')
    let out = warnings.length ? WARNING_MARK + warnings.join(' Además, ') : ''
    if (e.sources.size) {
      const n = this.now()
      const two = (x: number) => String(x).padStart(2, '0')
      const until = this.asOf().filter((d) => e.modules.has(d.module)).map((d) => `${capitalize(d.label)}: ${formatDate(d.date)}.`)
      out += `${FOOTER_MARK}el ${formatDate(this.deps.today())} a las ${two(n.getHours())}:${two(n.getMinutes())}: ${[...e.sources].join(', ')}.${until.length ? ` ${until.join(' ')}` : ''}_`
    }
    return out
  }

  /** Guarda el mensaje final del asistente (con las propuestas de toda la respuesta) y lo emite. */
  private async finish(run: Run, text: string, proposals: AiProposal[]): Promise<void> {
    const msg = await this.deps.store.appendMessage(run.threadId, {
      role: 'assistant',
      content: text,
      ...(proposals.length ? { proposals } : {})
    })
    let out: AiMessage = msg
    const stored = msg.proposals ?? []
    if (stored.some((p) => p.messageId !== msg.id || p.threadId !== run.threadId)) {
      const fixed = stored.map((p) => ({ ...p, messageId: msg.id, threadId: run.threadId }))
      for (const p of fixed) await this.deps.store.updateProposal(p)
      out = { ...msg, proposals: fixed }
    }
    this.emit({ type: 'message', runId: run.runId, threadId: run.threadId, message: out })
  }

  /**
   * ¿El modelo no está cargado en memoria? `null` si no se sabe (el proveedor no lo dice o falla):
   * entonces el panel enseña «Pensando…» en vez de «Cargando el modelo…».
   */
  private async isColdStart(provider: LlmProvider, model: string, signal: AbortSignal): Promise<boolean | null> {
    if (!provider.loadedModels) return null
    try {
      const loaded = await provider.loadedModels(signal)
      return loaded ? !loaded.some((n) => sameModel(n, model)) : null
    } catch {
      return null
    }
  }

  /**
   * Ejecuta una herramienta. Nunca lanza: un error vuelve al modelo como texto. Antes de validar, las
   * fechas relativas de los argumentos («hoy», «lunes»…) se pasan a AAAA-MM-DD. Si el modelo pide
   * una herramienta que existe pero no se le envió (filtro por módulo), se ejecuta igual y desde el
   * paso siguiente se le envían todas.
   */
  private runTool(run: Run, call: LlmToolCall, proposals: AiProposal[], step: number, state: StepState): string {
    const tool = this.tools.get(call.name)
    const base = { runId: run.runId, threadId: run.threadId, name: call.name, label: tool?.label ?? call.name, step }
    this.emit({ type: 'tool', ...base, state: 'start' })
    if (tool && !state.sent.has(tool.name)) {
      state.scope = 'all'
      if (tool.kind === 'action') state.actions = true
    }
    try {
      if (!tool) throw new Error(`La herramienta «${call.name}» no existe. Usa solo las herramientas que tienes.`)
      const args = resolveDateArgs(call.arguments, this.deps.today())
      let result: unknown
      let summary: string
      if (tool.kind === 'read') {
        result = tool.run(this.deps.ctx, args)
        summary = summarizeToolResult(result)
      } else {
        const created = this.makeProposals(run, tool, tool.plan(this.deps.ctx, args))
        proposals.push(...created)
        summary = created.length ? (created.length === 1 ? '1 propuesta para confirmar' : `${created.length} propuestas para confirmar`) : 'Sin cambios que proponer'
        result = created.length
          ? {
              estado: 'propuesta creada, pendiente de confirmar',
              propuestas: created.map((p) => ({ titulo: p.title, cambios: p.changes.length, modo: p.mode === 'group' ? 'en grupo' : 'suelta' })),
              ...(created[0].criterion ? { criterio: created[0].criterion } : {}),
              aviso: 'Todavía no se ha cambiado nada. Dile que lo revise y lo confirme en la tarjeta de la propuesta.'
            }
          : { estado: 'sin cambios', motivo: 'Ningún registro cumple lo pedido o ya está así. No se ha creado ninguna propuesta.' }
      }
      this.emit({ type: 'tool', ...base, state: 'end', ok: true, summary })
      const content = toolResultText(result)
      const e = run.evidence
      e.results.push(content)
      e.args.push(args)
      if (tool.kind === 'read') {
        const metric = (args as { metrica?: unknown } | null)?.metrica
        const name = (result as { metrica?: unknown } | null)?.metrica
        e.sources.add(typeof name === 'string' ? name : tool.label.replace(/^\p{L}+ndo /u, ''))
        const owner = typeof metric === 'string' ? metric.split('.')[0] : toolOwner(tool.name)
        if (owner) e.modules.add(owner)
      }
      return content
    } catch (e) {
      this.emit({ type: 'tool', ...base, state: 'end', ok: false, summary: shortSummary(errorMessage(e)) })
      return clip(`Error: ${errorMessage(e)}`, AI_TOOL_RESULT_MAX_CHARS)
    }
  }

  /**
   * Propuestas de un plan. Con criterio común y al menos `AI_GROUP_MIN` cambios, una sola propuesta
   * en grupo (se confirma a la vez); si no, una propuesta suelta por cambio.
   */
  private makeProposals(run: Run, tool: AiActionToolDef<C>, plan: AiActionPlan): AiProposal[] {
    const drafts = Array.isArray(plan?.changes) ? plan.changes : []
    if (drafts.length === 0) return []
    if (drafts.length > AI_PROPOSAL_MAX_CHANGES)
      throw new UserError(`Son demasiados cambios a la vez (${drafts.length}; como mucho ${AI_PROPOSAL_MAX_CHANGES}). Acota el criterio.`)
    const createdAt = this.now().toISOString()
    const changes: AiChange[] = drafts.map((d) => ({ ...d, id: this.newId(), status: 'pending' }))
    const proposal = (mode: AiProposal['mode'], title: string, list: AiChange[]): AiProposal => ({
      id: this.newId(),
      threadId: run.threadId,
      messageId: '',
      tool: tool.name,
      mode,
      title,
      criterion: plan.criterion ?? null,
      changes: list,
      status: 'pending',
      createdAt,
      resolvedAt: null
    })
    const criterion = typeof plan.criterion === 'string' && plan.criterion.trim() ? plan.criterion.trim() : null
    if (criterion && changes.length >= AI_GROUP_MIN) return [proposal('group', `${capitalize(criterion)} (${changes.length} cambios)`, changes)]
    return changes.map((c) => ({ ...proposal('single', `${OP_VERB[c.op] ?? 'Cambiar'}: ${c.label}`, [c]), criterion }))
  }

  // -------------------------------------------------------------------------------------------------
  // Propuestas
  // -------------------------------------------------------------------------------------------------

  private pendingProposal(id: unknown): AiProposal {
    if (typeof id !== 'string' || !id) throw new UserError('Propuesta no válida.')
    const p = this.deps.store.getProposal(id)
    if (!p) throw new UserError('Esa propuesta ya no existe.')
    if (p.status !== 'pending') throw new UserError('Esta propuesta ya no está pendiente.')
    if (this.resolving.has(id)) throw new UserError('Esta propuesta ya se está resolviendo.')
    return p
  }

  /**
   * Aplica una propuesta pendiente. Primero comprueba que ningún registro ha cambiado desde que se
   * propuso (si alguno cambió, la propuesta caduca y no se escribe nada). Después aplica los cambios
   * en orden; si uno falla, se para (`partial`, o `failed` si fue el primero).
   */
  async acceptProposal(proposalId: string): Promise<AiProposal> {
    const p = this.pendingProposal(proposalId)
    this.resolving.add(p.id)
    try {
      const tool = this.tools.get(p.tool)
      const resolvedAt = () => this.now().toISOString()
      if (!tool || tool.kind !== 'action') {
        const out: AiProposal = {
          ...p,
          status: 'failed',
          resolvedAt: resolvedAt(),
          changes: p.changes.map((c) => ({ ...c, status: 'skipped', error: 'Esta acción ya no existe en la app.' }))
        }
        await this.deps.store.updateProposal(out)
        return out
      }
      const stale = p.changes.some((c) => {
        try {
          return tool.fingerprint(this.deps.ctx, c) !== c.fingerprint
        } catch {
          return true
        }
      })
      if (stale) {
        const out: AiProposal = { ...p, status: 'stale', resolvedAt: resolvedAt(), changes: p.changes.map((c) => ({ ...c, status: 'skipped' })) }
        await this.deps.store.updateProposal(out)
        return out
      }
      // La comprobación de arriba es un atajo: la que vale la repite cada `apply` dentro de su operación
      // de la cola (`StaleChangeError`), así que una escritura que se cuele mientras la cola está ocupada
      // (otra propuesta, una edición en la página, una importación…) no se pisa.
      const changes: AiChange[] = p.changes.map((c) => ({ ...c }))
      let failedAt = -1
      let staleAt = -1
      for (let i = 0; i < changes.length; i++) {
        try {
          await tool.apply(this.deps.ctx, changes[i])
          changes[i] = { ...changes[i], status: 'applied' }
        } catch (e) {
          changes[i] = { ...changes[i], status: 'failed', error: errorMessage(e) }
          failedAt = i
          if (e instanceof StaleChangeError) staleAt = i
          break
        }
      }
      if (failedAt >= 0) for (let i = failedAt + 1; i < changes.length; i++) changes[i] = { ...changes[i], status: 'skipped' }
      let status: AiProposal['status'] = failedAt < 0 ? 'applied' : failedAt === 0 ? 'failed' : 'partial'
      if (staleAt === 0) {
        // Caducó antes de escribir nada: igual que la comprobación previa.
        status = 'stale'
        changes[0] = { ...changes[0], status: 'skipped' }
      }
      const out: AiProposal = { ...p, status, changes, resolvedAt: resolvedAt() }
      await this.deps.store.updateProposal(out)
      return out
    } finally {
      this.resolving.delete(p.id)
    }
  }

  async rejectProposal(proposalId: string): Promise<AiProposal> {
    const p = this.pendingProposal(proposalId)
    // Mientras se guarda el descarte, nadie puede aceptarla (ni descartarla otra vez).
    this.resolving.add(p.id)
    try {
      const out: AiProposal = {
        ...p,
        status: 'rejected',
        resolvedAt: this.now().toISOString(),
        changes: p.changes.map((c) => ({ ...c, status: 'skipped' }))
      }
      await this.deps.store.updateProposal(out)
      return out
    } finally {
      this.resolving.delete(p.id)
    }
  }

  // -------------------------------------------------------------------------------------------------
  // Sugerencias
  // -------------------------------------------------------------------------------------------------

  suggestions(): AiSuggestion[] {
    return this.deps.suggestions()
  }
}

/**
 * Sugerencias de todos los módulos. Un módulo que falla no tumba los demás (se avisa por consola).
 */
export function collectSuggestions<C>(modules: ReadonlyArray<{ id: string; suggestions?: (ctx: C) => AiSuggestion[] }>, ctx: C): AiSuggestion[] {
  const out: AiSuggestion[] = []
  const seen = new Set<string>()
  for (const m of modules) {
    if (!m.suggestions) continue
    try {
      for (const s of m.suggestions(ctx) ?? []) {
        if (seen.has(s.id)) continue
        seen.add(s.id)
        out.push(s)
      }
    } catch (e) {
      console.warn(`Las sugerencias de ${m.id} han fallado; se muestran las demás.`, e)
    }
  }
  return out
}
