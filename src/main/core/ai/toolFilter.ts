// Herramientas por módulo (F7): qué herramientas se envían al modelo en cada pregunta.
//
// Con todas las herramientas, solo sus descripciones ocupan miles de tokens y un modelo local tarda
// más en leerlas y elige peor. Esta función pura mira la pregunta (y, si no dice nada, las
// herramientas que se usaron antes en la conversación) y decide:
// - palabras de Finanzas y ninguna de Entreno → las de `finanzas`;
// - palabras de Entreno y ninguna de Finanzas → las de `entreno`;
// - palabras de recordatorios y ninguna de los módulos → solo las del núcleo;
// - de los dos, o de ninguno y sin pistas en la conversación → todas (en caso de duda, todas).
// Si la pregunta no pide ningún cambio, tampoco van las herramientas de acción (`wantsChange`): ocupan
// más de la mitad del sitio, que hace falta para los datos.
// Las del núcleo (`core_*`: métricas, gráficos y recordatorios) van siempre.
import type { AiToolOwner } from '@shared/core/ai-types'

export type ToolScope = 'finanzas' | 'entreno' | 'core' | 'all'

/**
 * Raíces de palabras (sin tildes, en minúsculas). Se buscan al principio de una palabra: «gast»
 * encuentra «gasto», «gastos» y «gasté». Con `$` al final, solo la palabra entera («toca$» no
 * encuentra «tocar»). Las palabras que valen para los dos módulos («objetivo», «semana», «mes»,
 * «plan», «categoría») no están: no deciden nada.
 */
const FINANZAS_STEMS = [
  'gast',
  'ingres',
  'cuenta$',
  'cuentas$',
  'saldo',
  'movimiento',
  'presupuest',
  'ahorr',
  'patrimonio',
  'inversi',
  'invert',
  'dinero',
  'euro$',
  'euros$',
  'nomina',
  'sueldo',
  'salario',
  'paga',
  'pago',
  'pagu',
  'pague',
  'compra',
  'compre',
  'compro$',
  'cuesta',
  'cuesto',
  'coste',
  'costo',
  'costar',
  'costaria',
  'cuota',
  'tarifa',
  'mensualidad',
  'abono',
  'matricula',
  'caro$',
  'cara$',
  'caros$',
  'barat',
  'factura',
  'suscripci',
  'recurrente',
  'tarjeta',
  'banco',
  'bancari',
  'transferenc',
  'deuda',
  'hipoteca',
  'prestamo',
  'impuesto',
  'hacienda',
  'liquidez',
  'efectivo',
  'cobr',
  'reembols',
  'precio',
  'alquiler',
  'comerci',
  'tienda',
  'super$',
  'supers$',
  'mercadona',
  'carrefour',
  'lidl',
  'aldi$',
  'amazon',
  'gasolin',
  'finanz',
  'recibo',
  'ocio',
  'supermercado',
  'restaurante'
]

const ENTRENO_STEMS = [
  'entren',
  'sesion',
  'gimnasio',
  'gym$',
  'rutina',
  'ejercicio',
  'serie$',
  'series$',
  'reps$',
  'repeticion',
  'press',
  'sentadilla',
  'peso muerto',
  'dominada',
  'remo$',
  'record$',
  'records$',
  'e1rm',
  'volumen',
  'natacion',
  'nadar',
  'nade$',
  'nado$',
  'piscina',
  'crol',
  'braza',
  'correr',
  'corri$',
  'corrido',
  'carrera',
  'running',
  'hyrox',
  'muscul',
  'pecho',
  'espalda',
  'pierna',
  'biceps',
  'triceps',
  'hombro',
  'gluteo',
  'abdomin',
  'cardio',
  'bici',
  'hevy',
  'kilos',
  'ritmo',
  'adherencia',
  'fuerza',
  'estancad',
  'descanso',
  'toca$',
  'tocan$'
]

/** Recordatorios de Telegram: su herramienta es del núcleo. */
const RECORDATORIOS_STEMS = ['recordatorio', 'telegram', 'bot$', 'aviso$', 'avisos$']
const RECORDATORIOS_TOOL = 'core_recordatorios'

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const stemRe = (s: string) => (s.endsWith('$') ? `${escapeRe(s.slice(0, -1))}(?![a-z0-9])` : escapeRe(s))
const stemsRe = (stems: string[]) => new RegExp(`(?:^|[^a-z0-9])(?:${stems.map(stemRe).join('|')})`)
const FINANZAS_RE = stemsRe(FINANZAS_STEMS)
const ENTRENO_RE = stemsRe(ENTRENO_STEMS)
const RECORDATORIOS_RE = stemsRe(RECORDATORIOS_STEMS)

/** Dueño de una herramienta por su prefijo (`finanzas_…`), o `null` si no es de nadie conocido. */
export function toolOwner(name: string): AiToolOwner | null {
  const p = name.split('_', 1)[0]
  return p === 'core' || p === 'finanzas' || p === 'entreno' ? p : null
}

/** Módulos que menciona un texto. Un «€» también cuenta como Finanzas. */
export function mentionedModules(text: string): { finanzas: boolean; entreno: boolean } {
  const t = norm(text)
  return { finanzas: FINANZAS_RE.test(t) || text.includes('€'), entreno: ENTRENO_RE.test(t) }
}

/**
 * Qué herramientas enviar. `text` es la pregunta (con el contexto de sugerencias, si lo hay);
 * `recentTools`, los nombres de las herramientas usadas en los últimos turnos de la conversación.
 */
export function classifyQuestion(text: string, recentTools: readonly string[] = []): ToolScope {
  const m = mentionedModules(text)
  if (m.finanzas && !m.entreno) return 'finanzas'
  if (m.entreno && !m.finanzas) return 'entreno'
  if (m.finanzas && m.entreno) return 'all'
  // Con menos herramientas queda sitio en la ventana para el resultado entero.
  if (RECORDATORIOS_RE.test(norm(text))) return 'core'
  if (recentTools.length > 0 && recentTools.every((n) => n === RECORDATORIOS_TOOL)) return 'core'
  const owners = new Set<'finanzas' | 'entreno'>()
  for (const name of recentTools) {
    const o = toolOwner(name)
    if (o === 'finanzas' || o === 'entreno') owners.add(o)
  }
  return owners.size === 1 ? [...owners][0] : 'all'
}

/** Raíces de verbos que piden un cambio. Amplias a propósito: en caso de duda, van las de acción. */
const CHANGE_STEMS = [
  'apunt', 'anot', 'anad', 'agreg', 'registr', 'crea', 'cree', 'haz', 'hag', 'guard', 'pon$', 'ponme', 'ponlo', 'ponla', 'poner', 'ponga', 'met$', 'mete', 'mueve', 'muev', 'mover',
  'pasa$', 'pasalo', 'pasala', 'pasar', 'cambi', 'edit', 'modific', 'corrig', 'correg', 'arregl', 'actualiz', 'borr', 'elimin', 'quit', 'anul', 'cancel', 'marca', 'categoriz',
  'recategoriz', 'clasific', 'reclasific', 'fij', 'ajust', 'sub', 'baj', 'aument', 'reduc', 'planific', 'program', 'organiz', 'prepar', 'propon', 'renombr', 'sustituy', 'reemplaz',
  'establec', 'aplaz', 'pospon', 'adelant', 'retras', 'asign', 'reserv', 'quiero', 'necesito', 'dibuj', 'grafic', 'pint', 'he pagado', 'he comprado', 'he cobrado', 'he entrenado', 'he hecho'
]
const CHANGE_RE = stemsRe(CHANGE_STEMS)

/** Empieza como una consulta («cuánto…», «dime…»). */
const QUERY_START_RE = /^[^a-z0-9]*(?:(?:y|oye|hola|pues|entonces)[ ,]+)*(?:a |en |de |con |por |desde |para )?(?:cuant[oa]s?|que|como|cual(?:es)?|cuando|donde|quien|dime|busca|muestra|muestrame|ensename|ver|lista|resume|resumeme|explica|explicame|cuentame|compara|revisa)(?![a-z0-9])/

/** ¿Puede estar pidiendo un cambio? Solo se descarta si es claramente una consulta: decide si van las herramientas de acción. */
export function wantsChange(text: string): boolean {
  const t = norm(text)
  // «Sí», «vale, adelante»… confirman algo que el asistente acaba de ofrecer.
  if (!t.includes('?') && !QUERY_START_RE.test(t)) return true
  return CHANGE_RE.test(t) || /^[^a-z0-9]*(si|vale|ok|venga|adelante|dale|perfecto|claro|de acuerdo|hecho)(?![a-z0-9])/.test(t)
}

const ORDER =
  '(?:apunta|anota|anade|agrega|registra|crea|mueve|pasa|cambia|edita|modifica|corrige|borra|elimina|quita|anula|marca|categoriza|recategoriza|clasifica|fija|sube|baja|planifica|programa|renombra)(?:me|lo|la|los|las|melo|mela)?'
const ORDER_RE = new RegExp(`^(?:oye |vale |ok |por favor |y )*${ORDER}(?![a-z0-9])`)

/** Es claramente una orden («Mueve la sesión…»): la respuesta tiene que traer una propuesta. */
export function ordersChange(text: string): boolean {
  // Con interrogación es una pregunta («¿Sube mi volumen?»); «marca personal» es un nombre.
  if (/[¿?]/.test(text) || /^\W*marca (personal|en|de)\b/.test(norm(text))) return false
  return ORDER_RE.test(norm(text).replace(/[¿¡,.:;]/g, ' ').replace(/\s+/g, ' ').trim())
}

const QUESTION_RE = /(?:^|\s)(?:cuant[oa]s?|que|como|cual(?:es)?|cuando|donde)\s/

/**
 * Pregunta con una parte de cada módulo («¿Cuánto gasto en el gimnasio y cuántas veces voy?», «¿cómo
 * voy con el dinero y con el entreno?»). «¿Cuánto gasto en el gimnasio?» nombra los dos, pero es una.
 */
export function asksBothModules(text: string): boolean {
  const all = mentionedModules(text)
  if (!all.finanzas || !all.entreno) return false
  const parts = norm(text).split(/\s(?:y|e|ademas)\s|[,;?.]/).filter((p) => p.trim())
  if (parts.length < 2) return false
  const ms = parts.map(mentionedModules)
  if (ms.some((m) => m.finanzas && !m.entreno) && ms.some((m) => m.entreno && !m.finanzas)) return true
  return parts.filter((p) => QUESTION_RE.test(` ${p.replace(/[¿¡]/g, '')} `)).length >= 2
}

/** Herramientas de un alcance: las del módulo y las del núcleo (`core`: solo estas; `all`: todas). */
export function toolsForScope<T extends { name: string }>(tools: readonly T[], scope: ToolScope): T[] {
  if (scope === 'all') return [...tools]
  return tools.filter((t) => {
    const o = toolOwner(t.name)
    return o === 'core' || o === scope
  })
}
