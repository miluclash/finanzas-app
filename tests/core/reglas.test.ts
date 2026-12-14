// Reglas de arquitectura (CLAUDE.md, reglas 3, 6, 7 y 8) comprobadas leyendo el código fuente.
// Regla 8 desde F8: la red solo en ollama.ts (este equipo) y telegram.ts (solo api.telegram.org).
// No ejecutan nada de la app: recorren `src/` y buscan usos prohibidos. Cada fallo dice qué
// archivo rompe qué regla.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_MODULES, createAppRegistry } from '../../src/main/app'
import { MIGRATION_RANGES } from '../../src/main/core/migrations'
import { createRegistry, type Registry } from '../../src/main/core/registry'

const ROOT = path.resolve(__dirname, '..', '..')
const SRC = path.join(ROOT, 'src')

/** Quita comentarios `//` y `/* *​/` respetando las cadenas de texto. */
function sinComentarios(code: string): string {
  let out = ''
  let i = 0
  while (i < code.length) {
    const c = code[i]
    const n = code[i + 1]
    if (c === '/' && n === '/') {
      while (i < code.length && code[i] !== '\n') i++
    } else if (c === '/' && n === '*') {
      const end = code.indexOf('*/', i + 2)
      i = end < 0 ? code.length : end + 2
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < code.length && code[j] !== c) {
        if (code[j] === '\\') j++
        else if (c !== '`' && code[j] === '\n') break
        j++
      }
      out += code.slice(i, j + 1)
      i = j + 1
    } else {
      out += c
      i++
    }
  }
  return out
}

interface Fuente {
  /** Ruta relativa a la raíz del repo, con `/`. */
  rel: string
  /** Ruta absoluta. */
  abs: string
  /** Código sin comentarios. */
  code: string
}

function recorrer(dir: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) recorrer(p, acc)
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) acc.push(p)
  }
  return acc
}

const FUENTES: Fuente[] = recorrer(SRC).map((abs) => ({
  abs,
  rel: path.relative(ROOT, abs).split(path.sep).join('/'),
  code: sinComentarios(fs.readFileSync(abs, 'utf8'))
}))

/** Archivos (relativos) donde aparece `re` y que no están en `permitidos`. */
function usosFuera(re: RegExp, permitidos: string[]): string[] {
  return FUENTES.filter((f) => re.test(f.code) && !permitidos.includes(f.rel)).map((f) => f.rel)
}

function exigirSoloEn(nombre: string, re: RegExp, permitidos: string[]): void {
  const fuera = usosFuera(re, permitidos)
  expect(
    fuera,
    `Regla rota: ${nombre} solo puede aparecer en ${permitidos.join(', ')}. Lo usan también: ${fuera.join(', ')}`
  ).toEqual([])
}

interface Importacion {
  spec: string
  soloTipos: boolean
}

function importaciones(code: string): Importacion[] {
  const res: Importacion[] = []
  const reEstatico = /\b(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g
  for (const m of code.matchAll(reEstatico)) {
    const llaves = /^\{([^}]*)\}$/.exec(m[3].trim())
    const todosTipo = !!llaves && llaves[1].split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type '))
    res.push({ spec: m[4], soloTipos: !!m[2] || todosTipo })
  }
  for (const m of code.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) res.push({ spec: m[1], soloTipos: false })
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) res.push({ spec: m[1], soloTipos: false })
  return res
}

/** Ruta relativa al repo (sin extensión) a la que apunta un import interno; null si es un paquete. */
function resolver(desde: Fuente, spec: string): string | null {
  let abs: string
  if (spec.startsWith('.')) abs = path.resolve(path.dirname(desde.abs), spec)
  else if (spec.startsWith('@shared/')) abs = path.join(SRC, 'shared', spec.slice('@shared/'.length))
  else if (spec.startsWith('@/')) abs = path.join(SRC, 'renderer', 'src', spec.slice(2))
  else return null
  return path.relative(ROOT, abs).split(path.sep).join('/').replace(/\.(ts|tsx)$/, '')
}

describe('reglas de arquitectura: cola de escritura (regla 3)', () => {
  it('runNow( solo se llama desde writeQueue.ts y context.ts', () => {
    exigirSoloEn('runNow(', /\brunNow\s*\(/, ['src/main/core/writeQueue.ts', 'src/main/core/context.ts'])
  })

  it('.persist( solo se llama desde core/db.ts', () => {
    exigirSoloEn('.persist(', /\.persist\s*\(/, ['src/main/core/db.ts'])
  })

  it('beginOp(, commitOp( y rollbackOp( solo se llaman desde core/db.ts y core/writeQueue.ts', () => {
    exigirSoloEn('beginOp(/commitOp(/rollbackOp(', /\b(beginOp|commitOp|rollbackOp)\s*\(/, [
      'src/main/core/db.ts',
      'src/main/core/writeQueue.ts'
    ])
  })
})

describe('reglas de arquitectura: rutas de datos', () => {
  it('FINANZAS_DATA_DIR solo se lee en index.ts y updater.ts', () => {
    exigirSoloEn('FINANZAS_DATA_DIR', /FINANZAS_DATA_DIR/, ['src/main/index.ts', 'src/main/core/updater.ts'])
  })

  it('app.getPath( solo se usa en src/main/index.ts', () => {
    exigirSoloEn('app.getPath(', /\bapp\.getPath\s*\(/, ['src/main/index.ts'])
  })
})

describe('reglas de arquitectura: dependencias entre capas', () => {
  it('src/main/core no importa nada de modules ni de app.ts', () => {
    const malos: string[] = []
    for (const f of FUENTES.filter((x) => x.rel.startsWith('src/main/core/'))) {
      for (const imp of importaciones(f.code)) {
        const r = resolver(f, imp.spec)
        if (r && (r === 'src/main/app' || r.startsWith('src/main/modules/'))) malos.push(`${f.rel} importa «${imp.spec}»`)
      }
    }
    expect(malos, `Regla rota: el núcleo (src/main/core) no puede importar módulos ni app.ts.\n${malos.join('\n')}`).toEqual([])
  })

  it('un módulo no importa app.ts ni otro módulo', () => {
    const malos: string[] = []
    for (const f of FUENTES.filter((x) => x.rel.startsWith('src/main/modules/'))) {
      const propio = f.rel.split('/')[3]
      for (const imp of importaciones(f.code)) {
        const r = resolver(f, imp.spec)
        if (!r) continue
        if (r === 'src/main/app') malos.push(`${f.rel} importa app.ts («${imp.spec}»)`)
        else if (r.startsWith('src/main/modules/') && r.split('/')[3] !== propio)
          malos.push(`${f.rel} importa del módulo «${r.split('/')[3]}» («${imp.spec}»)`)
      }
    }
    expect(malos, `Regla rota: un módulo no puede importar app.ts ni otro módulo.\n${malos.join('\n')}`).toEqual([])
  })

  it('la interfaz (src/renderer) solo importa de src/main como `import type`', () => {
    const malos: string[] = []
    for (const f of FUENTES.filter((x) => x.rel.startsWith('src/renderer/'))) {
      for (const imp of importaciones(f.code)) {
        const r = resolver(f, imp.spec)
        if (r && r.startsWith('src/main/') && !imp.soloTipos) malos.push(`${f.rel} importa un valor de «${imp.spec}»`)
      }
    }
    expect(malos, `Regla rota: la interfaz solo puede importar tipos de src/main (import type).\n${malos.join('\n')}`).toEqual([])
  })

  it('el detector de importaciones distingue tipos de valores (control)', () => {
    const r = importaciones(
      "import type { A } from './a'\nimport { type B, type C } from './b'\nimport { D } from './d'\nimport { type E, F } from './e'\nexport type { G } from './g'"
    )
    expect(r.map((x) => [x.spec, x.soloTipos])).toEqual([
      ['./a', true],
      ['./b', true],
      ['./d', false],
      ['./e', false],
      ['./g', true]
    ])
  })
})

describe('reglas de arquitectura: IA solo local (regla 8)', () => {
  it('no hay llamadas a APIs de IA externas en src/', () => {
    const prohibidos = [/api\.anthropic\.com/, /api\.openai\.com/, /@anthropic-ai\//, /['"`]openai['"`/]/]
    const malos: string[] = []
    for (const f of FUENTES) {
      // Se mira el texto completo (también comentarios y cadenas), salvo este mismo test que no está en src/.
      const original = fs.readFileSync(f.abs, 'utf8')
      for (const re of prohibidos) if (re.test(original)) malos.push(`${f.rel} contiene ${re}`)
    }
    expect(malos, `Regla rota (regla 8): IA solo local, sin APIs externas.\n${malos.join('\n')}`).toEqual([])
  })

  it('las peticiones de red (fetch, http, https, net de Electron) solo están en ollama.ts y telegram.ts', () => {
    const malos = usosDeRed(FUENTES.filter((f) => /^src\/(main|shared|preload)\//.test(f.rel))).filter(
      (m) => !m.startsWith(`${OLLAMA}:`) && !m.startsWith(`${TELEGRAM}:`)
    )
    expect(
      malos,
      `Regla rota (regla 8): solo OllamaProvider (este equipo) y el cliente de Telegram (api.telegram.org) hablan por la red.\n${malos.join('\n')}`
    ).toEqual([])
  })

  it('el cliente de Telegram existe, hace fetch y solo a la dirección fija https://api.telegram.org (control)', () => {
    const f = FUENTES.find((x) => x.rel === TELEGRAM)
    expect(f, `No se encuentra ${TELEGRAM}`).toBeDefined()
    expect(usosDeRed([f!])).toEqual([`${TELEGRAM}: fetch(`])
    // La URL base es una constante fija y cada fetch la usa; no se siguen redirecciones.
    expect(f!.code).toMatch(/export const TELEGRAM_API = 'https:\/\/api\.telegram\.org'\r?\n/)
    const llamadas = [...f!.code.matchAll(/(?<![.\w$])fetch\s*\(\s*([^,]+),/g)].map((m) => m[1].trim())
    expect(llamadas.length).toBeGreaterThan(0)
    for (const url of llamadas) expect(url.startsWith('`${TELEGRAM_API}/')).toBe(true)
    expect(f!.code).toMatch(/redirect:\s*'error'/)
    // Ningún otro host en el archivo.
    const hosts = [...f!.code.matchAll(/https?:\/\/([\w.-]+)/g)].map((m) => m[1])
    expect([...new Set(hosts)]).toEqual(['api.telegram.org'])
  })

  it('el proveedor Ollama existe y es quien hace fetch (control)', () => {
    const f = FUENTES.find((x) => x.rel === OLLAMA)
    expect(f, `No se encuentra ${OLLAMA}`).toBeDefined()
    expect(usosDeRed([f!])).toEqual([`${OLLAMA}: fetch(`])
    expect(f!.code).toMatch(/isLocalAiUrl\s*\(/)
  })

  it('la regla de red detecta fetch, http, https y net de Electron, y no un parámetro llamado fetch (control)', () => {
    const falsa = (rel: string, code: string): Fuente => ({ rel, abs: rel, code: sinComentarios(code) })
    expect(
      usosDeRed([
        falsa('a.ts', "await fetch('https://ejemplo.invalid')"),
        falsa('b.ts', "import https from 'node:https'"),
        falsa('c.ts', "const http = require('http')"),
        falsa('d.ts', "import { app, net } from 'electron'\nnet.request('x')"),
        falsa('e.ts', 'await globalThis.fetch(u)'),
        falsa('f.ts', 'function build(fetch: F) { return fetch(1) }'),
        falsa('g.ts', '// fetch( en un comentario no cuenta')
      ])
    ).toEqual(['a.ts: fetch(', 'b.ts: http/https/net', 'c.ts: http/https/net', 'd.ts: net de Electron', 'e.ts: fetch('])
  })
})

const OLLAMA = 'src/main/core/ai/ollama.ts'
const TELEGRAM = 'src/main/core/reminders/telegram.ts'

/**
 * Usos de red en unas fuentes: `fetch(` global (no cuenta si el archivo tiene un parámetro o una
 * variable propia llamada `fetch`, como el motor de gráficos), módulos `http`/`https`/`net`/`tls`/
 * `undici` y `net` de Electron.
 */
function usosDeRed(fuentes: Fuente[]): string[] {
  const out: string[] = []
  for (const f of fuentes) {
    const c = f.code
    const local = /(?:[(,]\s*fetch\s*[:,)=])|\b(?:const|let|var|function)\s+fetch\b/.test(c)
    if (/(?:globalThis|window|self)\.fetch\s*\(/.test(c) || (!local && /(?<![.\w$])fetch\s*\(/.test(c))) out.push(`${f.rel}: fetch(`)
    if (/(?:from\s*|require\s*\(\s*|import\s*\(\s*)['"](?:node:)?(?:https?|net|tls|dgram|undici)['"]/.test(c)) out.push(`${f.rel}: http/https/net`)
    if (/import\s*\{[^}]*\bnet\b[^}]*\}\s*from\s*['"]electron['"]/.test(c) || /\bnet\.(?:request|fetch)\s*\(/.test(c)) out.push(`${f.rel}: net de Electron`)
  }
  return out
}

/**
 * Tablas sin prefijo `trn_`/`core_` creadas por migraciones que no son de finanzas: las del núcleo
 * (rango 1000-1999) y las de los demás módulos. El dueño sale del rango de versiones.
 */
function tablasSinPrefijo(registro: Registry): string[] {
  const propietarioDe = (v: number) =>
    (Object.entries(MIGRATION_RANGES) as Array<[string, readonly [number, number]]>).find(([, r]) => v >= r[0] && v <= r[1])?.[0] ?? '¿?'
  const malos: string[] = []
  for (const mig of registro.migrations) {
    const quien = propietarioDe(mig.version)
    if (quien === 'finanzas') continue
    const sql = typeof mig.up === 'string' ? mig.up : ''
    for (const t of sql.matchAll(/CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)/gi)) {
      if (!/^(trn_|core_)/.test(t[1])) malos.push(`${quien === 'core' ? 'núcleo' : `módulo «${quien}»`}, migración ${mig.version} (${mig.name}): tabla «${t[1]}»`)
    }
  }
  return malos
}

describe('reglas de arquitectura: prefijos de tablas (regla 6)', () => {
  it('las tablas creadas por el núcleo y por módulos que no son finanzas llevan prefijo trn_ o core_', () => {
    const malos = tablasSinPrefijo(createAppRegistry())
    expect(malos, `Regla rota (regla 6): las tablas nuevas llevan prefijo trn_ o core_.\n${malos.join('\n')}`).toEqual([])
  })

  it('la regla de prefijos mira también las migraciones del núcleo (control)', () => {
    const registro = createRegistry(
      [],
      [
        { version: 1000, name: 'buena', up: 'CREATE TABLE core_bien (id INTEGER PRIMARY KEY);' },
        { version: 1001, name: 'mala', up: 'CREATE TABLE IF NOT EXISTS ajustes (id INTEGER PRIMARY KEY);' }
      ]
    )
    expect(tablasSinPrefijo(registro)).toEqual(['núcleo, migración 1001 (mala): tabla «ajustes»'])
  })

  it('el registro de la app incluye los módulos esperados (control)', () => {
    expect(createAppRegistry().modules.map((m) => m.id)).toEqual(['finanzas', 'entreno'])
    expect(APP_MODULES.map((m) => m.id)).toEqual(['finanzas', 'entreno'])
  })

  it('el módulo entreno crea tablas (la regla de prefijos tiene algo que mirar)', () => {
    const entreno = createAppRegistry().migrations.filter((m) => m.version >= MIGRATION_RANGES.entreno[0])
    expect(entreno.length).toBeGreaterThan(0)
    expect(entreno.some((m) => /CREATE\s+TABLE\s+trn_/i.test(m.up))).toBe(true)
  })
})
