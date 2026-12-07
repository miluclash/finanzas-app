// Fechas relativas en los argumentos de las herramientas (F7): «hoy», «mañana», días de la semana (el
// próximo, hoy incluido; «el X pasado», el último antes de hoy), semanas, meses y fecha con hora.
// Hoy = miércoles 25/11/2026 (semana del 23 al 29) salvo donde se diga.
import { describe, expect, it } from 'vitest'
import {
  mondayOfDate,
  resolveDateArgs,
  resolveRelativeDate,
  resolveRelativeDateTime,
  resolveRelativeMonth,
  resolveRelativeWeek
} from '../../../src/main/core/ai/fechas'

const HOY = '2026-11-25'

describe('fechas relativas', () => {
  it('hoy, mañana, pasado mañana, ayer y anteayer (sin distinguir mayúsculas ni tildes, con o sin «el»)', () => {
    expect(resolveRelativeDate('hoy', HOY)).toBe('2026-11-25')
    expect(resolveRelativeDate(' Hoy. ', HOY)).toBe('2026-11-25')
    expect(resolveRelativeDate('mañana', HOY)).toBe('2026-11-26')
    expect(resolveRelativeDate('manana', HOY)).toBe('2026-11-26')
    expect(resolveRelativeDate('pasado mañana', HOY)).toBe('2026-11-27')
    expect(resolveRelativeDate('ayer', HOY)).toBe('2026-11-24')
    expect(resolveRelativeDate('anteayer', HOY)).toBe('2026-11-23')
    expect(resolveRelativeDate('antes de ayer', HOY)).toBe('2026-11-23')
  })

  it('un día de la semana sin más es el próximo, hoy incluido (hoy domingo 6/12)', () => {
    const DOM = '2026-12-06'
    expect(resolveRelativeDate('domingo', DOM)).toBe('2026-12-06')
    expect(resolveRelativeDate('lunes', DOM)).toBe('2026-12-07')
    expect(resolveRelativeDate('el lunes', DOM)).toBe('2026-12-07')
    expect(resolveRelativeDate('Miercoles', DOM)).toBe('2026-12-09')
    expect(resolveRelativeDate('sábado', DOM)).toBe('2026-12-12')
  })

  it('un día de la semana sin más es el próximo, hoy incluido (hoy lunes 23/11 y miércoles 25/11)', () => {
    const LUN = '2026-11-23'
    expect(resolveRelativeDate('lunes', LUN)).toBe('2026-11-23')
    expect(resolveRelativeDate('martes', LUN)).toBe('2026-11-24')
    expect(resolveRelativeDate('domingo', LUN)).toBe('2026-11-29')
    expect(resolveRelativeDate('el miércoles', HOY)).toBe('2026-11-25')
    expect(resolveRelativeDate('jueves', HOY)).toBe('2026-11-26')
    expect(resolveRelativeDate('viernes', HOY)).toBe('2026-11-27')
    expect(resolveRelativeDate('domingo', HOY)).toBe('2026-11-29')
    expect(resolveRelativeDate('lunes', HOY)).toBe('2026-11-30')
    expect(resolveRelativeDate('martes', HOY)).toBe('2026-12-01')
  })

  it('«el X pasado» es el último antes de hoy; «el próximo X» / «el X que viene», el primero después de hoy', () => {
    const DOM = '2026-12-06'
    expect(resolveRelativeDate('el lunes pasado', DOM)).toBe('2026-11-30')
    expect(resolveRelativeDate('el domingo pasado', DOM)).toBe('2026-11-29')
    expect(resolveRelativeDate('sábado pasado', DOM)).toBe('2026-12-05')
    expect(resolveRelativeDate('el viernes pasado', HOY)).toBe('2026-11-20')
    expect(resolveRelativeDate('el martes pasado', HOY)).toBe('2026-11-24')
    expect(resolveRelativeDate('el miércoles pasado', HOY)).toBe('2026-11-18')
    expect(resolveRelativeDate('el domingo pasado', '2026-11-23')).toBe('2026-11-22')
    expect(resolveRelativeDate('el próximo domingo', DOM)).toBe('2026-12-13')
    expect(resolveRelativeDate('el lunes que viene', DOM)).toBe('2026-12-07')
    expect(resolveRelativeDate('el viernes próximo', HOY)).toBe('2026-11-27')
  })

  it('«X de esta semana / de la semana que viene / de la semana pasada»: semana del calendario (lunes a domingo) ± 7 días', () => {
    expect(resolveRelativeDate('lunes de la semana que viene', HOY)).toBe('2026-11-30')
    expect(resolveRelativeDate('el viernes de la próxima semana', HOY)).toBe('2026-12-04')
    expect(resolveRelativeDate('martes de la semana pasada', HOY)).toBe('2026-11-17')
    expect(resolveRelativeDate('jueves de esta semana', HOY)).toBe('2026-11-26')
    expect(resolveRelativeDate('lunes de esta semana', HOY)).toBe('2026-11-23')
    // Hoy domingo 6/12 (semana del 30/11 al 6/12)
    expect(resolveRelativeDate('el lunes de la semana pasada', '2026-12-06')).toBe('2026-11-23')
    expect(resolveRelativeDate('el lunes de la semana que viene', '2026-12-06')).toBe('2026-12-07')
    expect(resolveRelativeDate('el domingo de la semana que viene', '2026-12-06')).toBe('2026-12-13')
    expect(resolveRelativeDate('el lunes de la semana pasada', '2026-11-23')).toBe('2026-11-16')
  })

  it('AAAA-MM-DD se queda igual y DD/MM/AAAA se convierte; lo demás, null', () => {
    expect(resolveRelativeDate('2026-03-01', HOY)).toBe('2026-03-01')
    expect(resolveRelativeDate('3/11/2026', HOY)).toBe('2026-11-03')
    expect(resolveRelativeDate('31/02/2026', HOY)).toBeNull()
    expect(resolveRelativeDate('la semana que viene', HOY)).toBeNull()
    expect(resolveRelativeDate('', HOY)).toBeNull()
  })

  it('cambio de mes y de año', () => {
    expect(resolveRelativeDate('mañana', '2026-12-31')).toBe('2027-01-01')
    expect(resolveRelativeDate('ayer', '2027-01-01')).toBe('2026-12-31')
    // Viernes 1/1/2027: «lunes» es el 4; «el lunes pasado», el 28/12/2026
    expect(resolveRelativeDate('lunes', '2027-01-01')).toBe('2027-01-04')
    expect(resolveRelativeDate('el lunes pasado', '2027-01-01')).toBe('2026-12-28')
    expect(resolveRelativeDate('jueves pasado', '2027-01-01')).toBe('2026-12-31')
    // Lunes 28/12/2026: «viernes» es el 1/1/2027; domingo 29/11: «martes» es el 1/12
    expect(resolveRelativeDate('viernes', '2026-12-28')).toBe('2027-01-01')
    expect(resolveRelativeDate('martes', '2026-11-29')).toBe('2026-12-01')
    expect(resolveRelativeDate('el sábado pasado', '2026-12-01')).toBe('2026-11-28')
    expect(mondayOfDate('2026-11-29')).toBe('2026-11-23')
    expect(mondayOfDate('2026-11-23')).toBe('2026-11-23')
  })

  it('semanas: el lunes de la semana pedida; una fecha exacta se deja como está', () => {
    expect(resolveRelativeWeek('esta semana', HOY)).toBe('2026-11-23')
    expect(resolveRelativeWeek('la semana que viene', HOY)).toBe('2026-11-30')
    expect(resolveRelativeWeek('la próxima semana', HOY)).toBe('2026-11-30')
    expect(resolveRelativeWeek('la semana pasada', HOY)).toBe('2026-11-16')
    expect(resolveRelativeWeek('hoy', HOY)).toBe('2026-11-23')
    expect(resolveRelativeWeek('viernes', HOY)).toBe('2026-11-23')
    expect(resolveRelativeWeek('lunes', HOY)).toBe('2026-11-30')
    expect(resolveRelativeWeek('el lunes pasado', HOY)).toBe('2026-11-23')
    expect(resolveRelativeWeek('2026-11-25', HOY)).toBe('2026-11-25')
    expect(resolveRelativeWeek('cuando sea', HOY)).toBeNull()
  })

  it('meses: este, el pasado, el que viene y por nombre (sin año, el último que ha empezado)', () => {
    expect(resolveRelativeMonth('este mes', HOY)).toBe('2026-11')
    expect(resolveRelativeMonth('el mes pasado', HOY)).toBe('2026-10')
    expect(resolveRelativeMonth('mes anterior', HOY)).toBe('2026-10')
    expect(resolveRelativeMonth('el mes que viene', HOY)).toBe('2026-12')
    expect(resolveRelativeMonth('noviembre', HOY)).toBe('2026-11')
    expect(resolveRelativeMonth('marzo', HOY)).toBe('2026-03')
    expect(resolveRelativeMonth('diciembre', HOY)).toBe('2025-12')
    expect(resolveRelativeMonth('diciembre de 2026', HOY)).toBe('2026-12')
    expect(resolveRelativeMonth('enero', '2027-01-10')).toBe('2027-01')
    expect(resolveRelativeMonth('el mes pasado', '2027-01-10')).toBe('2026-12')
    expect(resolveRelativeMonth('2026-02', HOY)).toBe('2026-02')
    expect(resolveRelativeMonth('brumario', HOY)).toBeNull()
  })

  it('fecha y hora: «hoy 18:00», «ayer a las 7:30», con espacio en vez de T', () => {
    expect(resolveRelativeDateTime('hoy 18:00', HOY)).toBe('2026-11-25T18:00')
    expect(resolveRelativeDateTime('ayer a las 7:30', HOY)).toBe('2026-11-24T07:30')
    expect(resolveRelativeDateTime('lunes, 9.15', HOY)).toBe('2026-11-30T09:15')
    expect(resolveRelativeDateTime('el lunes pasado a las 9:15', HOY)).toBe('2026-11-23T09:15')
    expect(resolveRelativeDateTime('2026-11-03 18:00', HOY)).toBe('2026-11-03T18:00')
    expect(resolveRelativeDateTime('2026-11-03T18:00', HOY)).toBe('2026-11-03T18:00')
    expect(resolveRelativeDateTime('hoy 25:00', HOY)).toBeNull()
    expect(resolveRelativeDateTime('hoy', HOY)).toBeNull()
  })

  it('resolveDateArgs: solo los campos de fecha, también dentro de listas; lo que no entiende lo deja; no cambia el original', () => {
    const args = {
      fecha: 'hoy',
      desde: 'el lunes pasado',
      hasta: '2026-11-30',
      mes: 'el mes pasado',
      semana: 'la semana que viene',
      inicio: 'ayer 18:30',
      fechaLimite: 'cuando pueda',
      rutina: 'lunes',
      texto: 'hoy',
      importe: 12,
      sesiones: [{ fecha: 'viernes', rutina: 'Torso' }],
      rango: { tipo: 'fechas', desde: 'ayer', hasta: 'hoy' }
    }
    const copia = structuredClone(args)
    expect(resolveDateArgs(args, HOY)).toEqual({
      fecha: '2026-11-25',
      desde: '2026-11-23',
      hasta: '2026-11-30',
      mes: '2026-10',
      semana: '2026-11-30',
      inicio: '2026-11-24T18:30',
      fechaLimite: 'cuando pueda',
      rutina: 'lunes',
      texto: 'hoy',
      importe: 12,
      sesiones: [{ fecha: '2026-11-27', rutina: 'Torso' }],
      rango: { tipo: 'fechas', desde: '2026-11-24', hasta: '2026-11-25' }
    })
    expect(args).toEqual(copia)
    expect(resolveDateArgs(null, HOY)).toBeNull()
    expect(resolveDateArgs('hoy', HOY)).toBe('hoy')
  })
})
