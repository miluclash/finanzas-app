// Hooks de React Query del asistente (`core:ai.*`) y la respuesta en curso (`ai:event`).
//
// Las firmas salen de `Handlers` (src/main/app.ts, que a su vez usa `AiHandlers` del contrato) a través de
// `api` y `useApi` de `lib/api.ts`: no se duplican tipos. «Método desconocido» u otro error es un error
// normal de la consulta (los componentes enseñan el estado de error con «Reintentar»).
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import type { AiEvent, AiSendInput, AiSettingsPatch, AiThreadDetail } from '@shared/core/ai-types'
import type { ApiArgs, ApiResult } from '../../../../main/app'
import { api, useApi, type ApiError } from '../../lib/api'
import { toast } from '../../lib/toast'

/* ======================= Claves de consulta (las de `useApi`: método + argumentos) ======================= */
export const CLAVE_ESTADO = ['core:ai.status'] as const
const CLAVE_AJUSTES = ['core:ai.settings.get'] as const
const CLAVE_HILOS = ['core:ai.threads.list'] as const
const claveHilo = (id: string) => ['core:ai.threads.get', id] as const

/* ======================= Lecturas ======================= */
/** Estado del asistente. Si Ollama está apagado, el estado lo dice: no es un error de la consulta. */
export const useAiStatus = () => useApi('core:ai.status', [], { staleTime: 15_000 })
export const useAiSettings = () => useApi('core:ai.settings.get', [])
export const useAiThreads = () => useApi('core:ai.threads.list', [])
export const useAiThread = (id: string | null) => useApi('core:ai.threads.get', [id ?? ''], { enabled: id !== null })
/** Sugerencias de todos los módulos (las calcula la app, funcionan con Ollama apagado). */
export const useAiSuggestions = () => useApi('core:ai.suggestions', [])

/* ======================= Mutaciones ======================= */
/** Refresca todo lo que pueda haber cambiado tras aplicar una propuesta, sin volver a preguntar por Ollama. */
function refrescarDatos(qc: QueryClient) {
  return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== CLAVE_ESTADO[0] })
}

export function useAiSaveSettings() {
  const qc = useQueryClient()
  return useMutation<ApiResult<'core:ai.settings.save'>, ApiError, AiSettingsPatch>({
    mutationFn: (patch) => api('core:ai.settings.save', patch),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: CLAVE_AJUSTES }), qc.invalidateQueries({ queryKey: CLAVE_ESTADO })])
    },
    onError: (e) => toast.error(e.message)
  })
}

export function useAiDeleteThread() {
  const qc = useQueryClient()
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => api('core:ai.threads.delete', id),
    onSuccess: async (_r, id) => {
      qc.removeQueries({ queryKey: claveHilo(id) })
      await qc.invalidateQueries({ queryKey: CLAVE_HILOS })
    },
    onError: (e) => toast.error(e.message)
  })
}

export function useAiDeleteAllThreads() {
  const qc = useQueryClient()
  return useMutation<number, ApiError, void>({
    mutationFn: () => api('core:ai.threads.deleteAll'),
    onSuccess: async (n) => {
      qc.removeQueries({ queryKey: ['core:ai.threads.get'] })
      await qc.invalidateQueries({ queryKey: CLAVE_HILOS })
      toast.success(n === 1 ? 'Se ha borrado 1 conversación' : `Se han borrado ${n} conversaciones`)
    },
    onError: (e) => toast.error(e.message)
  })
}

export function useAiSend() {
  const qc = useQueryClient()
  return useMutation<ApiResult<'core:ai.send'>, ApiError, AiSendInput & { /** Mensajes de Michael que ya tiene la conversación. */ mensajesPrevios?: number }>({
    mutationFn: ({ mensajesPrevios: _m, ...input }) => api('core:ai.send', input),
    onSuccess: async (r, v) => {
      respuestas.registrarEnvio(r.threadId, r.runId, v.text, v.mensajesPrevios ?? 0)
      await Promise.all([qc.invalidateQueries({ queryKey: CLAVE_HILOS }), qc.invalidateQueries({ queryKey: claveHilo(r.threadId) })])
    },
    onError: (e) => toast.error(e.message)
  })
}

export function useAiCancel() {
  return useMutation<boolean, ApiError, string>({ mutationFn: (runId) => api('core:ai.cancel', runId), onError: (e) => toast.error(e.message) })
}

/** Confirma una propuesta. Al aplicarla se refresca el resto de la app. */
export function useAiAccept() {
  const qc = useQueryClient()
  return useMutation<ApiResult<'core:ai.proposals.accept'>, ApiError, ApiArgs<'core:ai.proposals.accept'>[0]>({
    mutationFn: (input) => api('core:ai.proposals.accept', input),
    onSuccess: async (p) => {
      await Promise.all([refrescarDatos(qc), qc.invalidateQueries({ queryKey: claveHilo(p.threadId) })])
    },
    onError: async (e) => {
      toast.error(e.message)
      // Si ya no estaba pendiente o se aplicó a medias, que la pantalla enseñe lo que quedó
      await refrescarDatos(qc)
    }
  })
}

export function useAiReject() {
  const qc = useQueryClient()
  return useMutation<ApiResult<'core:ai.proposals.reject'>, ApiError, string>({
    mutationFn: (id) => api('core:ai.proposals.reject', id),
    onSuccess: (p) => qc.invalidateQueries({ queryKey: claveHilo(p.threadId) }),
    onError: async (e) => {
      toast.error(e.message)
      await qc.invalidateQueries({ queryKey: ['core:ai.threads.get'] })
    }
  })
}

/* ======================= Respuesta en curso (eventos `ai:event`) ======================= */
/** Un paso de la respuesta: una herramienta que el asistente ha usado («Consultando…» → hecho o fallo). */
export interface PasoHerramienta {
  /** Paso de la respuesta (1, 2…); varias herramientas pueden compartirlo. */
  paso: number
  nombre: string
  etiqueta: string
  estado: 'en-curso' | 'hecho' | 'fallo'
  /** Resumen breve del resultado (o del error). */
  resumen?: string
}

export interface RespuestaEnCurso {
  runId: string
  threadId: string
  /** Texto que va llegando del mensaje actual (se vacía cuando el mensaje queda guardado). */
  texto: string
  /** Razonamiento del modelo (solo con «Razonamiento» activado). */
  razonamiento: string
  /** El razonamiento sigue llegando (aún no ha empezado la respuesta ni una herramienta). */
  razonando: boolean
  /** Herramientas usadas en esta respuesta, en orden. */
  pasos: PasoHerramienta[]
  /** Esperando el primer trozo del modelo; `frio`: el modelo no estaba cargado («Cargando el modelo…»). */
  cargando: { frio: boolean } | null
  /** Último mensaje guardado de esta respuesta (al terminar, el razonamiento y los pasos se quedan con él). */
  ultimoMensaje: string | null
  estado: 'activa' | 'error'
  error?: { code: string; message: string }
  /** Lo que escribió Michael, hasta que el hilo guardado lo incluya. */
  pregunta?: { texto: string; mensajesPrevios: number }
}

/** Razonamiento y pasos de un mensaje ya terminado. Solo en memoria, mientras la app está abierta. */
export interface DetalleMensaje {
  razonamiento: string
  pasos: PasoHerramienta[]
}

type Estado = ReadonlyMap<string, RespuestaEnCurso>
type Detalles = ReadonlyMap<string, DetalleMensaje>

/** Mensajes con detalle que se recuerdan como mucho (los más antiguos se olvidan). */
const DETALLES_MAX = 200

const nueva = (runId: string, threadId: string): RespuestaEnCurso => ({
  runId,
  threadId,
  texto: '',
  razonamiento: '',
  razonando: false,
  pasos: [],
  cargando: null,
  ultimoMensaje: null,
  estado: 'activa'
})

/** Almacén sencillo (como `lib/toast`): sobrevive a que el panel se cierre y se abra durante una respuesta. */
class Respuestas {
  private estado: Estado = new Map()
  private detalles: Detalles = new Map()
  private oyentes = new Set<() => void>()
  private qc: QueryClient | null = null
  private baja: (() => void) | null = null
  private usos = 0

  leer = (): Estado => this.estado
  leerDetalles = (): Detalles => this.detalles
  suscribir = (fn: () => void) => {
    this.oyentes.add(fn)
    return () => this.oyentes.delete(fn)
  }

  private avisar() {
    for (const o of this.oyentes) o()
  }

  private poner(threadId: string, cambio: (r: RespuestaEnCurso | undefined) => RespuestaEnCurso | null) {
    const m = new Map(this.estado)
    const nuevo = cambio(m.get(threadId))
    if (nuevo) m.set(threadId, nuevo)
    else m.delete(threadId)
    this.estado = m
    this.avisar()
  }

  /** Al terminar una respuesta, su razonamiento y sus pasos se quedan con el último mensaje guardado. */
  private guardarDetalle(r: RespuestaEnCurso | undefined, runId: string) {
    if (!r || r.runId !== runId || !r.ultimoMensaje || (!r.razonamiento && !r.pasos.length)) return
    const m = new Map(this.detalles)
    m.set(r.ultimoMensaje, { razonamiento: r.razonamiento, pasos: r.pasos.map((p) => (p.estado === 'en-curso' ? { ...p, estado: 'fallo' as const } : p)) })
    while (m.size > DETALLES_MAX) m.delete(m.keys().next().value as string)
    this.detalles = m
  }

  registrarEnvio(threadId: string, runId: string, texto: string, mensajesPrevios: number) {
    this.poner(threadId, (r) => ({ ...(r && r.runId === runId ? r : nueva(runId, threadId)), pregunta: { texto, mensajesPrevios } }))
  }

  /** Cierra un aviso de error de la respuesta. */
  descartar(threadId: string) {
    this.poner(threadId, () => null)
  }

  /** Un componente que necesita los eventos se engancha; el primero abre la suscripción y el último la cierra. */
  conectar(qc: QueryClient) {
    this.qc = qc
    if (this.usos++ === 0 && typeof window !== 'undefined' && window.finanzas?.onAiEvent) this.baja = window.finanzas.onAiEvent((e) => void this.recibir(e))
    return () => {
      if (--this.usos === 0) {
        this.baja?.()
        this.baja = null
      }
    }
  }

  private async recibir(e: AiEvent) {
    const qc = this.qc
    // Cada evento parte de la respuesta de su hilo (o de una nueva, si se perdió el `start`)
    const de = (r: RespuestaEnCurso | undefined) => r ?? nueva(e.runId, e.threadId)
    switch (e.type) {
      case 'start':
        this.poner(e.threadId, (r) => ({ ...(r?.runId === e.runId ? r : nueva(e.runId, e.threadId)), texto: '', estado: 'activa' }))
        void qc?.invalidateQueries({ queryKey: claveHilo(e.threadId) })
        void qc?.invalidateQueries({ queryKey: CLAVE_HILOS })
        break
      case 'loading':
        this.poner(e.threadId, (r) => {
          const x = de(r)
          if (e.state === 'end') return { ...x, cargando: null }
          // Un paso nuevo: su razonamiento va separado del anterior
          return { ...x, cargando: { frio: e.coldStart === true }, razonamiento: x.razonamiento ? `${x.razonamiento.trimEnd()}\n\n` : '' }
        })
        break
      case 'thinking':
        this.poner(e.threadId, (r) => ({ ...de(r), cargando: null, razonando: true, razonamiento: (r?.razonamiento ?? '') + e.text }))
        break
      case 'delta':
        this.poner(e.threadId, (r) => ({ ...de(r), cargando: null, razonando: false, texto: (r?.texto ?? '') + e.text }))
        break
      case 'tool':
        this.poner(e.threadId, (r) => {
          const x = de(r)
          if (e.state === 'start')
            return { ...x, razonando: false, pasos: [...x.pasos, { paso: e.step ?? 0, nombre: e.name, etiqueta: e.label, estado: 'en-curso' as const }] }
          // El fin es del último paso en curso de esa herramienta
          const i = x.pasos.findLastIndex((p) => p.nombre === e.name && p.estado === 'en-curso')
          if (i < 0) return x
          const pasos = [...x.pasos]
          pasos[i] = { ...pasos[i], estado: e.ok === false ? 'fallo' : 'hecho', ...(e.summary ? { resumen: e.summary } : {}) }
          return { ...x, pasos }
        })
        break
      case 'message': {
        // Se añade al hilo guardado al momento (sin esperar a la consulta) para que el texto no parpadee
        qc?.setQueryData<AiThreadDetail | null>(claveHilo(e.threadId), (d) => (d && !d.messages.some((m) => m.id === e.message.id) ? { ...d, messages: [...d.messages, e.message] } : d))
        this.poner(e.threadId, (r) => (r ? { ...r, texto: '', razonando: false, ultimoMensaje: e.message.id } : null))
        await qc?.invalidateQueries({ queryKey: claveHilo(e.threadId) })
        break
      }
      case 'done':
        this.guardarDetalle(this.estado.get(e.threadId), e.runId)
        await Promise.all([qc?.invalidateQueries({ queryKey: claveHilo(e.threadId) }), qc?.invalidateQueries({ queryKey: CLAVE_HILOS })])
        // Si antes llegó un error, el aviso se queda hasta que Michael lo cierre
        this.poner(e.threadId, (r) => (r && r.runId === e.runId && r.estado !== 'error' ? null : (r ?? null)))
        break
      case 'error':
        this.guardarDetalle(this.estado.get(e.threadId), e.runId)
        // Parar a propósito no es un error
        if (e.code === 'aborted') {
          await qc?.invalidateQueries({ queryKey: claveHilo(e.threadId) })
          this.poner(e.threadId, (r) => (r && r.runId === e.runId ? null : (r ?? null)))
        } else {
          void qc?.invalidateQueries({ queryKey: claveHilo(e.threadId) })
          // Ollama se ha apagado o falta el modelo: que el aviso del panel se ponga al día
          if (e.code === 'unreachable' || e.code === 'model_missing' || e.code === 'timeout') void qc?.invalidateQueries({ queryKey: CLAVE_ESTADO })
          this.poner(e.threadId, (r) => ({ ...de(r), cargando: null, razonando: false, estado: 'error', error: { code: e.code, message: e.message } }))
        }
        break
    }
  }
}

const respuestas = new Respuestas()

/** Engancha la escucha de `ai:event`. Se monta una vez en el shell para no perder eventos si el panel está cerrado. */
export function useAiEvents(): void {
  const qc = useQueryClient()
  useEffect(() => respuestas.conectar(qc), [qc])
}

/** La respuesta en curso de una conversación (o `undefined`). */
export function useRespuestaEnCurso(threadId: string | null): RespuestaEnCurso | undefined {
  const m = useSyncExternalStore(respuestas.suscribir, respuestas.leer)
  return threadId ? m.get(threadId) : undefined
}

/** Razonamiento y pasos de un mensaje ya terminado (solo los de esta sesión de la app). */
export function useDetalleMensaje(messageId: string): DetalleMensaje | undefined {
  const m = useSyncExternalStore(respuestas.suscribir, respuestas.leerDetalles)
  return m.get(messageId)
}

/** Cierra el aviso de error de una respuesta. */
export function descartarRespuesta(threadId: string) {
  respuestas.descartar(threadId)
}

/* ======================= Petición desde fuera del panel («Coméntalo» de la tarjeta) ======================= */
export interface SolicitudAsistente {
  suggestionIds: string[]
  text: string
}
let solicitud: SolicitudAsistente | null = null
const oyentesSolicitud = new Set<() => void>()
const suscribirSolicitud = (fn: () => void) => (oyentesSolicitud.add(fn), () => void oyentesSolicitud.delete(fn))

/** Pide al asistente que comente unas sugerencias: abre el panel y envía la conversación. */
export function pedirComentario(suggestionIds: string[], text = TEXTO_COMENTAR) {
  solicitud = { suggestionIds, text }
  for (const o of oyentesSolicitud) o()
}
/** Petición pendiente de atender (la abre el shell y la envía el panel, que la consume con `consumir`). */
export function useSolicitudAsistente() {
  const s = useSyncExternalStore(suscribirSolicitud, () => solicitud)
  return {
    solicitud: s,
    consumir: () => {
      solicitud = null
      for (const o of oyentesSolicitud) o()
    }
  }
}

export const TEXTO_COMENTAR = 'Explícame estas sugerencias'
