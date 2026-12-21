// Cliente de Ajustes › Recordatorios (`core:recordatorios.*`, `core:telegram.*`, `core:background.*`).
//
// Las firmas salen de `RemindersHandlers` (src/shared/core/reminders-types.ts), no de `Handlers` del proceso
// principal: así la pantalla compila aunque el proceso principal aún no registre estos métodos. Si falta alguno,
// llega «Método desconocido» como error normal de la consulta o de la mutación (se muestra en línea).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { RemindersHandlers } from '@shared/core/reminders-types'
import { ApiError } from '../../lib/api'

type Metodo = keyof RemindersHandlers
type Args<K extends Metodo> = Parameters<RemindersHandlers[K]>
type Resultado<K extends Metodo> = Awaited<ReturnType<RemindersHandlers[K]>>

async function llamar<K extends Metodo>(metodo: K, ...args: Args<K>): Promise<Resultado<K>> {
  const res = await window.finanzas.call(`core:${metodo}`, args as unknown[])
  if (!res.ok) throw new ApiError(res.error ?? 'Error desconocido', !!res.user, !!res.saved)
  return res.data as Resultado<K>
}

/* ======================= Claves de consulta ======================= */
const CLAVE = {
  lista: ['core:recordatorios.list'] as const,
  historial: ['core:recordatorios.history'] as const,
  checks: ['core:recordatorios.checks'] as const,
  telegram: ['core:telegram.status'] as const,
  segundoPlano: ['core:background.get'] as const
}

/* ======================= Lecturas ======================= */
export const useRecordatorios = () => useQuery<Resultado<'recordatorios.list'>, ApiError>({ queryKey: CLAVE.lista, queryFn: () => llamar('recordatorios.list') })
export const useHistorial = () => useQuery<Resultado<'recordatorios.history'>, ApiError>({ queryKey: CLAVE.historial, queryFn: () => llamar('recordatorios.history', 20), refetchInterval: 30_000, refetchOnWindowFocus: true })
export const useOpcionesComprobacion = () => useQuery<Resultado<'recordatorios.checks'>, ApiError>({ queryKey: CLAVE.checks, queryFn: () => llamar('recordatorios.checks') })
export const useSegundoPlano = () => useQuery<Resultado<'background.get'>, ApiError>({ queryKey: CLAVE.segundoPlano, queryFn: () => llamar('background.get') })

/** Estado de Telegram. Mientras hay una vinculación en curso se consulta cada 2 s, hasta que `linking` sea null. */
export const useEstadoTelegram = () =>
  useQuery<Resultado<'telegram.status'>, ApiError>({
    queryKey: CLAVE.telegram,
    queryFn: () => llamar('telegram.status'),
    // Solo mientras el código siga vigente (hora real); al caducar se deja de consultar
    refetchInterval: (q) => {
      const l = q.state.data?.linking
      return l && new Date(l.expiresAt).getTime() > Date.now() ? 2000 : false
    }
  })

/* ======================= Mutaciones (errores en línea: el componente lee `error`) ======================= */
export function useGuardarRecordatorio() {
  const qc = useQueryClient()
  return useMutation<Resultado<'recordatorios.save'>, ApiError, Args<'recordatorios.save'>[0]>({
    mutationFn: (input) => llamar('recordatorios.save', input),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: CLAVE.lista }), qc.invalidateQueries({ queryKey: CLAVE.historial })])
  })
}

export function useBorrarRecordatorio() {
  const qc = useQueryClient()
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => llamar('recordatorios.delete', id),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: CLAVE.lista }), qc.invalidateQueries({ queryKey: CLAVE.historial })])
  })
}

/** Acciones de Telegram: todas devuelven el estado nuevo, que se guarda directamente en la caché. */
type MetodoTelegram = 'telegram.setToken' | 'telegram.clearToken' | 'telegram.linkStart' | 'telegram.unlink' | 'telegram.setEnabled' | 'telegram.test'
export function useAccionTelegram<K extends MetodoTelegram>(metodo: K) {
  const qc = useQueryClient()
  return useMutation<Resultado<K>, ApiError, Args<K>[0] | void>({
    mutationFn: (arg) => llamar(metodo, ...((arg === undefined ? [] : [arg]) as unknown as Args<K>)),
    onSuccess: (estado) => qc.setQueryData(CLAVE.telegram, estado)
  })
}

export function useGuardarSegundoPlano() {
  const qc = useQueryClient()
  return useMutation<Resultado<'background.save'>, ApiError, Args<'background.save'>[0]>({
    mutationFn: (patch) => llamar('background.save', patch),
    onSuccess: (nuevo) => qc.setQueryData(CLAVE.segundoPlano, nuevo)
  })
}

/** Al vincular, el proceso principal activa la bandeja: se vuelve a leer el segundo plano y el historial. */
export function useRefrescarTrasVincular() {
  const qc = useQueryClient()
  return () => Promise.all([qc.invalidateQueries({ queryKey: CLAVE.segundoPlano }), qc.invalidateQueries({ queryKey: CLAVE.historial })])
}
