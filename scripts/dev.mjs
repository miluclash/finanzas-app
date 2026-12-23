// `npm run dev`: abre la app en desarrollo sobre una COPIA de los datos reales, nunca sobre los reales.
//
// - `npm run dev`            copia nueva de %APPDATA%\Finanzas\finanzas.sqlite en %APPDATA%\Finanzas-dev y arranca.
// - `npm run dev:conservar`  arranca con la copia de la última vez (lo que hayas cambiado en ella sigue ahí).
// - `npm run dev:real`       sin copia, sobre los datos reales (haz antes una copia de seguridad).
// - Con FINANZAS_DATA_DIR definida se usa esa carpeta tal cual, sin copiar nada.
//
// Solo lee la base real. No copia el `.env`: sin el token de Telegram, la copia no envía recordatorios ni
// le quita las pulsaciones a la app instalada. La copia tiene datos reales: vive fuera del repo.
// `--solo-copia` prepara la carpeta y termina (para los tests).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rutaReal } from './datos-prueba.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE = 'finanzas.sqlite'
/** Marca de que la carpeta la creó este script: sin ella no se borra ni se pisa nada. */
const MARCA = '.copia-de-prueba'

const fail = (msg) => {
  console.error(`ERROR: ${msg}`)
  process.exit(1)
}

/** Con la app abierta, Windows no deja abrir el archivo de bloqueo de su perfil (y se borra solo al cerrarla). */
function abierta(destino) {
  try {
    fs.closeSync(fs.openSync(path.join(destino, 'electron', 'lockfile'), 'r+'))
    return false
  } catch (e) {
    return e.code !== 'ENOENT'
  }
}

function prepararCopia(origen, destino, conservar) {
  if (rutaReal(origen) === rutaReal(destino)) fail(`${destino} es un enlace a tus datos reales. No sigo.`)
  const base = path.join(destino, BASE)
  if (fs.existsSync(destino) && fs.readdirSync(destino).length > 0 && !fs.existsSync(path.join(destino, MARCA)))
    fail(`${destino} ya existe y no la ha creado este comando. No la toco: muévela o cámbiale el nombre.`)
  if (abierta(destino)) fail('La app de pruebas ya está abierta. Ciérrala (también en la bandeja) y vuelve a probar.')
  // Un token pegado en la copia haría que compitiese con la app instalada por el bot.
  fs.rmSync(path.join(destino, '.env'), { force: true })
  if (conservar && fs.existsSync(base)) return 'Se usa la copia de prueba de la última vez.'
  fs.mkdirSync(destino, { recursive: true })
  fs.writeFileSync(path.join(destino, MARCA), 'Carpeta de pruebas de npm run dev. Se puede borrar.\n')
  // Fuera la copia anterior y las copias de seguridad que hizo la app sobre ella.
  fs.rmSync(path.join(destino, 'backups'), { recursive: true, force: true })
  const real = path.join(origen, BASE)
  if (!fs.existsSync(real)) {
    fs.rmSync(base, { force: true })
    return 'No hay datos reales que copiar: la app empieza vacía.'
  }
  // La app guarda la base con un renombrado atómico: aunque esté abierta, el archivo siempre está entero.
  fs.copyFileSync(real, `${base}.nueva`)
  fs.renameSync(`${base}.nueva`, base)
  return `Copia de prueba lista en ${destino}. Tus datos reales no se tocan.`
}

const args = process.argv.slice(2)
const propios = ['--real', '--conservar', '--solo-copia']
const env = { ...process.env }
if (args.includes('--real')) {
  delete env.FINANZAS_DATA_DIR
  console.warn('\nATENCIÓN: vas a trabajar con tus datos REALES. Haz antes una copia de seguridad y cierra la app instalada.\n')
} else if (env.FINANZAS_DATA_DIR) {
  if (env.APPDATA && rutaReal(env.FINANZAS_DATA_DIR) === rutaReal(path.join(env.APPDATA, 'Finanzas')))
    fail('FINANZAS_DATA_DIR apunta a tus datos reales. Para usarlos a propósito está «npm run dev:real».')
  console.log(`\nDatos de FINANZAS_DATA_DIR: ${env.FINANZAS_DATA_DIR}\n`)
} else {
  if (!env.APPDATA) fail('No encuentro la carpeta de datos (falta APPDATA). Define FINANZAS_DATA_DIR.')
  const destino = path.join(env.APPDATA, 'Finanzas-dev')
  try {
    console.log(`\n${prepararCopia(path.join(env.APPDATA, 'Finanzas'), destino, args.includes('--conservar'))}\n`)
  } catch (e) {
    fail(`No se ha podido preparar la copia de prueba (${e.code ?? e.message}). ¿Hay otra ventana de «npm run dev» abierta?`)
  }
  env.FINANZAS_DATA_DIR = destino
}

if (!args.includes('--solo-copia')) {
  const vite = path.join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  const hijo = spawn(process.execPath, [vite, 'dev', ...args.filter((a) => !propios.includes(a))], { cwd: root, env, stdio: 'inherit' })
  // Ctrl+C llega también al hijo: se espera a que cierre la app con orden.
  process.on('SIGINT', () => undefined)
  hijo.on('exit', (code) => process.exit(code ?? 1))
}
