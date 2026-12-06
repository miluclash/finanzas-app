// Límite de contexto del asistente (F7): cuánto historial cabe en la ventana del modelo.
//
// Presupuesto para el historial = ventana (`num_ctx`) − prompt de sistema − herramientas enviadas −
// reserva para la respuesta. Los tokens se estiman por caracteres (`charsPerToken`), una cuenta
// barata que no necesita el tokenizador del modelo. La proporción empieza en un valor prudente y se
// calibra con lo que devuelve el modelo: `promptTokens` (el `prompt_eval_count` de Ollama) frente a
// los caracteres que se enviaron en esa misma petición.
//
// Si Ollama reutiliza la caché del prompt, `prompt_eval_count` puede contar solo los tokens nuevos;
// por eso una proporción fuera de lo razonable (`CHARS_PER_TOKEN_MIN`…`MAX`) se descarta.
import type { LlmMessage, LlmToolSchema } from '@shared/core/ai-types'

/** Caracteres por token al empezar (prudente: texto en español con mucho JSON). */
export const DEFAULT_CHARS_PER_TOKEN = 3
/** Proporciones que se aceptan al calibrar (fuera de aquí, la medida no se cree). */
export const CHARS_PER_TOKEN_MIN = 1.5
/**
 * Tope prudente: una proporción alta subestima los tokens y deja pasar más historial del que cabe. Con
 * la caché de Ollama, `prompt_eval_count` cuenta menos tokens y la proporción sale inflada (5 o más).
 */
export const CHARS_PER_TOKEN_MAX = 4.5
/** Ventana si el proveedor no dice la suya. */
export const DEFAULT_CONTEXT_TOKENS = 8192
/** Reserva para la respuesta (con razonamiento, el modelo escribe bastante más antes de contestar). */
export const RESPONSE_RESERVE_TOKENS = 2048
export const RESPONSE_RESERVE_THINK_TOKENS = 4096
/** Lo mínimo que se deja a un resultado de herramienta del turno actual al recortarlo. */
export const MIN_TOOL_RESULT_CHARS = 400
/** Coste fijo aproximado de cada mensaje en la plantilla del modelo (rol y separadores), en caracteres. */
const MESSAGE_OVERHEAD_CHARS = 16

export function estimateTokens(chars: number, charsPerToken = DEFAULT_CHARS_PER_TOKEN): number {
  return Math.ceil(Math.max(0, chars) / charsPerToken)
}

/** Caracteres de un mensaje tal como se envía (texto, llamadas a herramientas y el coste del rol). */
export function messageChars(m: LlmMessage): number {
  let n = m.content.length + MESSAGE_OVERHEAD_CHARS
  if (m.role === 'assistant' && m.toolCalls?.length) n += JSON.stringify(m.toolCalls.map((c) => ({ name: c.name, arguments: c.arguments }))).length
  if (m.role === 'tool') n += m.toolName.length
  return n
}

export function messagesChars(ms: readonly LlmMessage[]): number {
  return ms.reduce((acc, m) => acc + messageChars(m), 0)
}

/** Caracteres de los esquemas de herramientas (el modelo los recibe como JSON en su plantilla). */
export function toolsChars(tools: readonly LlmToolSchema[] | undefined): number {
  return tools?.length ? JSON.stringify(tools).length : 0
}

export interface BudgetInput {
  /** Ventana del modelo en tokens. */
  contextTokens: number
  systemChars: number
  toolsChars: number
  think: boolean
  charsPerToken: number
}

/** Tokens que quedan para el historial (nunca negativo). */
export function historyBudgetTokens(b: BudgetInput): number {
  const reserve = b.think ? RESPONSE_RESERVE_THINK_TOKENS : RESPONSE_RESERVE_TOKENS
  return Math.max(0, b.contextTokens - estimateTokens(b.systemChars + b.toolsChars, b.charsPerToken) - reserve)
}

function clipText(s: string, max: number): string {
  if (s.length <= max) return s
  const note = ' …[resultado recortado]'
  return s.slice(0, Math.max(0, max - note.length)) + note
}

/**
 * Historial que cabe en `budgetTokens`. Siempre se queda el turno actual (desde la última pregunta de
 * Michael); de lo anterior, los mensajes más recientes que quepan, sin huecos y sin empezar por un
 * resultado de herramienta suelto. Si aun así no cabe, se recortan los resultados de herramienta del
 * turno actual (los más antiguos primero, hasta `MIN_TOOL_RESULT_CHARS`). No cambia el original.
 */
export function fitHistory(messages: readonly LlmMessage[], budgetTokens: number, charsPerToken = DEFAULT_CHARS_PER_TOKEN): LlmMessage[] {
  const budgetChars = Math.floor(budgetTokens * charsPerToken)
  let lastUser = -1
  for (let i = messages.length - 1; i >= 0; i--)
    if (messages[i].role === 'user') {
      lastUser = i
      break
    }
  const start = Math.max(0, lastUser)
  const current = messages.slice(start).map((m) => ({ ...m }))
  let used = messagesChars(current)
  if (used > budgetChars) {
    // El turno actual no cabe: se recortan sus resultados de herramienta, del más antiguo al más nuevo.
    for (const m of current) {
      if (used <= budgetChars) break
      if (m.role !== 'tool' || m.content.length <= MIN_TOOL_RESULT_CHARS) continue
      const target = Math.max(MIN_TOOL_RESULT_CHARS, m.content.length - (used - budgetChars))
      const before = m.content.length
      m.content = clipText(m.content, target)
      used -= before - m.content.length
    }
    return current
  }
  let from = start
  while (from > 0) {
    const c = messageChars(messages[from - 1])
    if (used + c > budgetChars) break
    used += c
    from--
  }
  const out = [...messages.slice(from, start), ...current]
  while (out.length && out[0].role === 'tool' && out.length > current.length) out.shift()
  return out
}

/**
 * Proporción calibrada con la última respuesta: `sentChars` caracteres enviados que el modelo contó
 * como `promptTokens`. Si la medida no es razonable (o falta), se queda la anterior.
 */
export function calibrateCharsPerToken(previous: number, sentChars: number, promptTokens: number | undefined): number {
  if (!promptTokens || promptTokens <= 0 || sentChars <= 0) return previous
  const r = sentChars / promptTokens
  return r >= CHARS_PER_TOKEN_MIN && r <= CHARS_PER_TOKEN_MAX ? r : previous
}
