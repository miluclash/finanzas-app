// Ajustes › Recordatorios (F8): bot de Telegram, lista de recordatorios, historial de envíos y segundo plano.
// La pantalla no calcula nada: pide los datos al proceso principal (`core:recordatorios.*`, `core:telegram.*`,
// `core:background.*`) y enseña sus errores en línea. Los mensajes son genéricos: el texto lo escribe Michael y
// Telegram puede leerlo, así que no se añade ningún dato de la base.
import { Bell, Copy, LinkBreak, LinkSimple, PaperPlaneTilt, PencilSimple, Plus, Trash } from '@phosphor-icons/react'
import {
  REMINDER_MESSAGE_MAX,
  REMINDER_TITLE_MAX,
  ReminderInputSchema,
  TelegramTokenSchema,
  type Reminder,
  type ReminderCheckOption,
  type ReminderEventState,
  type ReminderInput,
  type TelegramStatus
} from '@shared/core/reminders-types'
import { formatDate, formatMonth } from '@shared/dates'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from '../../lib/toast'
import { Aviso, Button, Checkbox, ConfirmDialog, EmptyState, ErrorState, IconButton, LoadingState, Modal, SegmentedControl, Select, StatusBadge, Switch, TextArea, TextField, Tooltip, type Tono } from '../ui'
import {
  useAccionTelegram,
  useBorrarRecordatorio,
  useEstadoTelegram,
  useGuardarRecordatorio,
  useGuardarSegundoPlano,
  useHistorial,
  useOpcionesComprobacion,
  useRecordatorios,
  useRefrescarTrasVincular,
  useSegundoPlano
} from './recordatoriosApi'

/* ======================= Textos y utilidades ======================= */
const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const
const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`

/** «Cada mes desde el día 8 a las 10:00, repite cada día hasta que lo marques hecho» / «Cada domingo a las 18:00». */
export function describirCuando(r: Pick<Reminder, 'schedule' | 'hour' | 'minute' | 'check'>): string {
  const hora = hhmm(r.hour, r.minute)
  const base =
    r.schedule.kind === 'MONTHLY'
      ? `Cada mes desde el día ${r.schedule.fromDay} a las ${hora}, repite cada día hasta que lo marques hecho`
      : `Cada ${DIAS_SEMANA[r.schedule.weekday - 1]} a las ${hora}`
  return r.check ? `${base}. No avisa si la transferencia ya está apuntada ese mes` : base
}

const ESTADO_EVENTO: Record<ReminderEventState, { texto: string; tono: Tono }> = {
  SENT: { texto: 'Enviado', tono: 'neutral' },
  READ: { texto: 'Leído', tono: 'info' },
  DONE: { texto: 'Hecho', tono: 'success' },
  SNOOZED: { texto: 'Pospuesto', tono: 'warning' },
  SKIPPED: { texto: 'Ya estaba hecho', tono: 'success' }
}

/** `2026-11` → «noviembre 2026»; `2026-W47` → «semana 47 de 2026». */
function describirPeriodo(clave: string): string {
  const mes = /^(\d{4})-(\d{2})$/.exec(clave)
  if (mes) return formatMonth(clave, true)
  const semana = /^(\d{4})-W(\d{2})$/.exec(clave)
  if (semana) return `semana ${Number(semana[2])} de ${semana[1]}`
  return clave
}

/** Importes en el texto (p. ej. «500 €», «1.200 euros»): aviso suave, no bloquea. */
const PARECE_IMPORTE = /\d\s*(€|eur\b|euros?\b)|€\s*\d/i

function Fila({ titulo, texto, children }: { titulo: string; texto: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="min-w-0 max-w-xl flex-1 basis-72">
        <div className="t-body t-strong text-ink">{titulo}</div>
        <p className="t-label mt-1">{texto}</p>
      </div>
      {children && <div className="flex shrink-0 items-center gap-2 pt-1">{children}</div>}
    </div>
  )
}

function Subseccion({ id, titulo, texto, acciones, children }: { id: string; titulo: string; texto?: string; acciones?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-line pt-6 first:border-t-0 first:pt-0 [&:not(:first-child)]:mt-8">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={id} className="t-card-title">
            {titulo}
          </h3>
          {texto && <p className="t-meta mt-1 max-w-2xl">{texto}</p>}
        </div>
        {acciones}
      </div>
      {children}
    </section>
  )
}

/** Pantalla completa de la sección. */
export function AjustesRecordatorios() {
  return (
    <div>
      <Subseccion id="rec-telegram" titulo="Telegram" texto="Un bot tuyo te manda los avisos al móvil. Tú creas el bot y la app solo guarda su token en tu equipo.">
        <TelegramBloque />
      </Subseccion>
      <Subseccion id="rec-lista" titulo="Tus recordatorios" texto="Cada uno manda un texto fijo, el que escribas. Desde el móvil solo puedes marcarlo como leído, hecho o pedir que te lo recuerde mañana.">
        <ListaRecordatorios />
      </Subseccion>
      <Subseccion id="rec-historial" titulo="Últimos envíos" texto="Qué se ha enviado y cómo has respondido.">
        <Historial />
      </Subseccion>
      <Subseccion id="rec-fondo" titulo="Segundo plano" texto="Los avisos salen desde esta app, así que tiene que estar en marcha.">
        <SegundoPlano />
      </Subseccion>
    </div>
  )
}

/* ======================= Telegram ======================= */
function CuentaAtras({ hasta }: { hasta: string }) {
  const [ahora, setAhora] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setAhora(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [])
  const s = Math.max(0, Math.ceil((new Date(hasta).getTime() - ahora) / 1000))
  return (
    <span role="timer" className="tnum t-body t-strong">
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </span>
  )
}

const caducado = (hasta: string) => new Date(hasta).getTime() <= Date.now()

function TelegramBloque() {
  const estado = useEstadoTelegram()
  const setToken = useAccionTelegram('telegram.setToken')
  const clearToken = useAccionTelegram('telegram.clearToken')
  const linkStart = useAccionTelegram('telegram.linkStart')
  const unlink = useAccionTelegram('telegram.unlink')
  const setEnabled = useAccionTelegram('telegram.setEnabled')
  const test = useAccionTelegram('telegram.test')
  const [token, setTokenTexto] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [nota, setNota] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<'token' | 'vinculo' | null>(null)
  // Si la vinculación acaba (código usado o caducado), se avisa una vez
  const habiaCodigo = useRef(false)
  const estabaVinculado = useRef<boolean | null>(null)
  const refrescarTrasVincular = useRefrescarTrasVincular()
  const [, setTic] = useState(0)
  const s = estado.data
  useEffect(() => {
    if (!s) return
    if (habiaCodigo.current && !s.linking && s.linked) setNota('Telegram vinculado. Ya puedes enviar un mensaje de prueba.')
    habiaCodigo.current = !!s.linking
    // Al pasar a vinculado cambia el segundo plano (bandeja) y puede cambiar el historial
    if (estabaVinculado.current === false && s.linked) void refrescarTrasVincular()
    estabaVinculado.current = s.linked
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s])
  // Al caducar el código (hora real) se vuelve a pintar y se pide el estado una última vez
  const caducaEn = s?.linking?.expiresAt
  useEffect(() => {
    if (!caducaEn) return
    const ms = new Date(caducaEn).getTime() - Date.now()
    const t = window.setTimeout(() => {
      setTic((n) => n + 1)
      void estado.refetch()
    }, Math.max(0, ms) + 300)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caducaEn])

  if (estado.isLoading) return <LoadingState filas={2} etiqueta="Cargando el estado de Telegram" />
  if (estado.error || !s)
    return (
      <ErrorState
        titulo="No se ha podido cargar el estado de Telegram"
        texto={estado.error?.message ?? 'Inténtalo de nuevo.'}
        accion={
          <Button size="sm" onClick={() => estado.refetch()}>
            Reintentar
          </Button>
        }
      />
    )

  /** Lanza una acción: limpia el error y la nota anteriores y deja el error de esta en línea. */
  const ejecutar = <A,>(m: { mutate: (a: A, o: { onSuccess?: (e: TelegramStatus) => void; onError?: (e: Error) => void }) => void }, arg: A, ok?: (e: TelegramStatus) => void) => {
    setError(null)
    setNota(null)
    m.mutate(arg, { onSuccess: ok, onError: (e) => setError(e.message) })
  }

  const errorToken = token.trim() && !TelegramTokenSchema.safeParse(token).success ? (TelegramTokenSchema.safeParse(token).error?.issues[0]?.message ?? 'Token no válido.') : undefined
  const ocupado = setToken.isPending || clearToken.isPending || linkStart.isPending || unlink.isPending || setEnabled.isPending || test.isPending
  const codigoActivo = s.linking && !caducado(s.linking.expiresAt) ? s.linking : null

  const insignia = !s.tokenSet ? (
    <StatusBadge tono="neutral">Sin token</StatusBadge>
  ) : s.linked ? (
    <StatusBadge tono="success">{s.enabled ? 'Vinculado y enviando' : 'Vinculado, envíos en pausa'}</StatusBadge>
  ) : (
    <StatusBadge tono="warning">Falta vincular</StatusBadge>
  )

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 r-card bg-raised p-4" role="status" aria-live="polite">
        {insignia}
        {s.tokenSet && (
          <span className="t-meta tnum">
            Token …{s.tokenHint ?? '····'}
            {s.botUsername ? ` · ${s.botUsername.startsWith('@') ? s.botUsername : `@${s.botUsername}`}` : ''}
          </span>
        )}
      </div>

      {s.lastError && (
        <Aviso tono="error" className="mt-4">
          <span>{s.lastError.message}</span>
        </Aviso>
      )}
      {error && (
        <Aviso tono="error" className="mt-4">
          <span>{error}</span>
        </Aviso>
      )}
      {nota && !error && (
        <p className="t-label mt-4" role="status">
          {nota}
        </p>
      )}

      {!s.tokenSet ? (
        <form
          className="mt-4 flex max-w-xl flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!token.trim() || errorToken) return
            ejecutar(setToken, token.trim(), () => setTokenTexto(''))
          }}
        >
          <TextField
            label="Token del bot"
            type="password"
            value={token}
            onChange={(e) => setTokenTexto(e.target.value)}
            error={errorToken}
            ayuda="Lo da @BotFather al crear el bot. Se guarda solo en tu equipo y no se vuelve a mostrar."
            autoComplete="off"
            spellCheck={false}
          />
          <div>
            <Button type="submit" variant="accent" cargando={setToken.isPending} disabled={!token.trim() || !!errorToken || ocupado}>
              Guardar token
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-2">
          {!s.linked && (
            <Fila
              titulo="Vincular tu Telegram"
              texto={codigoActivo ? 'Abre tu bot en Telegram y envía el comando de abajo. Esta pantalla se actualiza sola cuando llegue.' : 'Genera un código y envíalo a tu bot para que sepa a qué chat mandar los avisos.'}
            >
              <Button variant={codigoActivo ? 'secondary' : 'accent'} icon={<LinkSimple size={16} aria-hidden />} cargando={linkStart.isPending} disabled={ocupado} onClick={() => ejecutar(linkStart, undefined)}>
                {codigoActivo ? 'Pedir otro código' : 'Vincular'}
              </Button>
            </Fila>
          )}
          {!s.linked && s.linking && (
            <div className="my-4 flex flex-col gap-3 r-card border border-line-strong p-4">
              {codigoActivo ? (
                <>
                  <p className="t-body">
                    Abre tu bot en Telegram y envía <code className="tnum t-strong">/start {codigoActivo.code}</code>
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="tnum text-2xl font-semibold tracking-widest text-ink" aria-label={`Código ${codigoActivo.code.split('').join(' ')}`}>
                      {codigoActivo.code}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Copy size={14} aria-hidden />}
                      onClick={() => {
                        void navigator.clipboard?.writeText(`/start ${codigoActivo.code}`).then(
                          () => toast.success('Comando copiado'),
                          () => toast.error('No se ha podido copiar')
                        )
                      }}
                    >
                      Copiar comando
                    </Button>
                    <span className="t-meta ml-auto flex items-center gap-2">
                      Caduca en <CuentaAtras hasta={codigoActivo.expiresAt} />
                    </span>
                  </div>
                </>
              ) : (
                <p className="t-label">El código ha caducado. Pide otro y vuelve a enviarlo al bot.</p>
              )}
            </div>
          )}
          {s.linked && (
            <>
              <Fila titulo="Enviar recordatorios" texto="Si lo apagas, no sale ningún aviso, pero se conserva todo lo demás.">
                <Switch checked={s.enabled} label="Enviar recordatorios" disabled={ocupado} onChange={(v) => ejecutar(setEnabled, v)} />
                <span className="t-meta w-20">{s.enabled ? 'Activado' : 'En pausa'}</span>
              </Fila>
              <Fila titulo="Mensaje de prueba" texto="Comprueba que el aviso llega a tu móvil.">
                <Button
                  icon={<PaperPlaneTilt size={16} aria-hidden />}
                  cargando={test.isPending}
                  disabled={ocupado}
                  onClick={() => ejecutar(test, undefined, (e) => !e.lastError && setNota('Mensaje de prueba enviado. Debería llegarte en unos segundos.'))}
                >
                  Enviar mensaje de prueba
                </Button>
              </Fila>
              <Fila titulo="Desvincular" texto="El bot deja de mandarte avisos a este chat. Puedes vincularlo otra vez cuando quieras.">
                <Button variant="ghost" icon={<LinkBreak size={16} aria-hidden />} disabled={ocupado} onClick={() => setConfirmar('vinculo')}>
                  Desvincular
                </Button>
              </Fila>
            </>
          )}
          <Fila titulo="Token del bot" texto={`Guardado en tu equipo (termina en …${s.tokenHint ?? '····'}). No se puede ver otra vez; si lo cambias, tendrás que vincular de nuevo.`}>
            <Button variant="ghost" icon={<Trash size={16} aria-hidden />} disabled={ocupado} onClick={() => setConfirmar('token')}>
              Quitar token
            </Button>
          </Fila>
        </div>
      )}

      <details className="mt-4 r-control border border-line px-4 py-3">
        <summary className="t-label t-strong cursor-pointer text-ink">Cómo crear el bot con @BotFather</summary>
        <ol className="t-label mt-3 flex list-decimal flex-col gap-1 pl-5">
          <li>En Telegram, busca @BotFather y pulsa «Iniciar».</li>
          <li>Envía /newbot, escribe un nombre para el bot y después un usuario que acabe en «bot».</li>
          <li>BotFather te responde con un token (algo como 123456:ABC…). Cópialo y pégalo arriba.</li>
          <li>Pulsa «Vincular» y envía a tu bot el comando que te salga. Solo ese chat recibirá los avisos.</li>
        </ol>
      </details>

      {confirmar === 'token' && (
        <ConfirmDialog
          titulo="¿Quitar el token?"
          texto="Se borra el token de tu equipo y se desvincula el chat. Los recordatorios no se pierden, pero dejarán de enviarse hasta que pongas un bot."
          confirmar="Quitar token"
          onCancelar={() => setConfirmar(null)}
          onConfirmar={() => (setConfirmar(null), ejecutar(clearToken, undefined))}
        />
      )}
      {confirmar === 'vinculo' && (
        <ConfirmDialog
          titulo="¿Desvincular Telegram?"
          texto="El bot dejará de mandarte avisos a este chat hasta que lo vincules otra vez."
          confirmar="Desvincular"
          onCancelar={() => setConfirmar(null)}
          onConfirmar={() => (setConfirmar(null), ejecutar(unlink, undefined))}
        />
      )}
    </div>
  )
}

/* ======================= Lista de recordatorios ======================= */
const aInput = (r: Reminder, cambios: Partial<ReminderInput> = {}): ReminderInput => ({
  id: r.id,
  title: r.title,
  message: r.message,
  schedule: r.schedule,
  hour: r.hour,
  minute: r.minute,
  check: r.check,
  active: r.active,
  ...cambios
})

function ListaRecordatorios() {
  const lista = useRecordatorios()
  const guardar = useGuardarRecordatorio()
  const borrar = useBorrarRecordatorio()
  const [editando, setEditando] = useState<Reminder | 'nuevo' | null>(null)
  const [aBorrar, setABorrar] = useState<Reminder | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (lista.isLoading) return <LoadingState filas={3} etiqueta="Cargando los recordatorios" />
  if (lista.error || !lista.data)
    return (
      <ErrorState
        titulo="No se han podido cargar los recordatorios"
        texto={lista.error?.message ?? 'Inténtalo de nuevo.'}
        accion={
          <Button size="sm" onClick={() => lista.refetch()}>
            Reintentar
          </Button>
        }
      />
    )
  const items = lista.data
  return (
    <div>
      {error && (
        <Aviso tono="error" className="mb-4">
          <span>{error}</span>
        </Aviso>
      )}
      {items.length === 0 ? (
        <EmptyState
          compacto
          icono={<Bell size={28} weight="duotone" aria-hidden />}
          titulo="Aún no tienes recordatorios"
          texto="Crea uno para que el bot te avise, por ejemplo, de la aportación mensual a tu inversión o de la verificación semanal."
          accion={
            <Button variant="accent" icon={<Plus size={14} weight="bold" aria-hidden />} onClick={() => setEditando('nuevo')}>
              Nuevo recordatorio
            </Button>
          }
        />
      ) : (
        <>
          <ul className="divide-line r-card border border-line" aria-label="Recordatorios">
            {items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <div className="t-body t-strong flex flex-wrap items-center gap-2">
                    <span className={r.active ? undefined : 'text-ink-3'}>{r.title}</span>
                    {!r.active && <StatusBadge tono="neutral">Desactivado</StatusBadge>}
                  </div>
                  <p className="t-meta mt-1">{describirCuando(r)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={r.active}
                    label={`${r.active ? 'Desactivar' : 'Activar'} el recordatorio ${r.title}`}
                    disabled={guardar.isPending}
                    onChange={(v) => {
                      setError(null)
                      guardar.mutate(aInput(r, { active: v }), { onError: (e) => setError(e.message) })
                    }}
                  />
                  <Tooltip texto={`Editar ${r.title}`}>
                    <IconButton variant="ghost" size="sm" etiqueta={`Editar ${r.title}`} icono={<PencilSimple size={16} />} onClick={() => setEditando(r)} />
                  </Tooltip>
                  <Tooltip texto={`Borrar ${r.title}`}>
                    <IconButton variant="ghost" size="sm" etiqueta={`Borrar ${r.title}`} icono={<Trash size={16} />} onClick={() => setABorrar(r)} />
                  </Tooltip>
                </div>
              </li>
            ))}
          </ul>
          <Button className="mt-4" size="sm" icon={<Plus size={14} weight="bold" aria-hidden />} onClick={() => setEditando('nuevo')}>
            Nuevo recordatorio
          </Button>
        </>
      )}
      {editando && <Editor recordatorio={editando === 'nuevo' ? null : editando} onCerrar={() => setEditando(null)} />}
      {aBorrar && (
        <ConfirmDialog
          titulo="¿Borrar este recordatorio?"
          texto={`«${aBorrar.title}» dejará de avisar y desaparecerá de la lista. Su historial de envíos también se quita.`}
          confirmar="Borrar"
          onCancelar={() => setABorrar(null)}
          onConfirmar={() => {
            const r = aBorrar
            setABorrar(null)
            setError(null)
            borrar.mutate(r.id, { onError: (e) => setError(e.message) })
          }}
        />
      )}
    </div>
  )
}

/* ======================= Editor ======================= */
const SEP = '\u0000'
interface OpcionPlana {
  clave: string
  etiqueta: string
  grupo: string
  provider: string
  param: string
  value: string
}
const aplanar = (ops: ReminderCheckOption[]): OpcionPlana[] =>
  ops.flatMap((o) => o.choices.map((c) => ({ clave: `${o.provider}${SEP}${c.value}`, etiqueta: c.label, grupo: o.label, provider: o.provider, param: o.param, value: c.value })))

function Editor({ recordatorio, onCerrar }: { recordatorio: Reminder | null; onCerrar: () => void }) {
  const guardar = useGuardarRecordatorio()
  const checks = useOpcionesComprobacion()
  const opciones = aplanar(checks.data ?? [])
  const inicial = recordatorio
  const [titulo, setTitulo] = useState(inicial?.title ?? '')
  const [mensaje, setMensaje] = useState(inicial?.message ?? '')
  const [tipo, setTipo] = useState<'MONTHLY' | 'WEEKLY'>(inicial?.schedule.kind ?? 'MONTHLY')
  const [dia, setDia] = useState(String(inicial?.schedule.kind === 'MONTHLY' ? inicial.schedule.fromDay : 8))
  const [diaSemana, setDiaSemana] = useState(String(inicial?.schedule.kind === 'WEEKLY' ? inicial.schedule.weekday : 7))
  const [hora, setHora] = useState(inicial ? hhmm(inicial.hour, inicial.minute) : '10:00')
  const [activo, setActivo] = useState(inicial?.active ?? true)
  const [usarCheck, setUsarCheck] = useState(!!inicial?.check)
  const [claveCheck, setClaveCheck] = useState(inicial?.check ? `${inicial.check.provider}${SEP}${Object.values(inicial.check.params)[0] ?? ''}` : '')
  const [intentado, setIntentado] = useState(false)
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null)
  const tituloRef = useRef<HTMLInputElement>(null)

  const mensual = tipo === 'MONTHLY'
  const [hh, mm] = hora.split(':').map(Number)
  const horaValida = /^\d{2}:\d{2}$/.test(hora) && Number.isFinite(hh) && Number.isFinite(mm)
  const claveEfectiva = claveCheck || opciones[0]?.clave || ''
  const elegida = opciones.find((o) => o.clave === claveEfectiva)
  // Una comprobación guardada cuya regla ya no existe se conserva tal cual mientras no se cambie
  const huerfana = !!inicial?.check && claveCheck === `${inicial.check.provider}${SEP}${Object.values(inicial.check.params)[0] ?? ''}` && !elegida
  const check: ReminderInput['check'] =
    mensual && usarCheck ? (elegida ? { provider: elegida.provider, params: { [elegida.param]: elegida.value } } : huerfana ? (inicial?.check ?? null) : null) : null

  const candidato = {
    ...(inicial ? { id: inicial.id } : {}),
    title: titulo,
    message: mensaje,
    schedule: mensual ? { kind: 'MONTHLY' as const, fromDay: Number(dia) } : { kind: 'WEEKLY' as const, weekday: Number(diaSemana) },
    hour: horaValida ? hh : -1,
    minute: horaValida ? mm : -1,
    check,
    active: activo
  }
  const analisis = ReminderInputSchema.safeParse(candidato)
  const mensajes: Record<string, string> = {}
  if (!analisis.success) for (const i of analisis.error.issues) mensajes[String(i.path[0])] ??= i.message
  const errorHora = !horaValida || mensajes.hour || mensajes.minute ? 'Elige una hora válida.' : undefined
  const errorCheck = mensual && usarCheck && !check ? 'Elige una transferencia.' : undefined
  const mostrar = (campo: string) => (intentado ? mensajes[campo] : undefined)
  const sobra = mensaje.trim().length > REMINDER_MESSAGE_MAX
  const parecenImportes = PARECE_IMPORTE.test(mensaje)

  const enviar = () => {
    setIntentado(true)
    setErrorGuardar(null)
    if (!analisis.success || errorHora || errorCheck) return
    guardar.mutate(analisis.data, { onSuccess: onCerrar, onError: (e) => setErrorGuardar(e.message) })
  }

  return (
    <Modal
      titulo={inicial ? `Editar «${inicial.title}»` : 'Nuevo recordatorio'}
      ancho="lg"
      inicial={tituloRef}
      onCerrar={onCerrar}
      pie={
        <>
          <Button variant="ghost" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button variant="accent" cargando={guardar.isPending} onClick={enviar}>
            Guardar
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          enviar()
        }}
      >
        <TextField ref={tituloRef} label="Nombre" ayuda="Solo para ti, en esta lista. No se envía." maxLength={REMINDER_TITLE_MAX} value={titulo} onChange={(e) => setTitulo(e.target.value)} error={mostrar('title')} autoComplete="off" />
        <div>
          <TextArea
            label="Texto del aviso"
            rows={3}
            value={mensaje}
            onChange={(e) => setMensaje(e.target.value)}
            error={mostrar('message') ?? (sobra ? `El texto es demasiado largo: máximo ${REMINDER_MESSAGE_MAX} caracteres.` : undefined)}
            ayuda={`${mensaje.trim().length}/${REMINDER_MESSAGE_MAX} caracteres`}
          />
          <Aviso tono={parecenImportes ? 'warning' : 'info'} className="mt-2">
            <span>Telegram puede leer este mensaje: no pongas importes ni datos personales.</span>
            {parecenImportes && <span>Parece que el texto incluye un importe. Mejor di solo qué hacer, por ejemplo «Toca la aportación mensual».</span>}
          </Aviso>
        </div>

        <div>
          <span className="field-label">Cuándo avisa</span>
          <SegmentedControl
            label="Tipo de recordatorio"
            value={tipo}
            onChange={setTipo}
            opciones={[
              { id: 'MONTHLY', texto: 'Cada mes' },
              { id: 'WEEKLY', texto: 'Cada semana' }
            ]}
          />
        </div>
        <div className="grid gap-4 @sm:grid-cols-2">
          {mensual ? (
            <Select label="A partir del día" ayuda="Si no lo marcas como hecho, repite cada día hasta fin de mes." value={dia} onChange={(e) => setDia(e.target.value)}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          ) : (
            <Select label="Día de la semana" value={diaSemana} onChange={(e) => setDiaSemana(e.target.value)}>
              {DIAS_SEMANA.map((n, i) => (
                <option key={n} value={i + 1}>
                  {n.charAt(0).toUpperCase() + n.slice(1)}
                </option>
              ))}
            </Select>
          )}
          <TextField label="Hora" type="time" value={hora} onChange={(e) => setHora(e.target.value)} error={intentado ? errorHora : undefined} ayuda="Hora de tu equipo." className="[&_input]:tabular-nums" />
        </div>

        {mensual && (
          <div className="flex flex-col gap-3 r-control border border-line p-4">
            <Checkbox
              checked={usarCheck && (opciones.length > 0 || !!inicial?.check)}
              onChange={(v) => {
                setUsarCheck(v)
                if (v && !claveCheck && opciones[0]) setClaveCheck(opciones[0].clave)
              }}
              disabled={opciones.length === 0 && !inicial?.check}
              label="No avisar si esta transferencia ya está apuntada ese mes"
              ayuda="Si ya la has registrado, ese mes no te molesta."
            />
            {checks.isLoading && <span className="t-meta">Buscando transferencias…</span>}
            {checks.error && (
              <Aviso tono="error">
                <span>{checks.error.message}</span>
              </Aviso>
            )}
            {!checks.isLoading && !checks.error && opciones.length === 0 && (
              <p className="t-meta">Para usarlo hace falta una regla recurrente de transferencia en Recurrentes (Finanzas). Créala y vuelve aquí.</p>
            )}
            {usarCheck && (opciones.length > 0 || huerfana) && (
              <Select label="Transferencia" value={claveEfectiva} onChange={(e) => setClaveCheck(e.target.value)} error={intentado ? errorCheck : undefined}>
                {huerfana && <option value={claveCheck}>(Esa regla ya no existe)</option>}
                {Array.from(new Set(opciones.map((o) => o.grupo))).map((g) => (
                  <optgroup key={g} label={g}>
                    {opciones
                      .filter((o) => o.grupo === g)
                      .map((o) => (
                        <option key={o.clave} value={o.clave}>
                          {o.etiqueta}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </div>
        )}

        <Checkbox checked={activo} onChange={setActivo} label="Activo" ayuda="Si lo desactivas, no avisa pero se conserva." />
        {errorGuardar && (
          <Aviso tono="error">
            <span>{errorGuardar}</span>
          </Aviso>
        )}
        {/* Enter dentro de un campo envía el formulario */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/* ======================= Historial ======================= */
function Historial() {
  const h = useHistorial()
  if (h.isLoading) return <LoadingState filas={3} etiqueta="Cargando el historial" />
  if (h.error || !h.data)
    return (
      <ErrorState
        titulo="No se ha podido cargar el historial"
        texto={h.error?.message ?? 'Inténtalo de nuevo.'}
        accion={
          <Button size="sm" onClick={() => h.refetch()}>
            Reintentar
          </Button>
        }
      />
    )
  if (h.data.length === 0) return <p className="t-label">Aún no se ha enviado ningún aviso.</p>
  return (
    <ul className="divide-line r-card border border-line" aria-label="Últimos envíos">
      {h.data.map((e) => {
        const est = ESTADO_EVENTO[e.state]
        return (
          <li key={e.eventId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <div className="t-body t-strong truncate" title={e.title}>
                {e.title}
              </div>
              <p className="t-meta tnum">
                {describirPeriodo(e.periodKey)}
                {e.lastSentDate ? ` · último envío ${formatDate(e.lastSentDate)}` : ''}
                {e.sendCount > 1 ? ` · ${e.sendCount} envíos` : ''}
              </p>
            </div>
            <StatusBadge tono={est.tono}>{est.texto}</StatusBadge>
          </li>
        )
      })}
    </ul>
  )
}

/* ======================= Segundo plano ======================= */
function SegundoPlano() {
  const q = useSegundoPlano()
  const guardar = useGuardarSegundoPlano()
  const [error, setError] = useState<string | null>(null)
  if (q.isLoading) return <LoadingState filas={2} etiqueta="Cargando los ajustes de segundo plano" />
  if (q.error || !q.data)
    return (
      <ErrorState
        titulo="No se han podido cargar los ajustes de segundo plano"
        texto={q.error?.message ?? 'Inténtalo de nuevo.'}
        accion={
          <Button size="sm" onClick={() => q.refetch()}>
            Reintentar
          </Button>
        }
      />
    )
  const b = q.data
  const cambiar = (patch: { tray?: boolean; openAtLogin?: boolean }) => {
    setError(null)
    guardar.mutate(patch, { onError: (e) => setError(e.message) })
  }
  return (
    <div>
      {error && (
        <Aviso tono="error" className="mb-4">
          <span>{error}</span>
        </Aviso>
      )}
      <Fila titulo="Al cerrar la ventana, seguir en la bandeja" texto="La app sigue en marcha junto al reloj de Windows para poder enviar los avisos.">
        <Switch checked={b.tray} label="Al cerrar la ventana, seguir en la bandeja" disabled={guardar.isPending} onChange={(v) => cambiar({ tray: v })} />
        <span className="t-meta w-20">{b.tray ? 'Activado' : 'Apagado'}</span>
      </Fila>
      <Fila titulo="Abrir al iniciar Windows" texto="Se abre sola al iniciar sesión en Windows; si la bandeja está activada, arranca oculta en ella.">
        <Switch checked={b.openAtLogin} label="Abrir al iniciar Windows" disabled={guardar.isPending} onChange={(v) => cambiar({ openAtLogin: v })} />
        <span className="t-meta w-20">{b.openAtLogin ? 'Activado' : 'Apagado'}</span>
      </Fila>
      <p className="t-meta mt-4 max-w-2xl">Sin la app abierta no se envían avisos. Los que se queden atrasados salen cuando la abras.</p>
    </div>
  )
}
