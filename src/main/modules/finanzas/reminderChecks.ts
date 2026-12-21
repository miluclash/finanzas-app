// Comprobaciones de Finanzas para los recordatorios (F8). Solo leen: reutilizan el emparejamiento de
// recurrentes de siempre (`matchOccurrences`), sin cambiar la lógica financiera.
//
// `finanzas.recurrenteCubierta` (param `ruleId`): el periodo del recordatorio (mes o semana) está
// cubierto si se cumple una de estas dos (regla activa; si no, o si no existe, se avisa igual):
// - la regla tiene alguna fecha prevista dentro del periodo y todas tienen un movimiento emparejado
//   (aunque el movimiento sea de unos días antes o después, dentro del margen de siempre);
// - algún movimiento emparejado con la regla tiene fecha dentro del periodo, aunque la fecha prevista
//   a la que se emparejó esté en otro mes (p. ej. regla anclada el día 28 y transferencia hecha el 9).
// Las dos salen de `matchOccurrences` (el mismo emparejamiento de Recurrentes), mirando también las
// fechas previstas que están a menos de su margen (`matchWindowDays`) del periodo.
import { addDays } from '@shared/dates'
import { matchOccurrences, matchWindowDays } from '@shared/modules/finanzas/recurring'
import type { ReminderCheckDef } from '../../core/registry'
import { AppState } from './appState'

export const FINANZAS_REMINDER_CHECKS: readonly ReminderCheckDef[] = [
  {
    id: 'finanzas.recurrenteCubierta',
    label: 'No avisar si esta transferencia ya está apuntada',
    param: 'ruleId',
    choices: (core) => {
      const ctx = AppState.for(core).ctx()
      return ctx.recurring
        .filter((r) => r.active && r.kind === 'TRANSFER')
        .map((r) => {
          const from = ctx.accountById.get(r.accountId)?.name
          const to = r.toAccountId ? ctx.accountById.get(r.toAccountId)?.name : undefined
          return { value: r.id, label: from && to ? `${r.concept} (${from} → ${to})` : r.concept }
        })
    },
    isCovered: (core, params, period) => {
      const ctx = AppState.for(core).ctx()
      const rule = ctx.ruleById.get(params.ruleId ?? '')
      if (!rule || !rule.active) return false
      const w = matchWindowDays(rule)
      const occ = matchOccurrences(ctx, rule, addDays(period.from, -w), addDays(period.to, w))
      const inside = occ.filter((o) => o.date >= period.from && o.date <= period.to)
      if (inside.length > 0 && inside.every((o) => o.matchedTxId !== null)) return true
      return occ.some((o) => o.matchedDate !== null && o.matchedDate >= period.from && o.matchedDate <= period.to)
    }
  }
]
