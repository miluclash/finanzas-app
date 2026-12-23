// Orquestador del asistente, novedades de F7, con un proveedor falso: herramientas por módulo (y qué
// pasa si el modelo pide una que no se le envió), fechas relativas en los argumentos, eventos de
// carga, razonamiento y pasos con resumen, `keepAlive` de los ajustes, límite de contexto y su
// calibración, y el prompt que prohíbe pedir la fecha.
import { describe, expect, it } from 'vitest'
import { AI_STEP_SUMMARY_MAX, Assistant, nearbyDays, recentToolNames, shortSummary, summarizeToolResult, systemPrompt, withoutFooter } from '../../../src/main/core/ai/assistant'
import { messagesChars, toolsChars } from '../../../src/main/core/ai/contextBudget'
import { UserError } from '../../../src/main/core/errors'
import type { AiActionToolDef, AiEvent, AiMessage, AiToolDef, LlmChunk } from '../../../src/shared/core/ai-types'
import { FakeProvider, MemorySettings, MemoryStore, calls, eventLog, text, type Script } from './fakes'

type Ctx = { seen: Array<{ tool: string; args: unknown }> }

const read = (name: string, result: (args: unknown) => unknown = () => ({ ok: true })): AiToolDef<Ctx> => ({
  kind: 'read',
  name,
  label: `Consultando ${name}`,
  description: `Herramienta de prueba ${name}.`,
  parameters: { type: 'object', properties: {} },
  run: (ctx, args) => {
    ctx.seen.push({ tool: name, args })
    return result(args)
  }
})

const propose: AiActionToolDef<Ctx> = {
  kind: 'action',
  name: 'finanzas_cosa_crear',
  label: 'Preparando una cosa',
  description: 'Propone crear una cosa.',
  parameters: { type: 'object', properties: {} },
  plan: (ctx, args) => {
    ctx.seen.push({ tool: 'finanzas_cosa_crear', args })
    return { criterion: null, changes: [{ entity: 'cosa', entityId: null, op: 'create', label: 'Cosa', fields: [], payload: args, fingerprint: null }] }
  },
  apply: async () => undefined,
  fingerprint: () => null
}

const TOOLS: AiToolDef<Ctx>[] = [
  read('core_metricas'),
  read('finanzas_resumen', () => ({ total: 3, movimientos: [1, 2, 3] })),
  read('entreno_dia'),
  read('entreno_falla', () => {
    throw new UserError('No hay sesión ese día.')
  }),
  propose
]

const LECTURA = TOOLS.filter((t) => t.kind === 'read').map((t) => t.name)

function setup(script?: Script, opts: { contextTokens?: number; loaded?: string[] | null } = {}) {
  const ctx: Ctx = { seen: [] }
  const store = new MemoryStore()
  const settings = new MemorySettings()
  const provider = new FakeProvider(script)
  provider.contextTokens = opts.contextTokens
  provider.loaded = opts.loaded ?? null
  const log = eventLog()
  const assistant = new Assistant<Ctx>({ ctx, store, settings, provider: () => provider, tools: TOOLS, suggestions: () => [], emit: log.emit, today: () => '2026-11-25' })
  const ask = async (t: string, threadId: string | null = null) => {
    const r = await assistant.send({ threadId, text: t })
    await assistant.wait(r.runId)
    return r
  }
  return { ctx, store, settings, provider, log, assistant, ask }
}

const names = (req: { tools?: Array<{ name: string }> }) => req.tools?.map((t) => t.name)
const toolEvents = (events: AiEvent[]) => events.filter((e): e is Extract<AiEvent, { type: 'tool' }> => e.type === 'tool')

describe('asistente F7: herramientas por módulo', () => {
  it('una pregunta de Finanzas solo lleva las de Finanzas y las del núcleo; una de Entreno, las suyas; una ambigua, todas', async () => {
    // El primer paso de cada pregunta pide una herramienta (así no hay reintento con todas)
    const s = setup((req, n) => (req.messages.at(-1)?.role === 'user' ? calls([req.tools![1].name, {}]) : text(`ok ${n}`)))
    const primera = () => s.provider.requests.filter((r) => r.messages.at(-1)?.role === 'user').at(-1)!
    await s.ask('¿Cuánto he gastado este mes?')
    // Sin pedir ningún cambio, las de acción no van
    expect(names(primera())).toEqual(['core_metricas', 'finanzas_resumen'])
    await s.ask('Apunta un gasto')
    expect(names(primera())).toEqual(['core_metricas', 'finanzas_resumen', 'finanzas_cosa_crear'])
    await s.ask('¿Qué entreno me toca hoy?')
    expect(names(primera())).toEqual(['core_metricas', 'entreno_dia', 'entreno_falla'])
    await s.ask('¿Cómo voy con mis objetivos?')
    expect(names(primera())).toEqual(LECTURA)
  })

  it('una pregunta sin pistas sigue el módulo de lo que se usó antes en la conversación', async () => {
    const s = setup((req) => (req.messages.at(-1)?.role === 'user' ? calls(['entreno_dia', {}]) : text('Vale.')))
    const r = await s.ask('¿Qué me toca hoy?')
    await s.ask('¿Y mañana?', r.threadId)
    expect(names(s.provider.requests.at(-2)!)).toEqual(['core_metricas', 'entreno_dia', 'entreno_falla'])
    expect(recentToolNames(s.store.getThread(r.threadId)!.messages)).toEqual(['entreno_dia'])
  })

  it('si el modelo pide una herramienta que existe pero no se le envió, se ejecuta igual y después se le envían todas', async () => {
    const s = setup((_req, n) => (n === 0 ? calls(['entreno_dia', { fecha: 'hoy' }]) : text('Hecho.')))
    await s.ask('¿Cuánto he gastado?')
    expect(names(s.provider.requests[0])).not.toContain('entreno_dia')
    expect(s.ctx.seen).toEqual([{ tool: 'entreno_dia', args: { fecha: '2026-11-25' } }])
    expect(names(s.provider.requests[1])).toEqual(LECTURA)
    expect(toolEvents(s.log.events).at(-1)).toMatchObject({ state: 'end', ok: true })
  })

  it('mala clasificación: si con las de un módulo contesta sin herramientas, repite una vez con todas y el primer texto no se ve', async () => {
    const s = setup((req, n) => (n === 0 ? text('No tengo ', 'ese dato.') : req.tools?.length === LECTURA.length && n === 1 ? calls(['entreno_dia', {}]) : text('Hoy descansas.')))
    await s.ask('¿Cuánto gasté hoy?')
    expect(names(s.provider.requests[0])).toEqual(['core_metricas', 'finanzas_resumen'])
    expect(names(s.provider.requests[1])).toEqual(LECTURA)
    expect(s.provider.requests).toHaveLength(3)
    const deltas = s.log.events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text)
    expect(deltas.join('')).toMatch(/^Hoy descansas\.\n\n_Datos consultados el 25\/11\/2026 a las \d\d:\d\d: entreno_dia\._$/)
    expect(s.store.messages.filter((m) => m.role === 'assistant').map((m) => withoutFooter(m.content))).toEqual(['', 'Hoy descansas.'])
  })

  it('solo se repite una vez, y si con todas tampoco usa herramientas, su respuesta es la que vale', async () => {
    const s = setup((_req, n) => text(n === 0 ? 'Primero.' : 'Segundo.'), { loaded: [] })
    await s.ask('¿Cuánto gasté hoy?')
    expect(s.provider.requests).toHaveLength(2)
    // El reintento no se anuncia como arranque en frío
    expect(s.log.events.filter((e) => e.type === 'loading' && e.state === 'start')).toEqual([
      expect.objectContaining({ coldStart: true }),
      expect.not.objectContaining({ coldStart: expect.anything() })
    ])
    expect(s.log.events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text)).toEqual(['Segundo.'])
    expect(s.store.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Segundo.' })
  })

  it('con el módulo bien elegido no se repite: la respuesta se emite una vez, entera y ya revisada', async () => {
    const s = setup((_req, n) => (n === 0 ? [{ type: 'delta', text: 'Miro…' }, ...calls(['finanzas_resumen', {}])] : text('Has gastado 3.')))
    await s.ask('¿Cuánto gasté hoy?')
    expect(s.provider.requests).toHaveLength(2)
    expect(s.log.events.filter((e) => e.type === 'delta').map((e) => withoutFooter((e as { text: string }).text))).toEqual(['Miro…', 'Has gastado 3.'])
    const todas = setup(() => text('Hola', ', ¿qué tal?'))
    await todas.ask('Hola')
    expect(todas.provider.requests).toHaveLength(1)
    expect(todas.log.events.filter((e) => e.type === 'delta')).toMatchObject([{ text: 'Hola, ¿qué tal?' }])
  })

  it('una herramienta que no existe vuelve como error claro (y no tumba la respuesta)', async () => {
    const s = setup((_req, n) => (n === 0 ? calls(['finanzas_inventada', {}]) : text('Perdona.')))
    await s.ask('¿Cuánto he gastado?')
    const toolMsg = s.store.messages.find((m) => m.role === 'tool')!
    expect(toolMsg.content).toMatch(/no existe\. Usa solo las herramientas que tienes/)
    expect(s.log.types().at(-1)).toBe('done')
  })
})

describe('asistente F7: fechas relativas y prompt', () => {
  it('«hoy», «ayer» y días de la semana llegan a la herramienta como AAAA-MM-DD (también en las acciones)', async () => {
    const s = setup((_req, n) => (n === 0 ? calls(['entreno_dia', { fecha: 'viernes' }], ['finanzas_cosa_crear', { fecha: 'ayer', nombre: 'lunes' }]) : text('Listo.')))
    await s.ask('hazlo')
    expect(s.ctx.seen).toEqual([
      { tool: 'entreno_dia', args: { fecha: '2026-11-27' } },
      { tool: 'finanzas_cosa_crear', args: { fecha: '2026-11-24', nombre: 'lunes' } }
    ])
    // Lo guardado en el hilo es lo que pidió el modelo (las llamadas), sin tocar
    expect(s.store.messages.find((m) => m.toolCalls)?.toolCalls?.[0].arguments).toEqual({ fecha: 'viernes' })
  })

  it('el prompt prohíbe preguntar la fecha, explica las fechas relativas y trae los días cercanos', () => {
    const p = systemPrompt('2026-11-25')
    expect(p).toMatch(/No preguntes nunca qué día es: usa la fecha de hoy si no te dice otra/)
    expect(p).toMatch(/«hoy», «mañana», «ayer»/)
    expect(p).toContain('miércoles, 25 de noviembre de 2026')
    expect(p).toContain(nearbyDays('2026-11-25'))
    expect(p).toMatch(/es el próximo, hoy incluido/)
    expect(p).toMatch(/«el domingo pasado»/)
    expect(p).not.toMatch(/ESTA semana/)
    expect(nearbyDays('2026-12-06')).toBe(
      'ayer sábado 2026-12-05, hoy domingo 2026-12-06, mañana lunes 2026-12-07, martes 2026-12-08, miércoles 2026-12-09, jueves 2026-12-10, viernes 2026-12-11, sábado 2026-12-12'
    )
  })

  it('el resumen de un paso se lee entero: como mucho 120 caracteres, sin cortar palabras', () => {
    expect(AI_STEP_SUMMARY_MAX).toBe(120)
    expect(summarizeToolResult({ fecha: '2026-12-07', previstas: [], hechas: [] })).toBe('previstas: 0 · hechas: 0')
    expect(summarizeToolResult({ resumen: 'Lunes 07/12/2026 (mañana): toca Fuerza A (18:00).', previstas: [{}] })).toBe('Lunes 07/12/2026 (mañana): toca Fuerza A (18:00).')
    const largo = shortSummary('palabra '.repeat(40))
    expect(largo.length).toBeLessThanOrEqual(120)
    expect(largo).toMatch(/palabra…$/)
    expect(largo).not.toMatch(/recortado/)
    expect(summarizeToolResult('x'.repeat(300)).length).toBeLessThanOrEqual(120)
  })
})

describe('asistente F7: eventos de progreso', () => {
  it('loading start/end por paso; coldStart solo en el primero y si el modelo no estaba cargado', async () => {
    const s = setup((_req, n) => (n === 0 ? calls(['finanzas_resumen', {}]) : text('Ya.')), { loaded: [] })
    await s.ask('¿Cuánto he gastado?')
    const loading = s.log.events.filter((e) => e.type === 'loading')
    expect(loading).toMatchObject([
      { state: 'start', coldStart: true },
      { state: 'end' },
      { state: 'start' },
      { state: 'end' }
    ])
    expect(loading[2]).not.toHaveProperty('coldStart')
    // El fin de la espera llega antes que el primer trozo
    const types = s.log.types()
    expect(types.indexOf('loading')).toBeLessThan(types.indexOf('tool'))
  })

  it('con el modelo cargado, coldStart es false; si el proveedor no lo sabe, no se manda', async () => {
    const cargado = setup(undefined, { loaded: ['qwen3.5:9b'] })
    await cargado.ask('hola')
    expect(cargado.log.events.find((e) => e.type === 'loading')).toMatchObject({ state: 'start', coldStart: false })
    const nose = setup(undefined, { loaded: null })
    await nose.ask('hola')
    expect(nose.log.events.find((e) => e.type === 'loading')).not.toHaveProperty('coldStart')
  })

  it('si el proveedor falla antes del primer trozo, la espera también se cierra y el último evento es el error', async () => {
    const s = setup(() => {
      throw new Error('boom')
    })
    await s.ask('hola')
    expect(s.log.types()).toEqual(['start', 'loading', 'loading', 'error'])
  })

  it('el razonamiento llega como eventos thinking y no se guarda en el mensaje', async () => {
    const s = setup(() => [{ type: 'thinking', text: 'Veamos' }, { type: 'thinking', text: '…' }, { type: 'delta', text: 'Hola' }, { type: 'done' }] as LlmChunk[])
    await s.ask('hola')
    expect(s.log.events.filter((e) => e.type === 'thinking').map((e) => (e as { text: string }).text)).toEqual(['Veamos', '…'])
    expect(s.store.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Hola' })
  })

  it('pasos de herramienta numerados, con resumen breve del resultado (o del error, o de la propuesta)', async () => {
    const s = setup((_req, n) =>
      n === 0 ? calls(['finanzas_resumen', {}], ['entreno_falla', {}]) : n === 1 ? calls(['finanzas_cosa_crear', { x: 1 }]) : text('Listo.')
    )
    await s.ask('hazlo')
    expect(toolEvents(s.log.events).filter((e) => e.state === 'end')).toMatchObject([
      { name: 'finanzas_resumen', step: 1, ok: true, summary: 'total: 3 · movimientos: 3' },
      { name: 'entreno_falla', step: 1, ok: false, summary: 'No hay sesión ese día.' },
      { name: 'finanzas_cosa_crear', step: 2, ok: true, summary: '1 propuesta para confirmar' }
    ])
    expect(toolEvents(s.log.events).filter((e) => e.state === 'start').map((e) => e.step)).toEqual([1, 1, 2])
  })

  it('summarizeToolResult: totales y listas, nunca el resultado entero', () => {
    expect(summarizeToolResult(null)).toBe('Sin datos')
    expect(summarizeToolResult([1, 2])).toBe('2 resultados')
    expect(summarizeToolResult({ coincidencias: 34, suma: '1,00 €', movimientos: new Array(20).fill(0) })).toBe('coincidencias: 34 · movimientos: 20')
    expect(summarizeToolResult({ mesAnterior: [], dias: [1] })).toBe('mes anterior: 0 · dias: 1')
    expect(summarizeToolResult({ proxima: { fecha: '2026-11-26' } })).toBe('Datos recibidos')
    expect(summarizeToolResult({ proxima: null })).toBe('Sin datos')
    expect(summarizeToolResult('x'.repeat(500)).length).toBeLessThanOrEqual(140)
  })
})

describe('asistente F7: ajustes y contexto', () => {
  it('keepAlive de los ajustes va en cada petición', async () => {
    const s = setup()
    s.settings.value.keepAlive = '-1'
    await s.ask('hola')
    expect(s.provider.requests[0].keepAlive).toBe('-1')
    s.settings.value.keepAlive = '30m'
    await s.ask('hola')
    expect(s.provider.requests[1].keepAlive).toBe('30m')
  })

  it('el historial se recorta por tokens según la ventana del proveedor, y la pregunta actual siempre va', async () => {
    const largo = 'z'.repeat(6000)
    const s = setup(() => text(largo), { contextTokens: 6000 })
    const r = await s.ask('primera')
    for (let i = 0; i < 4; i++) await s.ask(`pregunta ${i}`, r.threadId)
    const last = s.provider.requests.at(-1)!
    expect(last.messages.at(-1)).toMatchObject({ role: 'user', content: 'pregunta 3' })
    // Con 6000 tokens de ventana no caben las cinco respuestas de 6000 caracteres
    const asistentes = last.messages.filter((m) => m.role === 'assistant').length
    expect(asistentes).toBeLessThan(4)
    const big = setup(() => text(largo), { contextTokens: 200_000 })
    const r2 = await big.ask('primera')
    for (let i = 0; i < 4; i++) await big.ask(`pregunta ${i}`, r2.threadId)
    expect(big.provider.requests.at(-1)!.messages.filter((m) => m.role === 'assistant')).toHaveLength(4)
  })

  it('la estimación se calibra con los tokens que devuelve el modelo (y no con una medida absurda)', async () => {
    // El modelo «cuenta» los tokens de lo enviado con la proporción que toque en cada prueba
    let ratio = 0
    const s = setup((req) => [{ type: 'delta', text: 'ok' }, { type: 'done', promptTokens: ratio ? Math.round((messagesChars(req.messages) + toolsChars(req.tools)) / ratio) : 1 }] as LlmChunk[])
    expect(s.assistant.estimatedCharsPerToken).toBe(3)
    await s.ask('hola')
    expect(s.assistant.estimatedCharsPerToken).toBe(3)
    ratio = 4
    await s.ask('hola')
    expect(s.assistant.estimatedCharsPerToken).toBeCloseTo(4, 1)
    // Por encima del tope (p. ej. con la caché de Ollama) se queda la anterior
    ratio = 5.5
    await s.ask('hola')
    expect(s.assistant.estimatedCharsPerToken).toBeCloseTo(4, 1)
  })

  it('recentToolNames: solo los dos turnos anteriores a la última pregunta', () => {
    const m = (role: AiMessage['role'], toolName?: string): AiMessage => ({ id: '', threadId: '', role, content: '', createdAt: '', ...(toolName ? { toolName } : {}) })
    const msgs = [m('user'), m('tool', 'finanzas_a'), m('user'), m('tool', 'entreno_b'), m('user'), m('tool', 'entreno_c'), m('assistant'), m('user')]
    expect(recentToolNames(msgs)).toEqual(['entreno_c', 'entreno_b'])
    expect(recentToolNames([m('user')])).toEqual([])
  })
})
