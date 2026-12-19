// Lógica pura de los recordatorios (F8): periodos (mes, y 7 días desde el momento programado con clave
// de semana ISO) y `dueReminders` (mensual desde el día 8 con repetición diaria, Leído, Hecho, Recordar
// mañana, cubierta por regla, atrasado, cambio de mes, semanal con el equipo apagado y recordatorios
// creados después del momento programado).
import { describe, expect, it } from 'vitest'
import {
  LATE_GRACE_MINUTES,
  clockOf,
  dueReminders,
  isoWeekKeyOf,
  isoWeekMonday,
  periodOf,
  reminderText,
  type IsCovered
} from '../../src/shared/core/reminders/schedule'
import type { Reminder, ReminderClock, ReminderEvent, ReminderEventState } from '../../src/shared/core/reminders-types'

const TS = '2026-12-01T00:00:00.000Z'

function rec(extra: Partial<Reminder> = {}): Reminder {
  return {
    id: 'r1',
    title: 'Transferencia',
    message: 'Recuerda hacer la transferencia',
    schedule: { kind: 'MONTHLY', fromDay: 8 },
    hour: 10,
    minute: 0,
    check: null,
    active: true,
    createdAt: TS,
    updatedAt: TS,
    ...extra
  }
}

const semanal = (extra: Partial<Reminder> = {}) =>
  rec({ id: 'w1', title: 'Verificación', schedule: { kind: 'WEEKLY', weekday: 7 }, hour: 18, ...extra })

function ev(state: ReminderEventState, extra: Partial<ReminderEvent> = {}): ReminderEvent {
  return {
    id: 'e1',
    reminderId: 'r1',
    periodKey: '2026-12',
    state,
    sendCount: 1,
    lastSentDate: '2026-12-08',
    snoozeUntil: null,
    telegramMessageId: 10,
    updatedAt: TS,
    ...extra
  }
}

const at = (date: string, hhmm = '10:00'): ReminderClock => {
  const [h, m] = hhmm.split(':').map(Number)
  return { date, minutes: h * 60 + m }
}
const nunca: IsCovered = () => false

describe('periodos', () => {
  it('semana ISO, también en el cambio de año', () => {
    expect(isoWeekKeyOf('2026-12-14')).toBe('2026-W51')
    expect(isoWeekKeyOf('2026-12-20')).toBe('2026-W51')
    expect(isoWeekKeyOf('2026-12-21')).toBe('2026-W52')
    expect(isoWeekKeyOf('2026-12-31')).toBe('2026-W53')
    expect(isoWeekKeyOf('2027-01-03')).toBe('2026-W53')
    expect(isoWeekKeyOf('2027-01-04')).toBe('2027-W01')
    expect(isoWeekKeyOf('2029-12-31')).toBe('2030-W01')
    expect(isoWeekKeyOf('2021-01-03')).toBe('2020-W53')
    expect(isoWeekMonday('2026-W53')).toBe('2026-12-28')
    expect(isoWeekMonday('2030-W01')).toBe('2029-12-31')
  })

  it('periodo de un mes y de un semanal (7 días desde el momento programado)', () => {
    expect(periodOf(rec({ schedule: { kind: 'MONTHLY', fromDay: 28 } }), at('2027-02-03'))).toEqual({ key: '2027-02', from: '2027-02-01', to: '2027-02-28', start: '2027-02-28' })
    // Domingo 18:00: el domingo 20 a las 17:59 aún es el periodo del domingo 13; a las 18:00, el del 20.
    expect(periodOf(semanal(), at('2026-12-20', '17:59'))).toEqual({ key: '2026-W50', from: '2026-12-13', to: '2026-12-19', start: '2026-12-13' })
    expect(periodOf(semanal(), at('2026-12-20', '18:00'))).toEqual({ key: '2026-W51', from: '2026-12-20', to: '2026-12-26', start: '2026-12-20' })
    // El lunes sigue siendo el periodo del domingo anterior.
    expect(periodOf(semanal(), at('2026-12-21', '09:00')).key).toBe('2026-W51')
    expect(periodOf(semanal(), at('2027-01-04', '09:00')).key).toBe('2026-W53')
    // Lunes 09:00: el periodo empieza el mismo lunes a su hora.
    const lunes = semanal({ schedule: { kind: 'WEEKLY', weekday: 1 }, hour: 9 })
    expect(periodOf(lunes, at('2026-12-21', '08:59')).start).toBe('2026-12-14')
    expect(periodOf(lunes, at('2026-12-21', '09:00')).start).toBe('2026-12-21')
  })

  it('reloj local y texto con «(atrasado)»', () => {
    expect(clockOf(new Date(2026, 11, 8, 10, 5))).toEqual({ date: '2026-12-08', minutes: 605 })
    expect(reminderText({ message: 'Hola' }, false)).toBe('Hola')
    expect(reminderText({ message: 'Hola' }, true)).toBe('Hola (atrasado)')
  })
})

describe('mensual desde el día 8', () => {
  it('día 7: nada; día 8 antes de la hora: nada; día 8 a su hora: envía a tiempo', () => {
    expect(dueReminders([rec()], [], at('2026-12-07', '23:59'), nunca)).toEqual([])
    expect(dueReminders([rec()], [], at('2026-12-08', '09:59'), nunca)).toEqual([])
    expect(dueReminders([rec()], [], at('2026-12-08', '10:00'), nunca)).toEqual([
      { reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }
    ])
    expect(dueReminders([rec()], [], at('2026-12-08', `10:${LATE_GRACE_MINUTES}`), nunca)[0].late).toBe(false)
  })

  it('como mucho uno al día: enviado el 8, nada más ese día', () => {
    expect(dueReminders([rec()], [ev('SENT')], at('2026-12-08', '22:00'), nunca)).toEqual([])
  })

  it('días 9, 10 y 11: repite a su hora mientras no esté hecho (sin «atrasado»)', () => {
    for (const d of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      const prev = ev('SENT', { lastSentDate: '2026-12-08' })
      expect(dueReminders([rec()], [prev], at(d, '09:00'), nunca)).toEqual([])
      expect(dueReminders([rec()], [prev], at(d, '10:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }])
    }
  })

  it('Hecho: no avisa más en el mes', () => {
    expect(dueReminders([rec()], [ev('DONE')], at('2026-12-09', '12:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [ev('DONE')], at('2026-12-31', '23:00'), nunca)).toEqual([])
  })

  it('Leído: silencia ese día; al día siguiente vuelve a su hora', () => {
    const leido = ev('READ', { lastSentDate: '2026-12-08', snoozeUntil: '2026-12-09' })
    expect(dueReminders([rec()], [leido], at('2026-12-08', '23:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [leido], at('2026-12-09', '09:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [leido], at('2026-12-09', '10:00'), nunca)).toHaveLength(1)
    // Leído pulsado al día siguiente por la mañana (mensaje del 8): ese día ya no avisa.
    const leidoTarde = ev('READ', { lastSentDate: '2026-12-08', snoozeUntil: '2026-12-10' })
    expect(dueReminders([rec()], [leidoTarde], at('2026-12-09', '11:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [leidoTarde], at('2026-12-10', '10:00'), nunca)).toHaveLength(1)
  })

  it('Recordar mañana: nada hasta `snoozeUntil` a su hora', () => {
    const aplazado = ev('SNOOZED', { lastSentDate: '2026-12-08', snoozeUntil: '2026-12-09' })
    expect(dueReminders([rec()], [aplazado], at('2026-12-08', '23:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [aplazado], at('2026-12-09', '09:59'), nunca)).toEqual([])
    expect(dueReminders([rec()], [aplazado], at('2026-12-09', '10:00'), nunca)).toEqual([
      { reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }
    ])
  })

  it('equipo apagado el 8: el primer envío sale al encender, marcado atrasado', () => {
    expect(dueReminders([rec()], [], at('2026-12-09', '08:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: true }])
    // El mismo día, pasado el margen tras la hora, también va atrasado.
    expect(dueReminders([rec()], [], at('2026-12-08', '10:31'), nunca)[0].late).toBe(true)
  })

  it('cubierta por la comprobación: SKIP (solo se pregunta si algo iba a salir) y luego nada', () => {
    const conCheck = rec({ check: { provider: 'finanzas.recurrenteCubierta', params: { ruleId: 'x' } } })
    const llamadas: string[] = []
    const cubierta: IsCovered = (_r, p) => {
      llamadas.push(`${p.key} ${p.from} ${p.to}`)
      return true
    }
    expect(dueReminders([conCheck], [], at('2026-12-07', '12:00'), cubierta)).toEqual([])
    expect(llamadas).toEqual([])
    expect(dueReminders([conCheck], [], at('2026-12-08', '10:00'), cubierta)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SKIP', late: false }])
    expect(llamadas).toEqual(['2026-12 2026-12-01 2026-12-31'])
    const saltado = ev('SKIPPED', { sendCount: 0, lastSentDate: null })
    expect(dueReminders([conCheck], [saltado], at('2026-12-09', '10:00'), cubierta)).toEqual([])
    // Ya avisado y luego apuntada la transferencia: el siguiente aviso se salta.
    expect(dueReminders([conCheck], [ev('SENT')], at('2026-12-09', '10:00'), cubierta)[0].action).toBe('SKIP')
    // Sin cubrir: avisa.
    expect(dueReminders([conCheck], [], at('2026-12-08', '10:00'), nunca)[0].action).toBe('SEND')
  })

  it('cambio de mes: el periodo nuevo empieza de cero (el día 1 no avisa hasta el 8)', () => {
    const diciembre = ev('SENT', { lastSentDate: '2026-12-31' })
    expect(dueReminders([rec()], [diciembre], at('2027-01-01', '10:00'), nunca)).toEqual([])
    expect(dueReminders([rec()], [diciembre], at('2027-01-08', '10:00'), nunca)).toEqual([
      { reminderId: 'r1', periodKey: '2027-01', action: 'SEND', late: false }
    ])
  })

  it('evento preparado antes de enviar (SENT sin envíos, p. ej. tras un fallo): cuenta como primer envío', () => {
    const preparado = ev('SENT', { sendCount: 0, lastSentDate: null })
    expect(dueReminders([rec()], [preparado], at('2026-12-08', '10:20'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }])
  })

  it('mensual creado después de su día: avisa desde la siguiente hora programada y repite hasta fin de mes', () => {
    // Creado el 12 a las 12:00 con «desde el día 8 a las 10:00»: hoy ya pasó la hora, así que mañana.
    const nuevo = rec({ createdAt: new Date(2026, 11, 12, 12, 0).toISOString() })
    expect(dueReminders([nuevo], [], at('2026-12-12', '12:01'), nunca)).toEqual([])
    expect(dueReminders([nuevo], [], at('2026-12-12', '23:59'), nunca)).toEqual([])
    expect(dueReminders([nuevo], [], at('2026-12-13', '09:59'), nunca)).toEqual([])
    expect(dueReminders([nuevo], [], at('2026-12-13', '10:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }])
    // Después, la repetición diaria de siempre.
    const enviado = ev('SENT', { lastSentDate: '2026-12-13' })
    expect(dueReminders([nuevo], [enviado], at('2026-12-14', '10:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }])
    // Si el 13 el equipo estaba apagado, sale al encender, atrasado respecto al día 13 (no al 8).
    expect(dueReminders([nuevo], [], at('2026-12-14', '08:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: true }])
    // Creado el 12 a las 9:00 (antes de su hora): ese mismo día a las 10:00, a tiempo.
    const mismoDia = rec({ createdAt: new Date(2026, 11, 12, 9, 0).toISOString() })
    expect(dueReminders([mismoDia], [], at('2026-12-12', '09:30'), nunca)).toEqual([])
    expect(dueReminders([mismoDia], [], at('2026-12-12', '10:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2026-12', action: 'SEND', late: false }])
    // Creado el último día del mes pasada la hora: ese mes ya no avisa; el siguiente, el día 8.
    const ultimo = rec({ createdAt: new Date(2026, 11, 31, 11, 0).toISOString() })
    expect(dueReminders([ultimo], [], at('2026-12-31', '23:00'), nunca)).toEqual([])
    expect(dueReminders([ultimo], [], at('2027-01-07', '10:00'), nunca)).toEqual([])
    expect(dueReminders([ultimo], [], at('2027-01-08', '10:00'), nunca)).toEqual([{ reminderId: 'r1', periodKey: '2027-01', action: 'SEND', late: false }])
  })

  it('creado después del momento programado: no avisa de golpe al crearlo; el siguiente periodo, normal', () => {
    const nuevo = rec({ createdAt: new Date(2026, 11, 14, 12, 0).toISOString() })
    expect(dueReminders([nuevo], [], at('2026-12-14', '12:05'), nunca)).toEqual([])
    expect(dueReminders([nuevo], [], at('2027-01-08', '10:00'), nunca)).toHaveLength(1)
    // Creado el mismo día 8 antes de su hora: sí avisa ese día.
    const temprano = rec({ createdAt: new Date(2026, 11, 8, 9, 0).toISOString() })
    expect(dueReminders([temprano], [], at('2026-12-08', '10:00'), nunca)).toHaveLength(1)
    const semanalNuevo = semanal({ createdAt: new Date(2026, 11, 15, 12, 0).toISOString() })
    expect(dueReminders([semanalNuevo], [], at('2026-12-16', '10:00'), nunca)).toEqual([])
    expect(dueReminders([semanalNuevo], [], at('2026-12-20', '18:00'), nunca)).toHaveLength(1)
  })

  it('inactivo: nada; varios recordatorios: en su orden', () => {
    expect(dueReminders([rec({ active: false })], [], at('2026-12-08', '10:00'), nunca)).toEqual([])
    const plan = rec({ id: 'r2', schedule: { kind: 'MONTHLY', fromDay: 15 } })
    expect(dueReminders([rec(), plan], [], at('2026-12-15', '10:00'), nunca).map((d) => [d.reminderId, d.late])).toEqual([
      ['r1', true],
      ['r2', false]
    ])
  })

  it('hora con minutos: 07:45', () => {
    const r = rec({ hour: 7, minute: 45 })
    expect(dueReminders([r], [], at('2026-12-08', '07:44'), nunca)).toEqual([])
    expect(dueReminders([r], [], at('2026-12-08', '07:45'), nunca)).toHaveLength(1)
  })
})

describe('semanal el domingo a las 18:00 (periodo de domingo 18:00 a domingo 17:59)', () => {
  const evW = (state: ReminderEventState, extra: Partial<ReminderEvent> = {}) =>
    ev(state, { reminderId: 'w1', periodKey: '2026-W51', lastSentDate: '2026-12-20', ...extra })

  it('el domingo a su hora, una vez por periodo', () => {
    // Antes de las 18:00 del 20 se está en el periodo del 13, que ya se avisó.
    const anterior = evW('SENT', { periodKey: '2026-W50', lastSentDate: '2026-12-13' })
    expect(dueReminders([semanal()], [anterior], at('2026-12-19', '20:00'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [anterior], at('2026-12-20', '17:59'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [], at('2026-12-20', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: false }])
    expect(dueReminders([semanal()], [evW('SENT')], at('2026-12-20', '23:00'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [evW('READ', { snoozeUntil: '2026-12-21' })], at('2026-12-20', '23:00'), nunca)).toEqual([])
  })

  it('equipo apagado a la hora: al encender, atrasado (también el lunes y hasta el sábado)', () => {
    expect(dueReminders([semanal()], [], at('2026-12-20', '21:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: true }])
    // Apagado del domingo 18:00 al lunes: sale el lunes al encender, con «(atrasado)».
    expect(dueReminders([semanal()], [], at('2026-12-21', '09:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: true }])
    expect(dueReminders([semanal()], [], at('2026-12-26', '23:59'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: true }])
  })

  it('apagado toda la semana y encendido el domingo antes de la hora: nada atrasado; a su hora, solo el nuevo (un envío ese día)', () => {
    // El periodo del domingo 13 no se avisó. El domingo 20 a las 9:00 ya no sale «(atrasado)».
    expect(dueReminders([semanal()], [], at('2026-12-20', '09:00'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [], at('2026-12-20', '17:59'), nunca)).toEqual([])
    // Tampoco con el evento preparado de un intento fallido de esa semana.
    const preparado = evW('SENT', { periodKey: '2026-W50', sendCount: 0, lastSentDate: null })
    expect(dueReminders([semanal()], [preparado], at('2026-12-20', '09:00'), nunca)).toEqual([])
    // A las 18:00, el del periodo nuevo, a tiempo.
    expect(dueReminders([semanal()], [preparado], at('2026-12-20', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: false }])
    // Si el sábado 19 se encendió, el atrasado sí salió ese día (otro día distinto del domingo).
    expect(dueReminders([semanal()], [], at('2026-12-19', '22:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W50', action: 'SEND', late: true }])
  })

  it('a lo largo de un día cualquiera, como mucho un envío por recordatorio (semanal, cada minuto del domingo)', () => {
    const eventos: ReminderEvent[] = []
    const envios: string[] = []
    for (let min = 0; min < 24 * 60; min++) {
      const c: ReminderClock = { date: '2026-12-20', minutes: min }
      for (const d of dueReminders([semanal()], eventos, c, nunca)) {
        envios.push(`${d.periodKey} ${min}`)
        eventos.push(evW('SENT', { periodKey: d.periodKey, lastSentDate: c.date }))
      }
    }
    expect(envios).toEqual([`2026-W51 ${18 * 60}`])
  })

  it('el miércoles: se perdió el aviso del miércoles a las 18:00 y sale al encender, atrasado', () => {
    const mie = semanal({ schedule: { kind: 'WEEKLY', weekday: 3 } })
    expect(dueReminders([mie], [], at('2026-12-18', '08:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: true }])
  })

  it('Recordar mañana dentro de la semana: reenvía al día siguiente a su hora', () => {
    const mie = semanal({ schedule: { kind: 'WEEKLY', weekday: 3 } })
    const aplazado = evW('SNOOZED', { lastSentDate: '2026-12-16', snoozeUntil: '2026-12-17' })
    expect(dueReminders([mie], [aplazado], at('2026-12-17', '17:00'), nunca)).toEqual([])
    expect(dueReminders([mie], [aplazado], at('2026-12-17', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: false }])
  })

  it('Recordar mañana el domingo: reenvía el lunes a su hora (sigue siendo el mismo periodo)', () => {
    const aplazado = evW('SNOOZED', { snoozeUntil: '2026-12-21' })
    expect(dueReminders([semanal()], [aplazado], at('2026-12-21', '17:59'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [aplazado], at('2026-12-21', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: false }])
  })

  it('Recordar mañana el sábado: el domingo a su hora empieza otro periodo y avisa como nuevo', () => {
    const aplazado = evW('SNOOZED', { periodKey: '2026-W50', lastSentDate: '2026-12-19', snoozeUntil: '2026-12-20' })
    expect(dueReminders([semanal()], [aplazado], at('2026-12-20', '17:00'), nunca)).toEqual([])
    expect(dueReminders([semanal()], [aplazado], at('2026-12-20', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W51', action: 'SEND', late: false }])
  })

  it('fin de año: la semana del 28/12/2026 al 03/01/2027 es 2026-W53', () => {
    expect(dueReminders([semanal()], [], at('2027-01-03', '18:00'), nunca)).toEqual([{ reminderId: 'w1', periodKey: '2026-W53', action: 'SEND', late: false }])
  })
})
