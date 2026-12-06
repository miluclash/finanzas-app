// Límite de contexto (F7): presupuesto del historial, recorte por tokens estimados y calibración con
// los tokens que cuenta el modelo.
import { describe, expect, it } from 'vitest'
import {
  CHARS_PER_TOKEN_MAX,
  DEFAULT_CHARS_PER_TOKEN,
  MIN_TOOL_RESULT_CHARS,
  RESPONSE_RESERVE_THINK_TOKENS,
  RESPONSE_RESERVE_TOKENS,
  calibrateCharsPerToken,
  estimateTokens,
  fitHistory,
  historyBudgetTokens,
  messageChars,
  messagesChars,
  toolsChars
} from '../../../src/main/core/ai/contextBudget'
import type { LlmMessage } from '../../../src/shared/core/ai-types'

const u = (content: string): LlmMessage => ({ role: 'user', content })
const a = (content: string): LlmMessage => ({ role: 'assistant', content })
const call = (): LlmMessage => ({ role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'core_x', arguments: { n: 1 } }] })
const tool = (content: string): LlmMessage => ({ role: 'tool', content, toolCallId: 'c1', toolName: 'core_x' })

describe('límite de contexto', () => {
  it('estimación de tokens y caracteres de mensajes y herramientas', () => {
    expect(estimateTokens(300)).toBe(100)
    expect(estimateTokens(301)).toBe(101)
    expect(estimateTokens(400, 4)).toBe(100)
    expect(messageChars(u('hola'))).toBeGreaterThan(4)
    expect(messageChars(call())).toBeGreaterThan(messageChars(a('')))
    expect(messagesChars([u('a'), a('b')])).toBe(messageChars(u('a')) + messageChars(a('b')))
    expect(toolsChars(undefined)).toBe(0)
    expect(toolsChars([{ name: 'x', description: 'y', parameters: { type: 'object', properties: {} } }])).toBeGreaterThan(10)
  })

  it('presupuesto = ventana − sistema − herramientas − reserva (más reserva con razonamiento); nunca negativo', () => {
    const base = { contextTokens: 12_288, systemChars: 3_000, toolsChars: 9_000, charsPerToken: 3 }
    expect(historyBudgetTokens({ ...base, think: false })).toBe(12_288 - 4_000 - RESPONSE_RESERVE_TOKENS)
    expect(historyBudgetTokens({ ...base, think: true })).toBe(12_288 - 4_000 - RESPONSE_RESERVE_THINK_TOKENS)
    expect(historyBudgetTokens({ ...base, toolsChars: 100_000, think: false })).toBe(0)
  })

  it('se queda el turno actual y lo más reciente que quepa, sin huecos ni resultados sueltos al principio', () => {
    const big = 'x'.repeat(3000)
    const hist = [u('vieja ' + big), call(), tool(big), a('respuesta vieja'), u('reciente'), a('respuesta reciente'), u('actual')]
    // Todo cabe
    expect(fitHistory(hist, 100_000)).toEqual(hist)
    // Solo caben los últimos mensajes (los de 3000 caracteres no)
    const small = fitHistory(hist, 200)
    expect(small.map((m) => m.content)).toEqual(['respuesta vieja', 'reciente', 'respuesta reciente', 'actual'])
    // Un resultado de herramienta no queda suelto al principio
    const mid = fitHistory(hist, estimateTokens(messagesChars(hist.slice(2))) + 1)
    expect(mid[0].role).not.toBe('tool')
    expect(mid.at(-1)).toEqual(u('actual'))
  })

  it('si el turno actual no cabe, se recortan sus resultados de herramienta (los más antiguos primero), no la pregunta', () => {
    const big = 'y'.repeat(10_000)
    const hist = [u('antes'), a('ok'), u('pregunta'), call(), tool(big), call(), tool(big)]
    const out = fitHistory(hist, 2_000)
    expect(out[0]).toEqual(u('pregunta'))
    const tools = out.filter((m) => m.role === 'tool')
    expect(tools).toHaveLength(2)
    expect(tools[0].content.length).toBeLessThan(10_000)
    expect(tools[0].content).toMatch(/recortado\]$/)
    expect(tools.every((m) => m.content.length >= MIN_TOOL_RESULT_CHARS)).toBe(true)
    // El original no cambia
    expect((hist[4] as { content: string }).content).toHaveLength(10_000)
  })

  it('calibración: se acepta una proporción razonable; una absurda (p. ej. con caché) o sin tokens, no', () => {
    expect(calibrateCharsPerToken(DEFAULT_CHARS_PER_TOKEN, 12_000, 3_000)).toBe(4)
    expect(calibrateCharsPerToken(DEFAULT_CHARS_PER_TOKEN, 12_000, undefined)).toBe(DEFAULT_CHARS_PER_TOKEN)
    expect(calibrateCharsPerToken(DEFAULT_CHARS_PER_TOKEN, 12_000, 0)).toBe(DEFAULT_CHARS_PER_TOKEN)
    expect(calibrateCharsPerToken(3.5, 12_000, 100)).toBe(3.5)
    // Tope prudente de 4,5: 5 caracteres por token ya no se cree
    expect(CHARS_PER_TOKEN_MAX).toBe(4.5)
    expect(calibrateCharsPerToken(3, 12_000, 2_400)).toBe(3)
    expect(calibrateCharsPerToken(3, 12_000, 2_700)).toBeCloseTo(4.44, 2)
    expect(calibrateCharsPerToken(3.5, 12_000, Math.floor(12_000 / CHARS_PER_TOKEN_MAX) - 50)).toBe(3.5)
  })
})
