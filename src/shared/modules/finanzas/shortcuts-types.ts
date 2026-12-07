// Contrato de los atajos de movimiento (F7). Lo comparten el proceso principal (servicios e IPC
// `finanzas:shortcuts.*` y `finanzas:tx.suggestGrouped`) y la interfaz (Recurrentes › Atajos,
// autorrelleno en el editor de movimientos y «Unificar nombres»).
//
// Un atajo es el nombre estándar de un gasto o ingreso habitual con sus palabras clave. Al escribir
// una palabra clave en un movimiento nuevo, se rellena el movimiento entero y se enlaza a su
// recurrente. «Unificar nombres» renombra los movimientos antiguos que coinciden: cambia SOLO la
// descripción y el comercio, nunca importes, fechas, cuentas, categorías ni estados.
//
// Tablas: `fin_shortcuts` y `fin_shortcut_keywords` (prefijo `fin_` para lo nuevo de Finanzas).
// Importes en céntimos enteros y en positivo: el signo lo da `type`.
import type { ISODate } from '../../types'

/** Tipos de movimiento que admite un atajo. */
export const SHORTCUT_TX_TYPES = ['EXPENSE', 'INCOME'] as const
export type ShortcutTxType = (typeof SHORTCUT_TX_TYPES)[number]

/** Longitud mínima de una palabra clave (normalizada). */
export const SHORTCUT_KEYWORD_MIN = 2
/** Palabras clave máximas por atajo. */
export const SHORTCUT_KEYWORDS_MAX = 20

export interface TxShortcut {
  id: string
  /** Nombre estándar: es la descripción que tendrá el movimiento. */
  name: string
  merchant: string | null
  type: ShortcutTxType
  categoryId: string | null
  subcategoryId: string | null
  /** Cuenta por defecto. `null` = la que esté elegida en el formulario. */
  accountId: string | null
  /** Importe habitual en positivo. `null` = no se rellena. */
  amountCents: number | null
  /** Recurrente al que se enlaza el movimiento (`transactions.recurring_id`). */
  recurringId: string | null
  /** Palabras clave tal como las escribió Michael (únicas sin distinguir mayúsculas ni acentos). */
  keywords: string[]
  active: boolean
  notes: string | null
  /** Movimientos que ya tienen exactamente este nombre (descripción). */
  txCount: number
  createdAt: string
  updatedAt: string
}

/** Alta (`id` vacío) o edición de un atajo. `keywords` sustituye a las que hubiera. */
export interface TxShortcutInput {
  id?: string | null
  name: string
  merchant?: string | null
  type: ShortcutTxType
  categoryId?: string | null
  subcategoryId?: string | null
  accountId?: string | null
  amountCents?: number | null
  recurringId?: string | null
  keywords: string[]
  active?: boolean
  notes?: string | null
}

/** Lo que se rellena en el editor de movimientos al elegir una sugerencia. */
export interface TxPrefill {
  description: string
  merchant: string | null
  type: ShortcutTxType | 'REFUND'
  categoryId: string | null
  subcategoryId: string | null
  /** `null` = no cambiar la cuenta elegida. */
  accountId: string | null
  /** En positivo. `null` = no cambiar el importe. */
  amountCents: number | null
  /** Enlace al recurrente (solo desde un atajo). */
  recurringId: string | null
}

/**
 * Sugerencia agrupada para el campo descripción (`finanzas:tx.suggestGrouped`).
 * - `shortcut`: un atajo cuya palabra clave (o nombre) coincide; va siempre primero.
 * - `history`: movimientos anteriores, con las variantes del mismo nombre juntas (misma
 *   descripción normalizada: sin acentos, mayúsculas, signos ni números sueltos). Las variantes
 *   que ya cubre un atajo no salen aparte.
 */
export interface TxSuggestion {
  kind: 'shortcut' | 'history'
  /** Texto que se muestra (nombre del atajo o la variante más reciente). */
  label: string
  shortcutId: string | null
  /** Palabra clave que coincidió (solo `shortcut`). */
  keyword: string | null
  /** Otras formas en que aparece en el historial (para enseñarlas en pequeño). */
  variants: string[]
  /** Movimientos que cubre. */
  count: number
  lastDate: ISODate | null
  prefill: TxPrefill
}

/** Fila de la vista previa de «Unificar nombres». */
export interface UnifyPreviewRow {
  txId: string
  date: ISODate
  accountId: string
  amountCents: number
  description: string
  merchant: string | null
  newDescription: string
  newMerchant: string | null
}

export interface UnifyPreview {
  shortcutId: string
  rows: UnifyPreviewRow[]
  /** Coincidencias que no se tocan (transferencias, inversiones o ya con el nombre estándar). */
  skipped: number
}

/** Michael puede desmarcar filas: solo se cambian los `txIds` enviados (y que sigan coincidiendo). */
export interface UnifyApplyInput {
  shortcutId: string
  txIds: string[]
}

export interface UnifyResult {
  updated: number
  /** Ids enviados que ya no coincidían o no existían (no se tocan). */
  skipped: number
}
