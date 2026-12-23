// Datos exactos del asistente: resultados que no caben, cifras y fechas sin respaldo, preguntas de los
// dos módulos, órdenes sin propuesta y pie con la procedencia. Datos inventados.
import { describe, expect, it } from 'vitest'
import { Assistant, systemPrompt, withoutFooter, type DataAsOf } from '../../../src/main/core/ai/assistant'
import { fitResult, isIncomplete } from '../../../src/main/core/ai/fitResult'
import { asksBothModules, ordersChange, wantsChange } from '../../../src/main/core/ai/toolFilter'
import { collectFacts, fixWeekdays, unverified } from '../../../src/main/core/ai/verify'
import { LlmError } from '../../../src/main/core/ai/llmError'
import type { AiToolDef, LlmChunk } from '../../../src/shared/core/ai-types'
import { FakeProvider, MemorySettings, MemoryStore, calls, eventLog, text, type Script } from './fakes'

const HOY = '2026-11-25'
const revisar = (respuesta: string, datos: unknown, pregunta = '') => unverified(respuesta, collectFacts([JSON.stringify(datos)], [], pregunta, HOY))

describe('comprobación de cifras y fechas', () => {
  const datos = { saldo: '2.752,86 €', cambio: '-3,40 €', pct: '12,5 %', pesoKg: 82.5, distanciaKm: 1.5, duracionMin: 88, fecha: '2026-10-19', inicio: '2026-10-18T13:23', sesiones: new Array(14).fill('x') }

  it.each([
    'Tienes **2.752,86 €** y bajó 3,40 €.',
    'Tienes unos 2.753 €.',
    'Es un 12,5 % y 82,5 kg.',
    'Nadaste 1500 m (1,5 km) en 1 h 28 min.',
    'Fue el 19/10, es decir, el 19 de octubre de 2026 (2026-10-19).',
    'El 18/10/2026 a las 13:23.',
    'Son 14 sesiones.',
    'El 19-10 y el lunes 19-10-2026.',
    'El último fue el 19.',
    'El domingo 18 a las 13:23.',
    'El lunes 19 y del 18 al 19 de octubre.',
    'Hoy es 25/11/2026 y ayer fue 24 de noviembre.',
    '1. Uno\n2. Otro\n11. Las 2 cuentas'
  ])('acepta «%s»', (t) => expect(revisar(t, datos)).toEqual([]))

  it.each([
    ['Tienes 2.572,86 €.', '2.572,86 €'],
    ['Levantas 85 kg.', '85 kg'],
    ['Fue el 20/10/2026.', '20/10/2026'],
    ['Fue el 20 de octubre.', '20 de octubre'],
    ['El récord es del 19 de octubre de 2025.', '19 de octubre de 2025'],
    ['Hiciste 9 sesiones.', '9 sesiones'],
    ['Gastaste 7 €.', '7 €'],
    ['El martes 12.', 'martes 12'],
    ['El 21-10.', '21-10'],
    ['A las 14:23.', '14:23']
  ])('rechaza «%s»', (t, malo) => expect(revisar(t, datos)).toEqual([malo]))

  it('corrige el día de la semana de una fecha conocida y no toca lo demás', () => {
    const f = collectFacts(['{"a":"2026-11-18","b":"2026-11-21"}'], [], '', HOY)
    expect(fixWeekdays('El lunes 18 de noviembre y el Viernes, 21/11/2026; el miércoles 2026-11-18.', f)).toBe('El miércoles 18 de noviembre y el Sábado, 21/11/2026; el miércoles 2026-11-18.')
    expect(fixWeekdays('El viernes 21, el martes 18 y el lunes 18 de noviembre.', f)).toBe('El sábado 21, el miércoles 18 y el miércoles 18 de noviembre.')
    expect(fixWeekdays('El lunes 3 de marzo.', f)).toBe('El lunes 3 de marzo.')
  })

  it('una hora o una cantidad tras el día de la semana no es un día del mes', () => {
    const f = collectFacts(['{"a":"2026-11-18","b":"2026-11-20","hora":"18:30","min":20}'], [], '', HOY)
    for (const t of ['Torso el jueves 18:30.', 'Lunes 20 minutos.', 'El lunes 20 kg.']) expect(fixWeekdays(t, f)).toBe(t)
    expect(unverified('Torso el jueves 18:30.', f)).toEqual([])
  })

  it('una fecha cercana no vale solo por ser cercana', () => {
    expect(revisar('Fue el 22/11/2026.', { ultimo: '2026-11-19' })).toEqual(['22/11/2026'])
  })

  it('la pregunta también respalda; los ids no', () => {
    expect(revisar('Apunto 47 €.', {}, 'Apunta 47 € de gasolina')).toEqual([])
    expect(revisar('Son 321 €.', { id: 321 })).toEqual(['321 €'])
  })
})

describe('resultados que no caben', () => {
  const lista = (n: number, asc: boolean) => Array.from({ length: n }, (_, i) => ({ mes: `20${String(asc ? 10 + i : 90 - i).padStart(2, '0')}-01`, valor: `${i},00 €` }))

  it('quita elementos enteros, dice cuántos faltan y sigue siendo JSON', () => {
    const out = fitResult(JSON.stringify({ total: 60, puntos: lista(60, true) }), 900)
    expect(out.length).toBeLessThanOrEqual(900)
    const o = JSON.parse(out) as { incompleto: string; total: number; puntos: Array<{ mes: string }> }
    expect(isIncomplete(out)).toBe(true)
    expect(o.total).toBe(60)
    expect(o.incompleto).toContain(`${o.puntos.length} de 60 en «puntos»`)
    // De antiguo a nuevo: se queda lo reciente
    expect(o.puntos.at(-1)!.mes).toBe('2069-01')
    // De nuevo a antiguo: se queda el principio
    const b = JSON.parse(fitResult(JSON.stringify({ puntos: lista(60, false) }), 900)) as typeof o
    expect(b.puntos[0].mes).toBe('2090-01')
  })

  it('dos listas con el mismo nombre se cuentan por separado; una lista de uno se recorta por dentro', () => {
    const xs = lista(60, true)
    const o = JSON.parse(fitResult(JSON.stringify({ a: { datos: xs }, b: { datos: xs.slice(0, 40) } }), 700)) as { incompleto: string }
    expect(o.incompleto).toMatch(/de 60 en «a\.datos»/)
    expect(o.incompleto).toMatch(/de 40 en «b\.datos»/)
    const uno = JSON.parse(fitResult(JSON.stringify({ ejercicios: [{ nombre: 'x', series: xs }] }), 700)) as { incompleto: string; ejercicios: unknown[] }
    expect(uno.ejercicios).toHaveLength(1)
    expect(uno.incompleto).toContain('de 60 en «ejercicios.series»')
  })

  it('si cabe no se toca; recortar dos veces conserva el aviso', () => {
    expect(fitResult('{"a":1}', 100)).toBe('{"a":1}')
    expect(isIncomplete('{"a":1}')).toBe(false)
    const una = fitResult(JSON.stringify(lista(60, true)), 1500)
    expect(isIncomplete(fitResult(una, 700))).toBe(true)
    expect(isIncomplete(fitResult('x'.repeat(500), 100))).toBe(true)
  })
})

describe('qué pide la pregunta', () => {
  it('cambios y órdenes', () => {
    for (const q of ['Apunta un gasto de 3 €', 'Mueve la sesión de mañana al sábado', 'Hazme un gráfico', 'Sí, adelante', '¿Puedes cambiar la categoría?', 'Establece un presupuesto de 200 €', 'Gasté 12 € en el súper ayer', 'Aplaza la sesión de mañana al sábado', 'Asigna la categoría Ocio', 'Quiero un objetivo de 100 kg']) expect(wantsChange(q), q).toBe(true)
    for (const q of ['¿Cuánto gasté la semana pasada?', '¿Cuál es mi récord en press banca?', '¿Qué me toca hoy?', '¿Qué saldo tengo?', 'Dime cuánto gasté en noviembre']) expect(wantsChange(q), q).toBe(false)
    expect(ordersChange('Mueve la sesión de mañana al sábado')).toBe(true)
    expect(ordersChange('Por favor, apúntame un café')).toBe(true)
    for (const q of ['¿Cuánto ha cambiado mi patrimonio?', '¿Sube mi volumen?', '¿Cambia mucho mi gasto?', 'Marca personal en press banca']) expect(ordersChange(q), q).toBe(false)
  })

  it('preguntas con una parte de cada módulo', () => {
    expect(asksBothModules('¿Cuánto me gasto al mes en el gimnasio y cuántas veces voy?')).toBe(true)
    expect(asksBothModules('¿Cómo voy esta semana con el dinero y con el entreno?')).toBe(true)
    expect(asksBothModules('¿Cuánto me gasto en el gimnasio?')).toBe(false)
    expect(asksBothModules('¿Cuánto gasté en ocio y en comida?')).toBe(false)
  })
})

const read = (name: string, label: string, result: unknown): AiToolDef<null> => ({
  kind: 'read', name, label, description: 'Prueba.', parameters: { type: 'object', properties: {} }, run: () => result
})
const mover: AiToolDef<null> = {
  kind: 'action', name: 'entreno_semana_mover', label: 'Preparando', description: 'Prueba.', parameters: { type: 'object', properties: {} },
  plan: () => ({ criterion: null, changes: [{ entity: 'x', entityId: null, op: 'update', label: 'Mover', fields: [], payload: {}, fingerprint: null }] }),
  apply: async () => undefined, fingerprint: () => null
}

function montar(script: Script, opts: { contextTokens?: number; think?: boolean } = {}) {
  const provider = new FakeProvider(script)
  provider.contextTokens = opts.contextTokens
  const store = new MemoryStore()
  const settings = new MemorySettings()
  settings.value.think = opts.think ?? false
  const log = eventLog()
  const asOf: DataAsOf[] = [{ module: 'finanzas', label: 'último movimiento apuntado', date: '2026-11-24' }, { module: 'entreno', label: 'último entreno guardado', date: '2026-11-19' }]
  const a = new Assistant<null>({
    ctx: null, store, settings, provider: () => provider, suggestions: () => [], emit: log.emit, today: () => HOY, dataAsOf: () => asOf, now: () => new Date(2026, 10, 25, 9, 5),
    tools: [
      read('finanzas_resumen_mes', 'Consultando el resumen del mes', { gasto: '39,95 €' }),
      read('entreno_semana', 'Consultando la semana', { hechas: 4 }),
      read('finanzas_lista', 'Buscando movimientos', { movimientos: Array.from({ length: 200 }, (_, i) => ({ descripcion: `Compra ficticia ${i}`, importe: `${i},50 €` })) }),
      mover
    ]
  })
  const ask = async (t: string, threadId: string | null = null) => {
    const r = await a.send({ threadId, text: t })
    await a.wait(r.runId)
    return { ...r, final: store.messages.at(-1)!.content, visto: log.events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text).join('') }
  }
  return { provider, store, ask }
}

describe('revisión antes de enseñar la respuesta', () => {
  it('una cifra sin respaldo se corrige, y la mala no se llega a ver', async () => {
    const s = montar((_r, n) => (n === 0 ? calls(['finanzas_resumen_mes', {}]) : text(n === 1 ? 'Has gastado 93,95 €.' : 'Has gastado 39,95 €.')))
    const r = await s.ask('¿Cuánto he gastado?')
    expect(s.provider.requests[2].messages.at(-1)).toMatchObject({ role: 'system', content: expect.stringContaining('93,95 €') })
    expect(r.visto).not.toContain('93,95')
    expect(r.final).toBe('Has gastado 39,95 €.\n\n_Datos consultados el 25/11/2026 a las 09:05: el resumen del mes. Último movimiento apuntado: 24/11/2026._')
  })

  it('si insiste, se enseña con un aviso y no se repite más', async () => {
    const s = montar((_r, n) => (n === 0 ? calls(['finanzas_resumen_mes', {}]) : text('Has gastado 93,95 €.')))
    const r = await s.ask('¿Cuánto he gastado?')
    expect(s.provider.requests).toHaveLength(3)
    expect(r.final).toContain('**Aviso de la app:** no he podido comprobar con tus datos: 93,95 €.')
  })

  it('pregunta doble: si solo consulta una parte, se le pide la otra', async () => {
    const s = montar((_r, n) => (n === 0 ? calls(['finanzas_resumen_mes', {}]) : n === 1 ? text('39,95 €.') : n === 2 ? calls(['entreno_semana', {}]) : text('39,95 € y 4 sesiones.')))
    const r = await s.ask('¿Cuánto me gasto en el gimnasio y cuántas veces voy?')
    expect(s.provider.requests[2].messages.at(-1)!.content).toMatch(/parte de entreno/)
    expect(withoutFooter(r.final)).toBe('39,95 € y 4 sesiones.')
    expect(r.final).toMatch(/Último entreno guardado: 19\/11\/2026/)
  })

  it('pregunta doble con los pasos agotados en una parte: aun así se le deja consultar la otra', async () => {
    const s = montar((r, n) => (n < 6 ? calls(['finanzas_resumen_mes', {}]) : n === 6 ? text('No hay entrenos.') : n === 7 && r.tools ? calls(['entreno_semana', {}]) : text('39,95 € y 4 sesiones.')))
    expect(withoutFooter((await s.ask('¿Cuánto me gasto en el gimnasio y cuántas veces voy?')).final)).toBe('39,95 € y 4 sesiones.')
  })

  it('respuesta en blanco: se pide otra vez y, si sigue en blanco, se dice', async () => {
    const s = montar((_r, n) => (n === 0 ? calls(['entreno_semana', {}]) : text(n === 1 ? '' : 'Hiciste 4 sesiones.')))
    expect(withoutFooter((await s.ask('¿Qué entrené?')).final)).toBe('Hiciste 4 sesiones.')
    const p = montar((_r, n) => (n === 0 ? calls(['entreno_semana', {}]) : text('')))
    expect((await p.ask('¿Qué entrené?')).final).toMatch(/^No he conseguido preparar la respuesta/)
    expect(p.provider.requests).toHaveLength(3)
  })

  it('texto con una cifra sin respaldo junto a una consulta: ni se ve ni se guarda', async () => {
    const s = montar((_r, n) => (n === 0 ? [{ type: 'delta', text: 'Has gastado 93,95 €. Lo compruebo.' }, ...calls(['finanzas_resumen_mes', {}])] : text('Has gastado 39,95 €.')))
    const r = await s.ask('¿Cuánto he gastado?')
    expect(r.visto).not.toContain('93,95')
    expect(JSON.stringify(s.store.messages)).not.toContain('93,95')
  })

  it('sin herramientas al principio: el borrador no se ve aunque haya que corregirlo', async () => {
    const s = montar((_r, n) => (n === 0 ? text('Tienes un saldo de ', '77 €.') : n === 1 ? calls(['finanzas_resumen_mes', {}]) : text('Tienes 39,95 €.')))
    expect((await s.ask('Hola, resúmeme todo')).visto).toMatch(/^Tienes 39,95 €\./)
  })

  it('si falla al corregir, queda el borrador con su aviso; cortada a mitad, sin la cifra incompleta', async () => {
    const s = montar((_r, n) => {
      if (n === 2) throw new LlmError('timeout', 'Tarda demasiado.')
      return n === 0 ? calls(['finanzas_resumen_mes', {}]) : text('Has gastado 93,95 €.')
    })
    expect((await s.ask('¿Cuánto he gastado?')).final).toMatch(/93,95 €\.\n\n\*\*Aviso de la app/)
    const p = montar((_r, n) => (n === 0 ? calls(['finanzas_resumen_mes', {}]) : (async function* (): AsyncGenerator<LlmChunk> {
      yield { type: 'delta', text: 'Has gastado 3' }
      throw new LlmError('aborted', 'Cancelada.')
    })()))
    expect(withoutFooter((await p.ask('¿Cuánto he gastado?')).final)).toBe('Has gastado ')
  })

  it('una aclaración («la de torso») mantiene las acciones de la orden anterior', async () => {
    const s = montar((_r, n) => (n === 0 ? text('¿Cuál muevo?') : calls(['entreno_semana_mover', {}])))
    const r = await s.ask('Mueve la sesión de mañana al sábado')
    const antes = s.provider.requests.length
    await s.ask('¿La de torso?', r.threadId)
    expect(s.provider.requests[antes].tools?.map((t) => t.name)).toContain('entreno_semana_mover')
  })

  it('una orden sin propuesta se reclama; si el modelo pregunta algo, no', async () => {
    const s = montar((_r, n) => (n === 0 ? calls(['entreno_semana', {}]) : n === 1 ? text('Mañana tienes torso.') : n === 2 ? calls(['entreno_semana_mover', {}]) : text('Revísalo en la tarjeta.')))
    await s.ask('Mueve la sesión de mañana al sábado')
    expect(s.store.messages.at(-1)!.proposals).toHaveLength(1)
    const p = montar((_r, n) => (n === 0 ? calls(['entreno_semana', {}]) : text('Hay varias: ¿cuál muevo?')))
    await p.ask('Mueve la sesión de mañana al sábado')
    expect(p.provider.requests).toHaveLength(2)
  })

  it('datos que no caben: aviso al final; con razonamiento, primero se deja sitio a los datos', async () => {
    const script: Script = (_r, n) => (n === 0 ? calls(['finanzas_lista', {}]) : text('Hay muchas compras.'))
    const s = montar(script, { contextTokens: 3500 })
    expect((await s.ask('¿Qué compras tengo?')).final).toMatch(/puede estar incompleta/)
    const t = montar(script, { contextTokens: 7500, think: true })
    expect(t.provider.requests).toHaveLength(0)
    await t.ask('¿Qué compras tengo?')
    expect(t.provider.requests.map((r) => r.think)).toEqual([true, false])
  })

  it('el pie no se reenvía al modelo y el prompt dice hasta dónde llegan los datos', async () => {
    const s = montar((_r, n) => (n % 2 === 0 ? calls(['finanzas_resumen_mes', {}]) : text('Son 39,95 €.')))
    const r = await s.ask('¿Cuánto he gastado?')
    await s.ask('¿Y ahora?', r.threadId)
    const ultima = s.provider.requests.at(-1)!
    expect(ultima.messages.filter((m) => m.role === 'assistant').map((m) => m.content)).toContain('Son 39,95 €.')
    expect(ultima.messages[0].content).toContain('último entreno guardado, 2026-11-19')
    expect(systemPrompt(HOY)).not.toContain('Hasta dónde llegan')
  })
})
