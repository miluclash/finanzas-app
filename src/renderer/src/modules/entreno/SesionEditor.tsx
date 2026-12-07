import { ArrowDown, ArrowLeft, ArrowUp, ListChecks, Plus, Trash } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { setSpeedPace, formatPace } from '@shared/modules/entreno/pace'
import { routineToDraft } from '@shared/modules/entreno/routineDraft'
import { expandRepeats, SWIM_PHASE_LABELS } from '@shared/modules/entreno/swim'
import {
  SET_TYPES,
  SWIM_PHASES,
  WORKOUT_KINDS,
  type Exercise,
  type ExerciseCategory,
  type ManualExerciseInput,
  type ManualSetInput,
  type ManualWorkoutInput,
  type MeasureType,
  type Routine,
  type SetType,
  type SwimPhase,
  type WorkoutDetail,
  type WorkoutKind
} from '@shared/modules/entreno/types'
import { Aviso, Button, ErrorState, IconButton, LoadingState, Modal, PageHeader, Select, Tag, TextArea, TextField, Tooltip } from '../../core/ui'
import { useApi, useApiMutation } from '../../lib/api'
import { toast } from '../../lib/toast'
import { campoCalculado, carreraDesdeSerie, editarCarrera, leerDistanciaCarrera, textoDistanciaExacta, type CampoCarrera, type TextosCarrera } from './carrera'
import { ElegirEjercicio } from './ElegirEjercicio'
import { KIND_LABEL, leerDistanciaKm, leerEntero, leerNumero, leerTiempo, normalizar, SET_TYPE_LABEL, textoNumero } from './format'

/* ======================= Modelo del formulario (todo en texto, como se escribe) ======================= */
type Campo = 'peso' | 'reps' | 'dist' | 'tiempo' | 'vel' | 'rpe' | 'descanso' | 'notas'
const CAMPO_LABEL: Record<Campo, string> = { peso: 'Peso', reps: 'Reps', dist: 'Distancia', tiempo: 'Tiempo', vel: 'Velocidad', rpe: 'RPE', descanso: 'Descanso', notas: 'Notas' }
/** Qué campos salen por defecto según lo que mide el ejercicio. «Más campos» enseña todos. */
const CAMPOS_MEDIDA: Record<MeasureType, Campo[]> = {
  WEIGHT_REPS: ['peso', 'reps', 'rpe'],
  REPS: ['reps'],
  DURATION: ['tiempo'],
  WEIGHT_DURATION: ['peso', 'tiempo'],
  DISTANCE_DURATION: ['dist', 'tiempo'],
  WEIGHT_DISTANCE: ['peso', 'dist']
}
const CAMPOS_NORMALES: Campo[] = ['peso', 'reps', 'dist', 'tiempo', 'rpe']

/** Cómo se apunta un ejercicio: series normales, carrera (distancia, tiempo y velocidad) o natación (fase, metros y descanso). */
type Modo = 'normal' | 'carrera' | 'natacion'

type SerieForm = { key: number; setType: SetType; fase: '' | SwimPhase; recientes: CampoCarrera[] } & Record<Campo, string>
type EjercicioForm = { key: number; exerciseId: number; titulo: string; measure: MeasureType; categoria: ExerciseCategory | null; supersetId: string | null; notas: string; mas: boolean; series: SerieForm[] }
type Form = { titulo: string; inicio: string; fin: string; tipo: '' | WorkoutKind; rutina: string; descripcion: string; esfuerzo: string; notas: string; ejercicios: EjercicioForm[] }

let contador = 1
const nuevaClave = () => contador++
const serieVacia = (): SerieForm => ({ key: nuevaClave(), setType: 'normal', fase: '', recientes: [], peso: '', reps: '', dist: '', tiempo: '', vel: '', rpe: '', descanso: '', notas: '' })

/**
 * Natación si el ejercicio es de esa categoría, la sesión es de natación o ya tiene fases. Carrera solo si la sesión es de
 * tipo Carrera y el ejercicio mide distancia y tiempo: remo, bici y demás se quedan como siempre (la distancia sin unidad son metros).
 */
function modoDe(e: Pick<EjercicioForm, 'categoria' | 'measure' | 'series'>, tipo: '' | WorkoutKind): Modo {
  if (e.categoria === 'SWIM' || tipo === 'SWIM' || e.series.some((s) => s.fase !== '')) return 'natacion'
  return tipo === 'RUN' && e.measure === 'DISTANCE_DURATION' ? 'carrera' : 'normal'
}

/** Lo que se guarda de una serie, para pasarlo al formulario (sirve para una sesión abierta y para rellenar con una rutina). */
type SerieDatos = Pick<ManualSetInput, 'setType' | 'weightKg' | 'reps' | 'distanceKm' | 'durationSeconds' | 'rpe' | 'notes' | 'phase' | 'restSeconds'>
function serieDesde(s: SerieDatos): SerieForm {
  const c = carreraDesdeSerie(s.distanceKm, s.durationSeconds)
  return {
    key: nuevaClave(),
    setType: s.setType ?? 'normal',
    fase: s.phase ?? '',
    recientes: c.recientes,
    peso: textoNumero(s.weightKg),
    reps: textoNumero(s.reps),
    dist: c.dist,
    tiempo: c.tiempo,
    vel: c.vel,
    rpe: textoNumero(s.rpe),
    descanso: textoNumero(s.restSeconds),
    notas: s.notes ?? ''
  }
}

/** `YYYY-MM-DDTHH:mm` de ahora, redondeado al minuto. */
function ahoraLocal(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function formDesde(w: WorkoutDetail, catalogo: Exercise[]): Form {
  return {
    titulo: w.title,
    inicio: w.startTime,
    fin: w.endTime ?? '',
    tipo: w.kindManual ? w.kind : '',
    rutina: w.routineId === null ? '' : String(w.routineId),
    descripcion: w.description ?? '',
    esfuerzo: w.perceivedEffort === null ? '' : String(w.perceivedEffort),
    notas: w.notes ?? '',
    ejercicios: w.exercises.map((e) => {
      const c = catalogo.find((x) => x.id === e.exerciseId)
      return {
        key: nuevaClave(),
        exerciseId: e.exerciseId,
        titulo: e.catalogTitle,
        measure: c?.measure ?? 'WEIGHT_REPS',
        categoria: c?.category ?? null,
        supersetId: e.supersetId,
        notas: e.exerciseNotes ?? '',
        mas: false,
        series: e.sets.map(serieDesde)
      }
    })
  }
}

/** Ejercicios del borrador de una rutina (`routineToDraft`) como filas del formulario. Los que ya no están en el catálogo se saltan. */
function ejerciciosDeRutina(rutina: Routine, catalogo: Exercise[]): EjercicioForm[] {
  return routineToDraft(rutina).flatMap((d: ManualExerciseInput) => {
    const c = catalogo.find((x) => x.id === d.exerciseId)
    if (!c) return []
    return [{ key: nuevaClave(), exerciseId: c.id, titulo: c.title, measure: c.measure, categoria: c.category, supersetId: null, notas: '', mas: false, series: d.sets.map(serieDesde) }]
  })
}

type Problema = { id: string; texto: string }
/** Comprueba el formulario y, si está bien, lo convierte en lo que espera el proceso principal. */
function validar(f: Form, original: WorkoutDetail | null): { problemas: Problema[]; input: ManualWorkoutInput | null } {
  const problemas: Problema[] = []
  const mal = (id: string, texto: string) => problemas.push({ id, texto })
  if (!f.titulo.trim()) mal('titulo', 'Ponle un título a la sesión.')
  if (!f.inicio) mal('inicio', 'Indica cuándo empezó.')
  if (f.fin && f.inicio && f.fin < f.inicio) mal('fin', 'El final tiene que ser posterior al inicio.')
  if (f.ejercicios.length === 0) mal('ejercicios', 'Añade al menos un ejercicio.')
  const ejercicios: ManualExerciseInput[] = f.ejercicios.map((e) => {
    if (e.series.length === 0) mal(`e${e.key}`, `«${e.titulo}» necesita al menos una serie.`)
    const modo = modoDe(e, f.tipo)
    const sets = e.series.map((s, i) => {
      const donde = `«${e.titulo}», serie ${i + 1}`
      const peso = leerNumero(s.peso)
      const reps = leerEntero(s.reps)
      const dist = modo === 'carrera' ? leerDistanciaCarrera(s.dist) : leerDistanciaKm(s.dist)
      const tiempo = leerTiempo(s.tiempo)
      const rpe = leerNumero(s.rpe)
      const descanso = leerEntero(s.descanso)
      if (Number.isNaN(peso)) mal(`s${s.key}-peso`, `${donde}: escribe el peso como un número, por ejemplo 82,5.`)
      if (Number.isNaN(reps)) mal(`s${s.key}-reps`, `${donde}: las repeticiones son un número entero, por ejemplo 8.`)
      if (Number.isNaN(dist)) mal(`s${s.key}-dist`, `${donde}: la distancia se escribe como 400, 400 m o 5 km.`)
      if (Number.isNaN(tiempo)) mal(`s${s.key}-tiempo`, `${donde}: el tiempo se escribe como 2:30 o en segundos.`)
      if (modo === 'carrera' && s.vel.trim() !== '' && Number.isNaN(leerNumero(s.vel))) mal(`s${s.key}-vel`, `${donde}: la velocidad son los km/h como número, por ejemplo 11,5.`)
      if (Number.isNaN(rpe) || (rpe !== null && (rpe < 1 || rpe > 10))) mal(`s${s.key}-rpe`, `${donde}: el RPE va de 1 a 10.`)
      if (Number.isNaN(descanso)) mal(`s${s.key}-descanso`, `${donde}: el descanso son segundos enteros, por ejemplo 30.`)
      // De carrera solo se guardan la distancia y el tiempo; la velocidad y el ritmo se calculan al verlos
      return {
        setType: s.setType,
        weightKg: peso,
        reps,
        distanceKm: dist,
        durationSeconds: tiempo,
        rpe,
        notes: s.notas.trim() || null,
        phase: s.fase === '' ? null : s.fase,
        restSeconds: descanso
      }
    })
    return { exerciseId: e.exerciseId, supersetId: e.supersetId, exerciseNotes: e.notas.trim() || null, sets }
  })
  if (problemas.length > 0) return { problemas, input: null }
  return {
    problemas,
    input: {
      id: original?.id ?? null,
      title: f.titulo.trim(),
      startTime: f.inicio,
      endTime: f.fin || null,
      description: f.descripcion.trim() || null,
      kind: f.tipo === '' ? null : f.tipo,
      perceivedEffort: f.esfuerzo === '' ? null : Number(f.esfuerzo),
      notes: f.notas.trim() || null,
      blockId: original?.blockId ?? null,
      routineId: f.rutina === '' ? null : Number(f.rutina),
      exercises: ejercicios
    }
  }
}

/** Los estilos de natación que se sugiere tener en el catálogo (cada uno es un ejercicio de categoría Natación). */
const ESTILOS = ['Crol', 'Espalda', 'Braza', 'Mariposa', 'Estilos']

/* ======================= Página ======================= */
/** Entreno · apuntar una sesión a mano o editar una manual. Con modo de carrera (distancia, tiempo y velocidad) y de natación (fases, metros y descanso). */
export function SesionEditorPage() {
  const { id } = useParams()
  const editar = id !== undefined
  const wid = Number(id)
  const sesion = useApi('entreno:workouts.get', [wid], { enabled: editar && Number.isInteger(wid), retry: false })
  const catalogo = useApi('entreno:exercises.list', [])

  const atras = (
    <Link to={editar ? `/entreno/sesiones/${id}` : '/entreno/sesiones'} className="t-label mb-4 inline-flex items-center gap-1 font-semibold text-accent-text hover:underline">
      <ArrowLeft size={16} aria-hidden /> {editar ? 'Volver a la sesión' : 'Sesiones'}
    </Link>
  )
  if ((editar && sesion.isLoading) || catalogo.isLoading)
    return (
      <div>
        {atras}
        <LoadingState filas={4} etiqueta="Cargando el formulario" />
      </div>
    )
  const error = (editar && sesion.error) || catalogo.error
  if (error || !catalogo.data || (editar && !sesion.data))
    return (
      <div>
        {atras}
        <ErrorState titulo="No se ha podido abrir el formulario" texto={error?.message ?? 'Inténtalo de nuevo.'} />
      </div>
    )
  if (editar && sesion.data?.source !== 'MANUAL')
    return (
      <div>
        {atras}
        <Aviso tono="info">Las sesiones de Hevy no se editan aquí. Se corrigen en Hevy y se reimportan.</Aviso>
      </div>
    )
  return <Editor key={sesion.data?.updatedAt ?? 'nueva'} original={editar ? (sesion.data ?? null) : null} catalogo={catalogo.data} atras={atras} />
}

function Editor({ original, catalogo, atras }: { original: WorkoutDetail | null; catalogo: Exercise[]; atras: React.ReactNode }) {
  const navigate = useNavigate()
  const [f, setF] = useState<Form>(() => (original ? formDesde(original, catalogo) : { titulo: '', inicio: ahoraLocal(), fin: '', tipo: '', rutina: '', descripcion: '', esfuerzo: '', notas: '', ejercicios: [] }))
  const [intentado, setIntentado] = useState(false)
  const [eligiendo, setEligiendo] = useState(false)
  const [rellenando, setRellenando] = useState(false)
  const resumen = useRef<HTMLDivElement>(null)
  const rutinas = useApi('entreno:routines.list', [])
  // Los activos y, si ya lo tiene, ese aunque esté desactivado
  const opcionesRutina = (rutinas.data ?? []).filter((r) => r.active || String(r.id) === f.rutina)
  const rutinaElegida = (rutinas.data ?? []).find((r) => String(r.id) === f.rutina) ?? null
  const guardar = useApiMutation('entreno:workouts.saveManual', { success: 'Sesión guardada', onSuccess: (w) => navigate(`/entreno/sesiones/${w.id}`, { replace: true }) })
  const crearEjercicio = useApiMutation('entreno:exercises.save', {})

  const { problemas, input } = validar(f, original)
  const error = (id: string) => (intentado ? problemas.find((p) => p.id === id)?.texto : undefined)

  const cambia = (parcial: Partial<Form>) => setF((a) => ({ ...a, ...parcial }))
  const cambiaEj = (key: number, fn: (e: EjercicioForm) => EjercicioForm) => setF((a) => ({ ...a, ejercicios: a.ejercicios.map((e) => (e.key === key ? fn(e) : e)) }))
  const mover = (i: number, d: -1 | 1) =>
    setF((a) => {
      const l = [...a.ejercicios]
      ;[l[i], l[i + d]] = [l[i + d], l[i]]
      return { ...a, ejercicios: l }
    })
  const añadirEjercicio = (e: Exercise) => {
    setEligiendo(false)
    setF((a) => ({ ...a, ejercicios: [...a.ejercicios, { key: nuevaClave(), exerciseId: e.id, titulo: e.title, measure: e.measure, categoria: e.category, supersetId: null, notas: '', mas: false, series: [serieVacia()] }] }))
  }

  // Rellenar con la rutina: si ya hay ejercicios, se pregunta antes si se reemplazan o se añaden
  const rellenar = (reemplazar: boolean) => {
    if (!rutinaElegida) return
    const nuevos = ejerciciosDeRutina(rutinaElegida, catalogo)
    setRellenando(false)
    setF((a) => ({ ...a, ejercicios: reemplazar ? nuevos : [...a.ejercicios, ...nuevos] }))
    toast.success(`${nuevos.length} ${nuevos.length === 1 ? 'ejercicio añadido' : 'ejercicios añadidos'} desde «${rutinaElegida.name}»`)
  }
  const pedirRellenar = () => (f.ejercicios.length > 0 ? setRellenando(true) : rellenar(true))

  // Estilos de natación que faltan en el catálogo (se ofrecen, no se crean solos)
  const hayNatacion = f.tipo === 'SWIM' || f.ejercicios.some((e) => modoDe(e, f.tipo) === 'natacion')
  const existe = (n: string) => catalogo.some((e) => normalizar(e.title) === normalizar(n) || e.aliases.some((a) => normalizar(a.alias) === normalizar(n)))
  const faltan = ESTILOS.filter((n) => !existe(n))
  const crearEstilos = async () => {
    try {
      for (const title of faltan) await crearEjercicio.mutateAsync([{ title, category: 'SWIM', measure: 'REPS' }])
      toast.success(faltan.length === 1 ? `Ejercicio creado: ${faltan[0]}` : `Ejercicios creados: ${faltan.join(', ')}`)
    } catch {
      // El aviso de error ya lo ha puesto useApiMutation
    }
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault()
          setIntentado(true)
          if (input) guardar.mutate([input])
          else window.setTimeout(() => resumen.current?.focus(), 0)
        }}
      >
        {atras}
        <PageHeader titulo={original ? 'Editar sesión' : 'Nueva sesión'} texto="Apunta lo que has hecho. En carrera se calcula el dato que falte entre distancia, tiempo y velocidad; en natación, cada fila es una repetición con su fase y su descanso." />

        <div className="flex flex-col gap-6">
          <section aria-label="Datos de la sesión" className="card">
            <div className="grid gap-4 @2xl:grid-cols-6">
              <TextField className="@2xl:col-span-4" label="Título" value={f.titulo} onChange={(e) => cambia({ titulo: e.target.value })} error={error('titulo')} maxLength={200} placeholder="Natación técnica, Torso A…" autoComplete="off" />
              <Select className="@2xl:col-span-2" label="Tipo de sesión" value={f.tipo} onChange={(e) => cambia({ tipo: e.target.value as '' | WorkoutKind })} ayuda={f.tipo === '' ? 'Automático: lo deciden tus reglas.' : undefined}>
                <option value="">Automático</option>
                {WORKOUT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
              <TextField className="@2xl:col-span-3" label="Inicio" type="datetime-local" value={f.inicio} onChange={(e) => cambia({ inicio: e.target.value })} error={error('inicio')} />
              <TextField className="@2xl:col-span-3" label="Fin (opcional)" type="datetime-local" value={f.fin} min={f.inicio || undefined} onChange={(e) => cambia({ fin: e.target.value })} error={error('fin')} />
              <Select className="@2xl:col-span-3" label="Tipo de entreno (opcional)" value={f.rutina} onChange={(e) => cambia({ rutina: e.target.value })} ayuda={f.rutina === '' ? 'Sin tipo de entreno, cuenta el tipo de sesión del mismo día.' : 'Así cuenta como hecha en el plan de su semana.'}>
                <option value="">Ninguno</option>
                {opcionesRutina.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {KIND_LABEL[r.kind]}
                    {r.active ? '' : ' (desactivado)'}
                  </option>
                ))}
              </Select>
              <TextArea className="@2xl:col-span-6" label="Descripción (opcional)" rows={2} value={f.descripcion} onChange={(e) => cambia({ descripcion: e.target.value })} />
            </div>
          </section>

          <section aria-label="Ejercicios" className="flex flex-col gap-4">
            {hayNatacion && faltan.length > 0 && (
              <Aviso tono="info">
                <div className="font-semibold">Faltan los estilos de natación en tu catálogo</div>
                <p>
                  Cada estilo es un ejercicio de categoría Natación. Faltan: {faltan.join(', ')}.
                </p>
                <div className="mt-1">
                  <Button size="sm" cargando={crearEjercicio.isPending} onClick={crearEstilos}>
                    {faltan.length === 1 ? `Crear ${faltan[0]}` : 'Crear los que faltan'}
                  </Button>
                </div>
              </Aviso>
            )}
            {f.ejercicios.map((e, i) => (
              <EjercicioCard
                key={e.key}
                e={e}
                modo={modoDe(e, f.tipo)}
                primero={i === 0}
                ultimo={i === f.ejercicios.length - 1}
                intentado={intentado}
                problemas={problemas}
                onCambia={(fn) => cambiaEj(e.key, fn)}
                onMover={(d) => mover(i, d)}
                onQuitar={() => setF((a) => ({ ...a, ejercicios: a.ejercicios.filter((x) => x.key !== e.key) }))}
              />
            ))}
            {error('ejercicios') && <p className="field-error">{error('ejercicios')}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={<Plus size={16} weight="bold" aria-hidden />} onClick={() => setEligiendo(true)}>
                Añadir ejercicio
              </Button>
              {rutinaElegida && (
                <>
                  <Button icon={<ListChecks size={16} aria-hidden />} disabled={rutinaElegida.items.length === 0} onClick={pedirRellenar}>
                    Rellenar con la rutina
                  </Button>
                  <span className="t-meta">{rutinaElegida.items.length === 0 ? `«${rutinaElegida.name}» no tiene ejercicios previstos.` : `Añade los ejercicios previstos de «${rutinaElegida.name}».`}</span>
                </>
              )}
            </div>
          </section>

          <section aria-label="Esfuerzo y notas" className="card">
            <div className="grid gap-4 @2xl:grid-cols-6">
              <Select className="@2xl:col-span-2" label="Esfuerzo percibido (opcional)" value={f.esfuerzo} onChange={(e) => cambia({ esfuerzo: e.target.value })} ayuda="De 1 (muy suave) a 10 (máximo).">
                <option value="">Sin valorar</option>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
              <TextArea className="@2xl:col-span-4" label="Notas (opcional)" rows={2} value={f.notas} onChange={(e) => cambia({ notas: e.target.value })} />
            </div>
          </section>

          {intentado && problemas.length > 0 && (
            <div ref={resumen} tabIndex={-1} className="outline-none">
              <Aviso tono="error">
                <div className="font-semibold">Revisa esto antes de guardar:</div>
                <ul className="list-disc pl-4">
                  {problemas.map((p) => (
                    <li key={p.id}>{p.texto}</li>
                  ))}
                </ul>
              </Aviso>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => navigate(original ? `/entreno/sesiones/${original.id}` : '/entreno/sesiones')}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" cargando={guardar.isPending}>
              {original ? 'Guardar cambios' : 'Guardar sesión'}
            </Button>
          </div>
        </div>
      </form>
      {/* Fuera del formulario: los eventos de un portal suben por el árbol de React y su «enviar» guardaría la sesión */}
      {eligiendo && <ElegirEjercicio catalogo={catalogo} tipo={f.tipo === '' ? null : f.tipo} onElegir={añadirEjercicio} onCerrar={() => setEligiendo(false)} />}
      {rellenando && rutinaElegida && (
        <Modal
          titulo="Ya tienes ejercicios en la sesión"
          descripcion={`¿Qué hago con los de «${rutinaElegida.name}»?`}
          ancho="sm"
          onCerrar={() => setRellenando(false)}
          pie={
            <>
              <Button variant="ghost" onClick={() => setRellenando(false)}>
                Cancelar
              </Button>
              <Button onClick={() => rellenar(false)}>Añadirlos al final</Button>
              <Button variant="primary" onClick={() => rellenar(true)}>
                Reemplazar lo actual
              </Button>
            </>
          }
        >
          <p className="t-label">Reemplazar quita los {f.ejercicios.length} ejercicios que has apuntado y pone los de la rutina. Añadir los deja y suma los de la rutina detrás.</p>
        </Modal>
      )}
    </>
  )
}

/* ======================= Un ejercicio con sus series ======================= */
type Col = { id: 'tipo' | 'fase' | 'ritmo' | Campo; ancho: string }

function columnasDe(modo: Modo, e: EjercicioForm): Col[] {
  const lleno = (c: Campo) => e.series.some((s) => s[c].trim() !== '')
  if (modo === 'natacion') {
    // Si una serie ya trae tiempo o peso (p. ej. una sesión editada), se ven para poder corregirlos
    const extra: Campo[] = (['peso', 'reps', 'tiempo', 'rpe'] as const).filter((c) => e.mas || lleno(c))
    return [{ id: 'fase', ancho: 'minmax(0, 1.4fr)' }, { id: 'dist', ancho: 'minmax(0, 1fr)' }, { id: 'descanso', ancho: 'minmax(0, 1fr)' }, { id: 'notas', ancho: 'minmax(0, 2fr)' }, ...extra.map((c) => ({ id: c, ancho: 'minmax(0, 0.8fr)' }))]
  }
  if (modo === 'carrera') {
    const extra: Campo[] = (['peso', 'reps', 'rpe'] as const).filter((c) => e.mas || lleno(c))
    return [{ id: 'tipo', ancho: 'minmax(0, 1.4fr)' }, { id: 'dist', ancho: 'minmax(0, 1fr)' }, { id: 'tiempo', ancho: 'minmax(0, 1fr)' }, { id: 'vel', ancho: 'minmax(0, 1fr)' }, { id: 'ritmo', ancho: 'minmax(0, 1fr)' }, ...extra.map((c) => ({ id: c, ancho: 'minmax(0, 0.8fr)' }))]
  }
  const visibles = CAMPOS_NORMALES.filter((c) => e.mas || CAMPOS_MEDIDA[e.measure].includes(c) || lleno(c))
  return [{ id: 'tipo', ancho: 'minmax(0, 1.6fr)' }, ...visibles.map((c) => ({ id: c, ancho: 'minmax(0, 1fr)' }))]
}

const ETIQUETA_COL: Record<Col['id'], string> = { ...CAMPO_LABEL, tipo: 'Tipo', fase: 'Fase', ritmo: 'Ritmo' }

function EjercicioCard({
  e,
  modo,
  primero,
  ultimo,
  intentado,
  problemas,
  onCambia,
  onMover,
  onQuitar
}: {
  e: EjercicioForm
  modo: Modo
  primero: boolean
  ultimo: boolean
  intentado: boolean
  problemas: Problema[]
  onCambia: (fn: (e: EjercicioForm) => EjercicioForm) => void
  onMover: (d: -1 | 1) => void
  onQuitar: () => void
}) {
  const columnas = columnasDe(modo, e)
  const malo = (id: string) => (intentado && problemas.some((p) => p.id === id) ? true : undefined)
  const plantilla = `auto ${columnas.map((c) => c.ancho).join(' ')} auto`
  const cambiaSerie = (key: number, parcial: Partial<SerieForm>) => onCambia((x) => ({ ...x, series: x.series.map((s) => (s.key === key ? { ...s, ...parcial } : s)) }))
  /** En carrera, distancia, tiempo y velocidad se calculan entre sí (dos escritos dan el tercero). */
  const cambiaCampo = (s: SerieForm, c: Campo, valor: string) => {
    if (modo === 'carrera' && (c === 'dist' || c === 'tiempo' || c === 'vel')) {
      const t: TextosCarrera = editarCarrera({ dist: s.dist, tiempo: s.tiempo, vel: s.vel, recientes: s.recientes }, c, valor)
      cambiaSerie(s.key, t)
    } else cambiaSerie(s.key, { [c]: valor })
  }
  const añadirSerie = () =>
    onCambia((x) => {
      const ultima = x.series[x.series.length - 1]
      // La nueva serie parte de la anterior: lo normal es repetir peso y repeticiones (o fase y descanso en natación)
      return { ...x, series: [...x.series, ultima ? { ...ultima, key: nuevaClave() } : serieVacia()] }
    })
  const faltaSerie = intentado && problemas.find((p) => p.id === `e${e.key}`)

  return (
    <article aria-label={e.titulo} className="card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="t-body min-w-0 flex-1 truncate font-semibold" title={e.titulo}>
          {e.titulo}
        </h3>
        {modo === 'natacion' && <Tag tono="info">Natación</Tag>}
        {modo === 'carrera' && <Tag tono="info">Distancia y tiempo</Tag>}
        {e.supersetId && <Tag>Superserie {e.supersetId}</Tag>}
        <Tooltip texto="Subir">
          <IconButton variant="ghost" size="sm" etiqueta={`Subir ${e.titulo}`} icono={<ArrowUp size={16} />} disabled={primero} onClick={() => onMover(-1)} />
        </Tooltip>
        <Tooltip texto="Bajar">
          <IconButton variant="ghost" size="sm" etiqueta={`Bajar ${e.titulo}`} icono={<ArrowDown size={16} />} disabled={ultimo} onClick={() => onMover(1)} />
        </Tooltip>
        <Tooltip texto="Quitar ejercicio">
          <IconButton variant="ghost" size="sm" etiqueta={`Quitar ${e.titulo} de la sesión`} icono={<Trash size={16} />} onClick={onQuitar} />
        </Tooltip>
      </div>

      {e.series.length > 0 && (
        <div className="flex flex-col gap-2 overflow-x-auto pb-1">
          <div className="t-meta grid items-end gap-3" style={{ gridTemplateColumns: plantilla }} aria-hidden>
            <span className="w-6 text-right">#</span>
            {columnas.map((c) => (
              <span key={c.id}>{modo === 'natacion' && c.id === 'dist' ? 'Metros' : ETIQUETA_COL[c.id]}</span>
            ))}
            <span className="w-8" />
          </div>
          {e.series.map((s, i) => {
            const nombre = `serie ${i + 1} de ${e.titulo}`
            const calculado = modo === 'carrera' ? campoCalculado({ dist: s.dist, tiempo: s.tiempo, vel: s.vel, recientes: s.recientes }) : null
            return (
              <div key={s.key} className="grid items-start gap-3" style={{ gridTemplateColumns: plantilla }}>
                <span className="tnum t-label flex h-10 w-6 items-center justify-end">{i + 1}</span>
                {columnas.map((c) => {
                  if (c.id === 'tipo')
                    return (
                      <Select key={c.id} label={`Tipo de ${nombre}`} ocultarEtiqueta value={s.setType} onChange={(ev) => cambiaSerie(s.key, { setType: ev.target.value as SetType })}>
                        {SET_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {SET_TYPE_LABEL[t]}
                          </option>
                        ))}
                      </Select>
                    )
                  if (c.id === 'fase')
                    return (
                      <Select key={c.id} label={`Fase de ${nombre}`} ocultarEtiqueta value={s.fase} onChange={(ev) => cambiaSerie(s.key, { fase: ev.target.value as '' | SwimPhase })}>
                        <option value="">Sin fase</option>
                        {SWIM_PHASES.map((p) => (
                          <option key={p} value={p}>
                            {SWIM_PHASE_LABELS[p]}
                          </option>
                        ))}
                      </Select>
                    )
                  if (c.id === 'ritmo') {
                    // Solo lectura: se calcula con distancia y tiempo
                    const r = setSpeedPace({ distanceKm: leerDistanciaCarrera(s.dist) || null, durationSeconds: leerTiempo(s.tiempo) || null })
                    return (
                      <div key={c.id} className="flex h-10 items-center">
                        <output className="tnum t-label text-ink-2" aria-label={`Ritmo de ${nombre}`}>
                          {formatPace(r.paceSecondsPerKm) || '—'}
                        </output>
                      </div>
                    )
                  }
                  const esCalculado = calculado === c.id
                  const numerico = c.id === 'peso' || c.id === 'reps' || c.id === 'rpe' || c.id === 'descanso' || c.id === 'vel'
                  return (
                    <TextField
                      key={c.id}
                      label={`${modo === 'natacion' && c.id === 'dist' ? 'Metros' : CAMPO_LABEL[c.id]} de ${nombre}`}
                      ocultarEtiqueta
                      inputMode={numerico && c.id !== 'vel' ? (c.id === 'peso' ? 'decimal' : 'numeric') : c.id === 'vel' ? 'decimal' : 'text'}
                      autoComplete="off"
                      className={esCalculado ? '[&_input]:tabular-nums [&_input]:italic' : '[&_input]:tabular-nums'}
                      placeholder={c.id === 'tiempo' ? 'mm:ss' : c.id === 'dist' ? (modo === 'carrera' ? 'km' : modo === 'natacion' ? 'm' : 'm o km') : c.id === 'notas' ? '75 normal + 25 rápido' : ''}
                      unidad={c.id === 'peso' ? 'kg' : c.id === 'descanso' ? 's' : c.id === 'vel' ? 'km/h' : undefined}
                      ayuda={esCalculado ? 'Calculado' : undefined}
                      value={s[c.id]}
                      aria-invalid={malo(`s${s.key}-${c.id}`)}
                      onChange={(ev) => cambiaCampo(s, c.id as Campo, ev.target.value)}
                    />
                  )
                })}
                <Tooltip texto="Quitar serie">
                  <IconButton variant="ghost" size="sm" className="mt-1" etiqueta={`Quitar ${nombre}`} icono={<Trash size={16} />} disabled={e.series.length === 1} onClick={() => onCambia((x) => ({ ...x, series: x.series.filter((y) => y.key !== s.key) }))} />
                </Tooltip>
              </div>
            )
          })}
        </div>
      )}
      {faltaSerie && <p className="field-error">{faltaSerie.texto}</p>}

      {modo === 'natacion' && <Repeticiones onCrear={(filas) => onCambia((x) => ({ ...x, series: [...(x.series.every(vacia) ? [] : x.series), ...filas] }))} />}

      {e.mas && <TextField className="mt-4" label="Notas del ejercicio (opcional)" value={e.notas} onChange={(ev) => onCambia((x) => ({ ...x, notas: ev.target.value }))} autoComplete="off" />}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" icon={<Plus size={14} weight="bold" aria-hidden />} onClick={añadirSerie}>
          {modo === 'natacion' ? 'Añadir fila' : 'Añadir serie'}
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={e.mas} onClick={() => onCambia((x) => ({ ...x, mas: !x.mas }))}>
          {e.mas ? 'Menos campos' : 'Más campos'}
        </Button>
        {!e.mas && <span className="t-meta">{modo === 'natacion' ? 'Peso, repeticiones, tiempo, RPE y notas del ejercicio.' : modo === 'carrera' ? 'Peso, repeticiones, RPE y notas.' : 'Distancia, tiempo, RPE y notas.'}</span>}
      </div>
    </article>
  )
}

/** Una fila sin ningún dato (la que trae un ejercicio recién añadido): al crear repeticiones se sustituye. */
const vacia = (s: SerieForm) => s.dist.trim() === '' && s.descanso.trim() === '' && s.notas.trim() === '' && s.reps.trim() === '' && s.fase === ''

/** Campo rápido de natación: «3 × 400 m» crea tres filas con sus metros, la fase y el descanso que se elijan. */
function Repeticiones({ onCrear }: { onCrear: (filas: SerieForm[]) => void }) {
  const [texto, setTexto] = useState('')
  const [fase, setFase] = useState<'' | SwimPhase>('')
  const [descanso, setDescanso] = useState('')
  const [error, setError] = useState<string | null>(null)
  const crear = () => {
    const r = expandRepeats(texto)
    const seg = leerEntero(descanso)
    if (!r) return setError('Escríbelo como 3 × 400 m, 4x50 o solo 200.')
    if (Number.isNaN(seg)) return setError('El descanso son segundos enteros, por ejemplo 30.')
    setError(null)
    onCrear(Array.from({ length: r.repeats }, () => ({ ...serieVacia(), dist: textoDistanciaExacta(r.distanceKm), fase, descanso: seg === null ? '' : String(seg) })))
    setTexto('')
  }
  return (
    <div className="mt-4 r-control border border-dashed border-line-strong p-3" role="group" aria-label="Crear repeticiones de golpe">
      <div className="flex flex-wrap items-start gap-3">
        <TextField
          className="w-40"
          label="Repeticiones"
          tamano="sm"
          value={texto}
          onChange={(ev) => (setTexto(ev.target.value), setError(null))}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') (ev.preventDefault(), crear())
          }}
          placeholder="3 × 400 m"
          autoComplete="off"
          error={error ?? undefined}
        />
        <Select className="w-44" label="Fase" tamano="sm" value={fase} onChange={(ev) => setFase(ev.target.value as '' | SwimPhase)}>
          <option value="">Sin fase</option>
          {SWIM_PHASES.map((p) => (
            <option key={p} value={p}>
              {SWIM_PHASE_LABELS[p]}
            </option>
          ))}
        </Select>
        <TextField className="w-32" label="Descanso (s)" tamano="sm" inputMode="numeric" value={descanso} onChange={(ev) => setDescanso(ev.target.value)} placeholder="30" autoComplete="off" />
        <Button size="sm" className="mt-6" icon={<Plus size={14} weight="bold" aria-hidden />} disabled={texto.trim() === ''} onClick={crear}>
          Crear filas
        </Button>
      </div>
      <p className="t-meta mt-2">Crea una fila por repetición. Después puedes cambiar la fase, el descanso y las notas de cada una (por ejemplo «75 normal + 25 rápido»).</p>
    </div>
  )
}
