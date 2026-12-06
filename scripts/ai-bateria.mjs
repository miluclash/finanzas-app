// Batería de preguntas para el asistente local contra el Ollama de verdad (F7).
//
// Sirve para saber si el modelo elige bien las herramientas y cuánto tarda, con el modelo y los
// ajustes que haya en Ajustes › Asistente. No es un test: no se lanza en `npm test` ni en CI.
//
// Cómo funciona: abre la app compilada (`out/`) con Electron y `playwright-core`, como `scripts/e2e.mjs`,
// sobre la carpeta de datos de prueba de FINANZAS_DATA_DIR (obligatoria). Desde la ventana usa el mismo
// puente que la interfaz (`window.finanzas.call('core:ai.send')` y los eventos `ai:event`), así pasa por
// el orquestador de verdad: filtro de herramientas por módulo, límite de contexto, fechas relativas y el
// proveedor Ollama. De los eventos saca qué herramientas eligió, cuánto tardó el primer trozo y el total.
// Las propuestas de cambio se quedan pendientes: NUNCA se confirman.
//
// Uso:
//   npm run build
//   FINANZAS_DATA_DIR=<carpeta de datos de prueba> npm run ai:bateria [-- --solo 1,5,11] [--espera 300] [--modelo qwen3.5:9b]
// `--modelo` cambia el modelo en los ajustes de esa base de prueba (para comparar modelos).
// El informe (Markdown y JSON) se guarda en <FINANZAS_DATA_DIR>/ai-bateria/ y se resume por pantalla.
import { _electron as electron } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { exigirDatosDePrueba } from './datos-prueba.mjs'

exigirDatosDePrueba('ai:bateria')
const require = createRequire(import.meta.url)
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// ---------------------------------------------------------------------------------------------------
// Preguntas. `espera`: grupos de herramientas válidas; acierta si usa al menos una de CADA grupo.
// ---------------------------------------------------------------------------------------------------
const F_GASTO = ['finanzas_resumen_mes', 'core_metrica_calcular', 'finanzas_movimientos_buscar']
const E_SEMANA = ['entreno_semana', 'entreno_resumen', 'entreno_dia', 'entreno_sesiones_buscar']
const PREGUNTAS = [
  // Finanzas
  { modulo: 'Finanzas', texto: '¿Cuánto he gastado este mes?', espera: [F_GASTO] },
  { modulo: 'Finanzas', texto: '¿En qué categoría gasto más este mes?', espera: [['finanzas_resumen_mes', 'core_metrica_calcular']] },
  { modulo: 'Finanzas', texto: '¿Cómo voy con los presupuestos?', espera: [['finanzas_presupuestos']] },
  { modulo: 'Finanzas', texto: '¿Qué saldo tengo en cada cuenta?', espera: [['finanzas_cuentas', 'finanzas_patrimonio']] },
  { modulo: 'Finanzas', texto: 'Busca mis compras en Mercadona de este mes', espera: [['finanzas_movimientos_buscar']] },
  { modulo: 'Finanzas', texto: '¿Tengo algún aviso pendiente en finanzas?', espera: [['finanzas_alertas']] },
  { modulo: 'Finanzas', texto: '¿Cómo van mis objetivos de ahorro?', espera: [['finanzas_objetivos']] },
  { modulo: 'Finanzas', texto: 'Apunta un gasto de 3,50 € en un café hoy', espera: [['finanzas_movimiento_crear']], accion: true },
  { modulo: 'Finanzas', texto: '¿Gasté más el mes pasado que este?', espera: [F_GASTO] },
  { modulo: 'Finanzas', texto: '¿Cómo ha evolucionado mi patrimonio este año?', espera: [['finanzas_patrimonio', 'core_metrica_calcular']] },
  // Entreno
  { modulo: 'Entreno', texto: '¿Qué entreno me toca hoy?', espera: [['entreno_dia', 'entreno_proxima_sesion', 'entreno_semana']] },
  { modulo: 'Entreno', texto: '¿Qué tengo planificado esta semana?', espera: [['entreno_semana']] },
  { modulo: 'Entreno', texto: '¿Cuál es mi récord en press banca?', espera: [['entreno_records']] },
  { modulo: 'Entreno', texto: '¿Cuántas sesiones hice la semana pasada?', espera: [E_SEMANA] },
  { modulo: 'Entreno', texto: '¿Cómo voy con mis objetivos de entreno?', espera: [['entreno_objetivos']] },
  { modulo: 'Entreno', texto: 'Mueve la sesión de mañana al sábado', espera: [['entreno_semana_mover']], accion: true },
  { modulo: 'Entreno', texto: '¿Qué hice el lunes?', espera: [['entreno_dia', 'entreno_sesiones_buscar', 'entreno_semana']] },
  { modulo: 'Entreno', texto: 'Hazme la revisión de la semana de entreno', espera: [['entreno_revision_semanal']] },
  // Mixtas
  { modulo: 'Mixta', texto: '¿Cuánto me gasto al mes en el gimnasio y cuántas veces voy?', espera: [F_GASTO, [...E_SEMANA, 'core_metrica_calcular']] },
  { modulo: 'Mixta', texto: 'Hazme un gráfico de mis gastos por mes de este año', espera: [['core_grafico_crear']], accion: true },
  { modulo: 'Mixta', texto: '¿Cómo voy esta semana con el dinero y con el entreno?', espera: [['finanzas_resumen_mes', 'finanzas_alertas', 'finanzas_presupuestos', 'core_metrica_calcular'], E_SEMANA] },
  // Al final para no cambiar los números de --solo de las anteriores
  { modulo: 'Entreno', texto: '¿Qué entreno me toca mañana?', espera: [['entreno_dia', 'entreno_proxima_sesion', 'entreno_semana']] }
]

// ---------------------------------------------------------------------------------------------------
// Argumentos y comprobaciones previas
// ---------------------------------------------------------------------------------------------------
function arg(nombre) {
  const i = process.argv.indexOf(`--${nombre}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const solo = arg('solo')
  ?.split(',')
  .map((x) => Number(x.trim()))
  .filter((n) => Number.isInteger(n) && n >= 1 && n <= PREGUNTAS.length)
const esperaSeg = Number(arg('espera') ?? 300)
const elegidas = PREGUNTAS.map((p, i) => ({ ...p, n: i + 1 })).filter((p) => !solo?.length || solo.includes(p.n))

const principal = path.join(RAIZ, 'out', 'main', 'index.js')
if (!fs.existsSync(principal)) {
  console.error('ai:bateria: no encuentro la app compilada (out/main/index.js). Ejecuta antes «npm run build».')
  process.exit(1)
}
/** Fecha de modificación más reciente de una carpeta (recursivo). */
function masReciente(dir) {
  let max = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    max = Math.max(max, e.isDirectory() ? masReciente(p) : fs.statSync(p).mtimeMs)
  }
  return max
}
if (masReciente(path.join(RAIZ, 'src')) > fs.statSync(principal).mtimeMs)
  console.warn('Aviso: hay cambios en src/ posteriores a la compilación. Si quieres probarlos, ejecuta antes «npm run build».\n')

// ---------------------------------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------------------------------
const seg = (ms) => (ms == null ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`)
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', RAIZ], env: { ...process.env } })
let codigo = 0
try {
  const win = await app.firstWindow()
  await win.waitForFunction(() => !!window.finanzas, null, { timeout: 60_000 })
  // Espera a que la base esté abierta (antes, los métodos responden «La base de datos aún no está lista»)
  await win.waitForFunction(async () => (await window.finanzas.call('app.info', [])).ok, null, { timeout: 120_000, polling: 500 })
  const llamar = (metodo, ...args) => win.evaluate(([m, a]) => window.finanzas.call(m, a), [metodo, args])

  // `--modelo <nombre>`: cambia el modelo en los ajustes de la base de PRUEBA antes de empezar (para comparar modelos)
  const modelo = arg('modelo')
  if (modelo) {
    const r = await llamar('core:ai.settings.save', { model: modelo })
    if (!r.ok) throw new Error(`No se ha podido elegir el modelo «${modelo}»: ${r.error}`)
  }
  const estado = await llamar('core:ai.status')
  if (!estado.ok) throw new Error(`No se ha podido consultar el asistente: ${estado.error}`)
  const st = estado.data
  console.log(`Modelo: ${st.settings.model} · razonamiento ${st.settings.think ? 'activado' : 'apagado'} · mantener cargado ${st.settings.keepAlive} · ${st.settings.baseUrl}`)
  if (st.state !== 'ready') {
    console.error(`\nEl asistente no está listo (${st.state}): ${st.message}`)
    console.error('La batería necesita Ollama en marcha y el modelo descargado. No se ha lanzado ninguna pregunta.')
    codigo = 2
  } else {
    const resultados = []
    console.log(`Lanzando ${elegidas.length} preguntas (espera máxima ${esperaSeg} s cada una). Las propuestas de cambio NO se confirman.\n`)
    for (const p of elegidas) {
      const r = await win.evaluate(
        ({ texto, esperaMs }) =>
          new Promise((resolve) => {
            const eventos = []
            const t0 = performance.now()
            let runId = null
            let fin = false
            const terminar = (extra) => {
              if (fin) return
              fin = true
              baja()
              clearTimeout(reloj)
              resolve({ runId, eventos: eventos.filter((e) => e.runId === runId), ms: performance.now() - t0, ...extra })
            }
            const baja = window.finanzas.onAiEvent((e) => {
              eventos.push({ ...e, t: performance.now() - t0 })
              if (runId && e.runId === runId && (e.type === 'done' || e.type === 'error')) terminar({})
            })
            const reloj = setTimeout(() => {
              if (runId) window.finanzas.call('core:ai.cancel', [runId])
              terminar({ agotado: true })
            }, esperaMs)
            window.finanzas.call('core:ai.send', [{ threadId: null, text: texto }]).then((res) => {
              if (!res.ok) return terminar({ fallo: res.error })
              runId = res.data.runId
              if (eventos.some((e) => e.runId === runId && (e.type === 'done' || e.type === 'error'))) terminar({})
            })
          }),
        { texto: p.texto, esperaMs: esperaSeg * 1000 }
      )
      const herramientas = r.eventos.filter((e) => e.type === 'tool' && e.state === 'start').map((e) => e.name)
      const fallidas = r.eventos.filter((e) => e.type === 'tool' && e.state === 'end' && e.ok === false).map((e) => `${e.name}: ${e.summary ?? ''}`)
      const acierto = p.espera.every((grupo) => grupo.some((h) => herramientas.includes(h)))
      const primeraCarga = r.eventos.find((e) => e.type === 'loading' && e.state === 'end')
      const frio = r.eventos.find((e) => e.type === 'loading' && e.state === 'start')?.coldStart === true
      const error = r.fallo ?? r.eventos.find((e) => e.type === 'error')?.message ?? (r.agotado ? `Sin respuesta en ${esperaSeg} s` : null)
      const mensajes = r.eventos.filter((e) => e.type === 'message').map((e) => e.message)
      const respuesta = mensajes.at(-1)?.content ?? ''
      const propuestas = mensajes.flatMap((m) => m.proposals ?? []).map((x) => x.title)
      const fila = {
        n: p.n,
        modulo: p.modulo,
        pregunta: p.texto,
        esperadas: p.espera.map((g) => g.join(' | ')),
        herramientas,
        acierto,
        primeraHerramienta: herramientas[0] ?? null,
        pasos: Math.max(0, ...r.eventos.filter((e) => e.type === 'tool').map((e) => e.step ?? 0)),
        msTotal: Math.round(r.ms),
        msPrimerTrozo: primeraCarga ? Math.round(primeraCarga.t) : null,
        arranqueEnFrio: frio,
        fallidas,
        propuestas,
        error,
        respuesta: respuesta.slice(0, 400)
      }
      resultados.push(fila)
      console.log(
        `${String(p.n).padStart(2)}. ${acierto ? 'ACIERTO' : 'FALLO  '} ${seg(fila.msTotal).padStart(8)}${frio ? ' (en frío)' : ''}  ${p.texto}\n` +
          `    usó: ${herramientas.join(', ') || '(ninguna)'}${acierto ? '' : `  ·  esperaba: ${fila.esperadas.join(' y ')}`}${error ? `  ·  error: ${error}` : ''}`
      )
    }

    // Resumen
    const aciertos = resultados.filter((x) => x.acierto).length
    const tiempos = resultados.map((x) => x.msTotal).sort((a, b) => a - b)
    const mediana = (xs) => (xs.length ? xs[Math.floor((xs.length - 1) / 2)] : null)
    const primeros = resultados.map((x) => x.msPrimerTrozo).filter((x) => x != null).sort((a, b) => a - b)
    const porModulo = Object.entries(Object.groupBy(resultados, (x) => x.modulo)).map(([m, xs]) => `${m} ${xs.filter((x) => x.acierto).length}/${xs.length}`)
    const resumen = `Aciertos: ${aciertos}/${resultados.length} (${porModulo.join(', ')}). Tiempo total: mediana ${seg(mediana(tiempos))}, máximo ${seg(tiempos.at(-1))}. Primer trozo: mediana ${seg(mediana(primeros))}. Errores: ${resultados.filter((x) => x.error).length}.`
    console.log(`\n${resumen}`)

    // Informe en la carpeta de datos de prueba
    const dir = path.join(process.env.FINANZAS_DATA_DIR, 'ai-bateria')
    fs.mkdirSync(dir, { recursive: true })
    const sello = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const celda = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ')
    const md = [
      `# Batería del asistente · ${new Date().toLocaleString('es-ES')}`,
      '',
      `Modelo **${st.settings.model}** · razonamiento ${st.settings.think ? 'activado' : 'apagado'} · mantener cargado ${st.settings.keepAlive}.`,
      '',
      resumen,
      '',
      '| # | Módulo | Pregunta | Acierto | Usó | Esperaba | Total | Primer trozo | Notas |',
      '|---|---|---|---|---|---|---|---|---|',
      ...resultados.map(
        (x) =>
          `| ${x.n} | ${x.modulo} | ${celda(x.pregunta)} | ${x.acierto ? 'sí' : 'no'} | ${celda(x.herramientas.join(', ') || '(ninguna)')} | ${celda(x.esperadas.join(' y '))} | ${seg(x.msTotal)} | ${seg(x.msPrimerTrozo)}${x.arranqueEnFrio ? ' (en frío)' : ''} | ${celda([x.error, x.fallidas.length ? `fallaron: ${x.fallidas.join('; ')}` : '', x.propuestas.length ? `propuestas sin confirmar: ${x.propuestas.join('; ')}` : ''].filter(Boolean).join(' · '))} |`
      ),
      '',
      '## Respuestas',
      '',
      ...resultados.flatMap((x) => [`**${x.n}. ${x.pregunta}**`, '', x.respuesta ? `> ${x.respuesta.replace(/\n+/g, '\n> ')}` : '_(sin texto)_', ''])
    ].join('\n')
    const base = path.join(dir, `informe-${sello}`)
    fs.writeFileSync(`${base}.md`, md)
    fs.writeFileSync(`${base}.json`, JSON.stringify({ fecha: new Date().toISOString(), ajustes: st.settings, resumen, resultados }, null, 2))
    console.log(`Informe: ${base}.md (y .json)`)
  }
} catch (e) {
  console.error(`ai:bateria: ${e instanceof Error ? e.message : e}`)
  codigo = 1
} finally {
  await app.close().catch(() => undefined)
}
process.exit(codigo)
