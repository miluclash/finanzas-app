// Ollama falso para la prueba de extremo a extremo (F7). Solo escucha en 127.0.0.1 y no usa ningún modelo:
// responde con un guion fijo, así la prueba no depende de Ollama ni de la GPU.
//
// Imita lo que usa el proveedor real (src/main/core/ai/ollama.ts):
//   GET  /api/tags  modelos «descargados»
//   GET  /api/ps    modelos «cargados» (vacío: parece un arranque en frío)
//   POST /api/chat  respuesta en NDJSON: trozos de `thinking`, de `content` y, a veces, `tool_calls`; última línea con `done: true`
//
// Guion (por la última pregunta de Michael; solo llama a una herramienta si la petición la trae, o sea, si el
// filtro por módulo la ha dejado pasar):
//   «crea un objetivo de ahorro llamado X de N euros»  -> finanzas_objetivo_guardar {nombre: X, objetivo: N}
//   «recategoriza los de X a Y»                        -> finanzas_movimientos_recategorizar {texto: X, categoriaNueva: Y}
//   «gast…» / «resumen»                                -> finanzas_resumen_mes {}
//   «semana» / «entren…»                               -> entreno_semana {}
//   cualquier otra cosa                                -> solo texto
// Tras el resultado de una herramienta (último mensaje con role «tool») responde con texto y no vuelve a llamar.
//
// Uso suelto:   node scripts/ollama-falso.mjs [puerto]        (por defecto 11499)
// Desde código: const f = await iniciarOllamaFalso({ puerto: 0 }); f.url; f.peticiones; await f.cerrar()
import http from 'node:http'
import { pathToFileURL } from 'node:url'

export const MODELO_FALSO = 'qwen3:8b'

/** Decide la respuesta a una petición de /api/chat: { thinking, texto, llamada? }. */
export function guion(mensajes, herramientas) {
  const ultimo = mensajes.at(-1)
  if (ultimo?.role === 'tool') {
    const nombre = ultimo.tool_name ?? 'la herramienta'
    return {
      thinking: ['Tengo el resultado de ', `${nombre}. `, 'Lo resumo.'],
      texto: ['Hecho. ', `He usado ${nombre}. `, 'Si hay algo que cambiar, te lo propongo abajo para que lo confirmes.']
    }
  }
  const pregunta = [...mensajes].reverse().find((m) => m.role === 'user')?.content ?? ''
  const q = String(pregunta)
  const tiene = (n) => herramientas.includes(n)
  const llamar = (name, args, texto) => ({ thinking: ['Voy a ', 'usar una herramienta.'], texto, llamada: { name, arguments: args } })

  let m = /crea\w*\s+un\s+objetivo.*?llamado\s+(.+?)(?:\s+de\s+(\d+(?:[.,]\d+)?)\s*(?:€|euros?))?\s*$/i.exec(q)
  if (m && tiene('finanzas_objetivo_guardar')) {
    const args = { nombre: m[1].trim() }
    if (m[2]) args.objetivo = Number(m[2].replace(',', '.'))
    return llamar('finanzas_objetivo_guardar', args, [])
  }
  m = /recategoriza\w*\s+(?:los\s+|las\s+)?(?:de\s+)?(.+?)\s+(?:a|en)\s+(.+?)\s*$/i.exec(q)
  if (m && tiene('finanzas_movimientos_recategorizar')) return llamar('finanzas_movimientos_recategorizar', { texto: m[1].trim(), categoriaNueva: m[2].trim() }, [])
  if (/gast|resumen/i.test(q) && tiene('finanzas_resumen_mes')) return llamar('finanzas_resumen_mes', {}, [])
  if (/semana|entren/i.test(q) && tiene('entreno_semana')) return llamar('entreno_semana', {}, [])
  return { thinking: ['Es una charla, ', 'no hace falta ninguna herramienta.'], texto: ['Soy el Ollama falso de la prueba. ', 'Pregúntame por gastos, la semana de entreno o pídeme crear un objetivo.'] }
}

const linea = (o) => JSON.stringify(o) + '\n'
const espera = (ms) => new Promise((r) => setTimeout(r, ms))

async function responderChat(req, res, peticiones) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'cuerpo no válido' }))
    return
  }
  const herramientas = (body.tools ?? []).map((t) => t.function?.name).filter(Boolean)
  peticiones.push({ model: body.model, think: body.think, keep_alive: body.keep_alive, num_ctx: body.options?.num_ctx, herramientas, mensajes: body.messages ?? [] })
  if (body.model !== MODELO_FALSO) {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: `model '${body.model}' not found` }))
    return
  }
  const r = guion(body.messages ?? [], herramientas)
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
  const base = { model: body.model, created_at: new Date().toISOString() }
  // El razonamiento solo se envía si la petición lo pide (think: true), como hace el Ollama de verdad
  if (body.think === true) for (const t of r.thinking) (res.write(linea({ ...base, message: { role: 'assistant', content: '', thinking: t }, done: false })), await espera(5))
  for (const t of r.texto) (res.write(linea({ ...base, message: { role: 'assistant', content: t }, done: false })), await espera(5))
  if (r.llamada) res.write(linea({ ...base, message: { role: 'assistant', content: '', tool_calls: [{ function: { name: r.llamada.name, arguments: r.llamada.arguments } }] }, done: false }))
  res.end(linea({ ...base, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', load_duration: 12_000_000, prompt_eval_count: 100, eval_count: 20 }))
}

/** Arranca el servidor. `puerto: 0` (por defecto) elige uno libre. Devuelve la URL, las peticiones recibidas y `cerrar()`. */
export async function iniciarOllamaFalso({ puerto = 0 } = {}) {
  const peticiones = []
  const server = http.createServer((req, res) => {
    const ruta = (req.url ?? '').split('?')[0]
    if (req.method === 'GET' && ruta === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ models: [{ name: MODELO_FALSO, model: MODELO_FALSO, size: 5_000_000_000 }] }))
    } else if (req.method === 'GET' && ruta === '/api/ps') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ models: [] }))
    } else if (req.method === 'POST' && ruta === '/api/chat') {
      responderChat(req, res, peticiones).catch(() => res.destroy())
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'no existe' }))
    }
  })
  await new Promise((ok, fallo) => (server.once('error', fallo), server.listen(puerto, '127.0.0.1', ok)))
  const p = server.address().port
  return {
    url: `http://127.0.0.1:${p}`,
    puerto: p,
    peticiones,
    cerrar: () => new Promise((ok) => (server.closeAllConnections?.(), server.close(() => ok())))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f = await iniciarOllamaFalso({ puerto: Number(process.argv[2] ?? 11499) })
  console.log(`Ollama falso en ${f.url} (modelo ${MODELO_FALSO}). Ctrl+C para parar.`)
}
