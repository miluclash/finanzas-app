// Herramientas por módulo (F7): la pregunta decide si se envían las de Finanzas, las de Entreno o
// todas; las del núcleo van siempre; en caso de duda, todas.
import { describe, expect, it } from 'vitest'
import { classifyQuestion, mentionedModules, toolOwner, toolsForScope } from '../../../src/main/core/ai/toolFilter'

describe('herramientas por módulo', () => {
  it('preguntas de Finanzas', () => {
    for (const q of [
      '¿Cuánto he gastado en ocio este mes?',
      '¿Qué saldo tengo en la cuenta corriente?',
      'Apunta 12,99 € de Steam',
      '¿Voy bien con el presupuesto de noviembre?',
      'Pasa los movimientos de Amazon a Compras',
      '¿Cuánto llevo ahorrado para el viaje?',
      '¿Cómo va mi patrimonio?',
      '¿Qué recibos tengo pendientes?'
    ])
      expect(classifyQuestion(q), q).toBe('finanzas')
  })

  it('preguntas de Entreno', () => {
    for (const q of [
      '¿Qué entreno me toca hoy?',
      '¿Qué me toca?',
      '¿Cómo va mi press banca?',
      'Mueve la sesión de pierna al viernes',
      '¿Cuántos metros nadé la semana pasada?',
      '¿Cuál es mi récord en sentadilla?',
      'Cambia la rutina de Torso A',
      '¿Cuántos km corrí este mes?'
    ])
      expect(classifyQuestion(q), q).toBe('entreno')
  })

  it('de los dos, o de ninguno sin pistas: todas', () => {
    expect(classifyQuestion('¿Cuánto me gasto en el gimnasio?')).toBe('all')
    expect(classifyQuestion('¿Cómo voy con mis objetivos?')).toBe('all')
    expect(classifyQuestion('Hola')).toBe('all')
    expect(classifyQuestion('Resúmeme la semana')).toBe('all')
  })

  it('sin palabras del módulo, decide lo usado en la conversación (si es de un solo módulo)', () => {
    expect(classifyQuestion('¿Y el mes anterior?', ['finanzas_resumen_mes', 'core_metrica_calcular'])).toBe('finanzas')
    expect(classifyQuestion('¿Y mañana?', ['entreno_dia'])).toBe('entreno')
    expect(classifyQuestion('¿Y mañana?', ['entreno_dia', 'finanzas_alertas'])).toBe('all')
    expect(classifyQuestion('¿Y mañana?', ['core_metricas_lista'])).toBe('all')
    // La pregunta manda sobre la conversación
    expect(classifyQuestion('¿Y cuánto gasté?', ['entreno_dia'])).toBe('finanzas')
  })

  it('palabras enteras donde hace falta: «cuéntame», «tocar», «corriente» o «series» de televisión no deciden solas', () => {
    expect(mentionedModules('Cuéntame algo')).toEqual({ finanzas: false, entreno: false })
    expect(mentionedModules('¿Qué tengo que tocar?')).toEqual({ finanzas: false, entreno: false })
    expect(mentionedModules('saldo de la corriente').entreno).toBe(false)
    expect(mentionedModules('Me sale caro en euros').finanzas).toBe(true)
    expect(mentionedModules('Son 30 €').finanzas).toBe(true)
  })

  it('costes, cuotas y pagos cuentan como Finanzas: con algo de Entreno, todas', () => {
    expect(classifyQuestion('¿Cuánto me cuesta la piscina al mes?')).toBe('all')
    expect(classifyQuestion('¿Cuánto pago de cuota del gimnasio?')).toBe('all')
    expect(classifyQuestion('¿Cuánto me costó el seguro?')).toBe('finanzas')
    expect(classifyQuestion('¿Cuánto pagué de luz?')).toBe('finanzas')
    expect(classifyQuestion('¿Qué me sale más barato?')).toBe('finanzas')
    // «cuestión» o «costumbre» no son de dinero
    expect(mentionedModules('Una cuestión: como de costumbre').finanzas).toBe(false)
  })

  it('tras un turno de Entreno, «¿y en Mercadona?», «¿y en el súper?» o «¿y en la tienda?» son de Finanzas', () => {
    for (const q of ['¿Y en Mercadona?', '¿y en el súper?', '¿Y en la tienda de deportes?', '¿Y en ese comercio?'])
      expect(classifyQuestion(q, ['entreno_semana']), q).toBe('finanzas')
    // Un comercio que no conoce sigue lo de antes (y el orquestador repite con todas si no usa herramientas)
    expect(classifyQuestion('¿Y en Zara?', ['entreno_semana'])).toBe('entreno')
  })

  it('toolOwner y toolsForScope: las del núcleo van siempre', () => {
    expect(toolOwner('finanzas_resumen_mes')).toBe('finanzas')
    expect(toolOwner('core_grafico_crear')).toBe('core')
    expect(toolOwner('otra_cosa')).toBeNull()
    const tools = [{ name: 'core_a' }, { name: 'finanzas_b' }, { name: 'entreno_c' }]
    expect(toolsForScope(tools, 'finanzas').map((t) => t.name)).toEqual(['core_a', 'finanzas_b'])
    expect(toolsForScope(tools, 'entreno').map((t) => t.name)).toEqual(['core_a', 'entreno_c'])
    expect(toolsForScope(tools, 'all').map((t) => t.name)).toEqual(['core_a', 'finanzas_b', 'entreno_c'])
  })
})
