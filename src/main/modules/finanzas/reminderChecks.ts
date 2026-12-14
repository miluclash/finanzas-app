// Comprobaciones de Finanzas para los recordatorios (F8). Solo leen: reutilizan el emparejamiento de
// recurrentes de siempre (`matchOccurrences`), sin cambiar la lógica financiera.
//
// `finanzas.recurrenteCubierta` (param `ruleId`): el periodo del recordatorio (mes o semana) está
// cubierto si la regla recurrente de transferencia tiene alguna fecha prevista dentro de él y todas
// tienen un movimiento emparejado. Sin fechas previstas en el periodo (o regla inactiva o borrada), no
// está cubierto: se avisa igual.
import { matchOccurrences } from '@shared/modules/finanzas/recurring'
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
      const occ = matchOccurrences(ctx, rule, period.from, period.to)
      return occ.length > 0 && occ.every((o) => o.matchedTxId !== null)
    }
  }
]
