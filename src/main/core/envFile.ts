// Lector y escritor mínimos del `.env` de la carpeta de datos (regla 7 de CLAUDE.md: las claves van en
// un `.env` fuera del repo). No hay dotenv: el formato es `CLAVE=valor` por línea, con `#` para
// comentarios y comillas opcionales alrededor del valor.
//
// - Escribir cambia (o añade, o quita) una sola clave y conserva el resto de líneas tal cual.
// - Escritura atómica: archivo temporal en la misma carpeta y renombrado (como la base de datos).
// - Nunca se registra el valor en consola ni en errores.
import fs from 'node:fs'
import path from 'node:path'
import { renameWithRetry } from './db'

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

function lineKey(line: string): string | null {
  const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)
  return m ? m[1] : null
}

function unquote(v: string): string {
  const t = v.trim()
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) return t.slice(1, -1)
  // Comentario al final de un valor sin comillas: `CLAVE=valor # nota`.
  const hash = t.search(/\s#/)
  return hash >= 0 ? t.slice(0, hash).trim() : t
}

/** Valor de una clave del `.env` (`null` si el archivo o la clave no existen, o si está vacía). */
export function readEnvVar(file: string, key: string): string | null {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  let value: string | null = null
  for (const line of text.split(/\r?\n/)) {
    if (lineKey(line) !== key) continue
    value = unquote(line.slice(line.indexOf('=') + 1))
  }
  return value ? value : null
}

/**
 * Pone (`value` texto) o quita (`value` null) una clave del `.env`, conservando las demás líneas.
 * Si la clave aparece varias veces, se deja una sola. Crea el archivo (y la carpeta) si no existen.
 */
export function writeEnvVar(file: string, key: string, value: string | null): void {
  if (!KEY_RE.test(key)) throw new Error(`Nombre de variable no válido: «${key}».`)
  if (value !== null && /[\r\n]/.test(value)) throw new Error(`El valor de ${key} no puede tener saltos de línea.`)
  let text = ''
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`No se ha podido leer ${path.basename(file)}.`)
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text === '' ? [] : text.split(/\r?\n/)
  // Sin la última línea vacía (el salto final se vuelve a poner al escribir).
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const out: string[] = []
  let placed = false
  for (const line of lines) {
    if (lineKey(line) !== key) {
      out.push(line)
      continue
    }
    if (value !== null && !placed) {
      out.push(`${key}=${value}`)
      placed = true
    }
  }
  if (value !== null && !placed) out.push(`${key}=${value}`)
  const next = out.length ? out.join(eol) + eol : ''
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 })
    renameWithRetry(tmp, file)
  } catch {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // nada que limpiar
    }
    throw new Error(`No se ha podido guardar ${path.basename(file)} en la carpeta de datos.`)
  }
}
