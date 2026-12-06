// Fechas relativas en los argumentos de las herramientas (F7): «hoy», «mañana», días de la semana de
// la semana en curso, semanas, meses y fecha con hora. Hoy = miércoles 25/11/2026 (semana del 23 al 29).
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

  it('un día de la semana es el de la semana en curso (lunes a domingo), haya pasado o no', () => {
    expect(resolveRelativeDate('lunes', HOY)).toBe('2026-11-23')
    expect(resolveRelativeDate('el miércoles', HOY)).toBe('2026-11-25')
    expect(resolveRelativeDate('Miercoles', HOY)).toBe('2026-11-25')
    expect(resolveRelativeDate('viernes', HOY)).toBe('2026-11-27')
    expect(resolveRelativeDate('sábado', HOY)).toBe('2026-11-28')
    expect(resolveRelativeDate('domingo', HOY)).toBe('2026-11-29')
    // Un domingo, «lunes» es el de hace seis días (la semana empieza en lunes)
    expect(resolveRelativeDate('lunes', '2026-11-29')).toBe('2026-11-23')
    // Un lunes, «domingo» es el de dentro de seis días
    expect(resolveRelativeDate('domingo', '2026-11-23')).toBe('2026-11-29')
  })

  it('«de la semana que viene» suma 7 días y «de la semana pasada» los resta; «el próximo viernes» no se admite (ambiguo)', () => {
    expect(resolveRelativeDate('lunes de la semana que viene', HOY)).toBe('2026-11-30')
    expect(resolveRelativeDate('el viernes de la próxima semana', HOY)).toBe('2026-12-04')
    expect(resolveRelativeDate('martes de la semana pasada', HOY)).toBe('2026-11-17')
    expect(resolveRelativeDate('jueves de esta semana', HOY)).toBe('2026-11-26')
    expect(resolveRelativeDate('el próximo viernes', HOY)).toBeNull()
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
    expect(resolveRelativeDate('lunes', '2027-01-01')).toBe('2026-12-28')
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
    expect(resolveRelativeDateTime('lunes, 9.15', HOY)).toBe('2026-11-23T09:15')
    expect(resolveRelativeDateTime('2026-11-03 18:00', HOY)).toBe('2026-11-03T18:00')
    expect(resolveRelativeDateTime('2026-11-03T18:00', HOY)).toBe('2026-11-03T18:00')
    expect(resolveRelativeDateTime('hoy 25:00', HOY)).toBeNull()
    expect(resolveRelativeDateTime('hoy', HOY)).toBeNull()
  })

  it('resolveDateArgs: solo los campos de fecha, también dentro de listas; lo que no entiende lo deja; no cambia el original', () => {
    const args = {
      fecha: 'hoy',
      desde: 'lunes',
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
