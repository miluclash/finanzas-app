// Proceso principal de Electron: ventana, base de datos e IPC.
//
// Segundo plano (F8): con la bandeja activada (`app.tray` en Ajustes › Recordatorios), cerrar la ventana
// la destruye pero la app sigue en la bandeja (menú «Abrir» / «Salir») para que los recordatorios de
// Telegram sigan saliendo. «Salir» pasa por el `before-quit` de siempre. Sin bandeja, cerrar la ventana
// sale como siempre. Con `--oculta` (el arranque con Windows) y la bandeja activada, arranca sin ventana.
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  shell,
  Tray,
  type MessageBoxSyncOptions
} from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { AI_EVENT_CHANNEL, type AiEvent } from '@shared/core/ai-types'
import { createAppHandlers, createAppRegistry, type Handlers } from './app'
import type { Assistant } from './core/ai/assistant'
import { createBackup } from './core/backup'
import { createCoreContext, initCore, runModuleStartups, type CoreContext } from './core/context'
import { Db, SaveError } from './core/db'
import { UserError } from './core/errors'
import type { DialogProvider } from './core/handlers'
import { envTokenStore } from './core/reminders/bot'
import type { RemindersService } from './core/reminders/service'
import type { BackgroundSettings } from '@shared/core/reminders-types'
import { initUpdater, type UpdaterControl } from './core/updater'

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL

// Formato español en controles nativos (fechas DD/MM/AAAA, separadores)
app.commandLine.appendSwitch('lang', 'es-ES')

// Carpeta de datos: %APPDATA%\Finanzas (o FINANZAS_DATA_DIR para pruebas). Se decide solo aquí:
// el núcleo recibe las rutas como parámetro.
function dataDir(): string {
  if (process.env.FINANZAS_DATA_DIR) return process.env.FINANZAS_DATA_DIR
  return path.join(app.getPath('appData'), 'Finanzas')
}

function mismaCarpeta(a: string, b: string): boolean {
  try {
    return fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase()
  } catch {
    return false // alguna no existe todavía
  }
}

/**
 * Con una carpeta de datos aparte (`npm run dev`, e2e): no es la app de verdad. Si la variable apunta a los
 * datos reales no cuenta: tiene que compartir el bloqueo con la instalada para no abrir la misma base dos veces.
 */
const dePrueba =
  !app.isPackaged && !!process.env.FINANZAS_DATA_DIR && !mismaCarpeta(dataDir(), path.join(app.getPath('appData'), 'Finanzas'))
// La caché y el bloqueo de «una sola copia» van con esos datos: así se puede tener abierta a la vez la instalada.
if (dePrueba) app.setPath('userData', path.join(path.resolve(dataDir()), 'electron'))

let mainWindow: BrowserWindow | null = null
let core: CoreContext | null = null
let handlers: Handlers | null = null
let updater: UpdaterControl | null = null
let assistant: Assistant<CoreContext> | null = null
let reminders: RemindersService | null = null
let tray: Tray | null = null

/** Arranque con Windows: sin ventana (solo si la bandeja está activada; si no, no habría forma de abrirla). */
const arrancarOculta = process.argv.includes('--oculta')
/** La app ya ha abierto la base y decidido si crea la ventana. */
let arrancada = false

/** Nombre que se ve en la ventana, los diálogos y la bandeja (no se renombra en esta fase). */
const APP_TITLE = dePrueba ? 'Finanzas (pruebas)' : 'Finanzas'

function iconPath(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '../../resources/icon.png')
}

/** Muestra la ventana (la crea si se cerró con la bandeja activa). */
function abrirVentana(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

/** Crea o quita el icono de la bandeja según el ajuste. */
function aplicarBandeja(activa: boolean): void {
  if (!activa) {
    tray?.destroy()
    tray = null
    return
  }
  if (tray) return
  const img = nativeImage.createFromPath(iconPath())
  tray = new Tray(img.isEmpty() ? img : img.resize({ width: 16, height: 16 }))
  tray.setToolTip(APP_TITLE)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir', click: () => abrirVentana() },
      { type: 'separator' },
      { label: 'Salir', click: () => app.quit() }
    ])
  )
  tray.on('click', () => abrirVentana())
}

/** Bandeja y arranque con Windows (este último solo en la app instalada: en desarrollo apuntaría a electron.exe). */
function aplicarSegundoPlano(s: BackgroundSettings): void {
  aplicarBandeja(s.tray)
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({ openAtLogin: s.openAtLogin, args: ['--oculta'] })
    } catch (e) {
      console.error('No se pudo cambiar el arranque con Windows', e)
    }
  }
}

/**
 * Hora de los recordatorios. En desarrollo, `RECORDATORIOS_AHORA=2026-12-08T10:00` adelanta (o atrasa)
 * el reloj solo para el programador, para probar sin cambiar la hora del equipo.
 */
function relojRecordatorios(): (() => Date) | undefined {
  const fake = isDev ? process.env.RECORDATORIOS_AHORA : undefined
  if (!fake) return undefined
  const t = new Date(fake).getTime()
  if (!Number.isFinite(t)) return undefined
  const offset = t - Date.now()
  return () => new Date(Date.now() + offset)
}

/** Eventos del asistente (streaming de respuestas) a la ventana, si sigue abierta. */
function sendAiEvent(event: AiEvent): void {
  const w = mainWindow
  if (!w || w.isDestroyed() || w.webContents.isDestroyed()) return
  w.webContents.send(AI_EVENT_CHANNEL, event)
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: APP_TITLE,
    // Lienzo del sistema de diseño (tokens --canvas, oscuro y claro) para que no haya destello al abrir
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0c0f' : '#f3f4f6',
    autoHideMenuBar: true,
    icon: app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  const w = mainWindow
  w.on('ready-to-show', () => w.show())
  // La ventana cerrada no se vuelve a usar (con la bandeja, «Abrir» crea otra).
  w.on('closed', () => {
    if (mainWindow === w) mainWindow = null
  })
  // Nada de navegar fuera de la app ni abrir ventanas nuevas
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://') && !(isDev && url.startsWith(process.env.ELECTRON_RENDERER_URL!))) e.preventDefault()
  })
  // El <title> de la página no pisa «Finanzas (pruebas)».
  if (dePrueba) mainWindow.on('page-title-updated', (e) => e.preventDefault())
  if (isDev) mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
}

const dialogs: DialogProvider = {
  async openFile(title, filters) {
    if (process.env.FINANZAS_TEST_OPEN_FILE) return process.env.FINANZAS_TEST_OPEN_FILE
    const r = await dialog.showOpenDialog(mainWindow!, { title, filters, properties: ['openFile'] })
    return r.canceled ? null : r.filePaths[0] ?? null
  },
  async saveFile(title, defaultName, filters) {
    const r = await dialog.showSaveDialog(mainWindow!, { title, defaultPath: path.join(app.getPath('documents'), defaultName), filters })
    return r.canceled ? null : r.filePath ?? null
  },
  async openDir(title) {
    const r = await dialog.showOpenDialog(mainWindow!, { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0] ?? null
  },
  showItem(p) {
    shell.showItemInFolder(p)
  },
  openPath(p) {
    void shell.openPath(p)
  }
}

async function initData(): Promise<void> {
  const dir = dataDir()
  fs.mkdirSync(dir, { recursive: true })
  const dbPath = path.join(dir, 'finanzas.sqlite')
  const db = await Db.open(dbPath)
  core = createCoreContext(db, { dbPath, backupsDir: path.join(dir, 'backups') }, createAppRegistry())
  // Los pasos de arranque de los módulos van después de la copia diaria (que así es de antes de
  // cualquier escritura de arranque) y, si fallan, no impiden abrir la app.
  initCore(core, { startup: false })
  handlers = createAppHandlers(core, dialogs, app.getVersion(), {
    aiEmit: sendAiEvent,
    onAssistant: (a) => {
      assistant = a
    },
    reminders: {
      tokens: envTokenStore(path.join(dir, '.env')),
      now: relojRecordatorios(),
      onBackgroundChange: aplicarSegundoPlano
    },
    onReminders: (r) => {
      reminders = r
    }
  })
  try {
    await handlers['core:backup.auto']()
  } catch (e) {
    console.error('No se pudo hacer la copia automática', e)
  }
  await runModuleStartups(core)
}

/** Bandeja, arranque con Windows y recordatorios (después de abrir la base y de los pasos de arranque). */
function iniciarSegundoPlano(): void {
  const h = handlers
  if (h) {
    try {
      aplicarSegundoPlano(h['core:background.get']())
    } catch (e) {
      console.error('No se pudo preparar la bandeja', e)
    }
  }
  try {
    reminders?.start()
  } catch (e) {
    console.error('No se pudieron arrancar los recordatorios', e)
  }
  powerMonitor.on('resume', () => void reminders?.evaluate())
}

/**
 * Espera a que la cola de escritura termine y, en un turno propio, reintenta el guardado en disco
 * que hubiera quedado pendiente (lanza si vuelve a fallar).
 */
async function settleWrites(c: CoreContext): Promise<void> {
  await c.queue.onIdle()
  await c.queue.enqueueTask('core:cerrar', async () => c.queue.flush())
}

type GuardadoFinal = { kind: 'guardado' } | { kind: 'copia'; path: string } | { kind: 'fallo' }

/**
 * `queue.committedCount` del último momento en que se aceptó salir sin guardar en el archivo: al
 * hacer una copia `sin-guardar` (que lo tiene todo hasta ahí) o al elegir "Cerrar sin guardar".
 * Cualquier escritura posterior cambia el contador y obliga a repetir el proceso al cerrar.
 */
let salidaSinGuardarEn: number | null = null

/** Se puede salir ya: la cola está libre y todo está guardado (o no ha cambiado nada desde la copia). */
function puedeSalir(c: CoreContext): boolean {
  if (c.queue.busy) return false
  return !c.queue.hasPendingSave || c.queue.committedCount === salidaSinGuardarEn
}

/**
 * Antes de cerrar o de instalar una actualización: intenta dejar todo guardado y, si el archivo
 * no se puede guardar, vuelca la base en memoria a una copia `sin-guardar` (en un turno de la cola).
 */
async function guardarOCopiar(c: CoreContext): Promise<GuardadoFinal> {
  try {
    await settleWrites(c)
    return { kind: 'guardado' }
  } catch (e) {
    console.error('No se pudieron guardar los últimos cambios', e)
  }
  if (!c.paths.backupsDir) return { kind: 'fallo' }
  try {
    const copia = await c.queue.enqueueTask('core:backup.sin-guardar', async () => {
      const b = createBackup(c, 'sin-guardar')
      // En el turno de la copia no entra ninguna escritura: el contador es exactamente el de la copia.
      salidaSinGuardarEn = c.queue.committedCount
      return b
    })
    return { kind: 'copia', path: copia.path }
  } catch (e) {
    console.error('Tampoco se pudo hacer la copia sin-guardar', e)
    return { kind: 'fallo' }
  }
}

/** Diálogo bloqueante, con la ventana principal como padre si sigue abierta. */
function mostrarDialogo(opts: MessageBoxSyncOptions): number {
  const w = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  return w ? dialog.showMessageBoxSync(w, opts) : dialog.showMessageBoxSync(opts)
}

/** Aviso (bloqueante) de que los cambios no se guardaron en el archivo pero sí en una copia. */
function avisarCopiaSinGuardar(copia: string): void {
  mostrarDialogo({
    type: 'warning',
    title: 'Finanzas',
    message: 'No se han podido guardar tus últimos cambios en el archivo de datos',
    detail:
      `No se ha perdido nada: está todo en esta copia de seguridad:\n${copia}\n\n` +
      'Al volver a abrir la app, restáurala desde Ajustes → Copias de seguridad.',
    buttons: ['Entendido'],
    noLink: true
  })
}

/** Pregunta si reintentar el guardado (true) o cerrar sin guardar (false). */
function preguntarReintentar(): boolean {
  const r = mostrarDialogo({
    type: 'error',
    title: 'Finanzas',
    message: 'No se han podido guardar tus últimos cambios',
    detail:
      'Tampoco se ha podido hacer una copia de seguridad con ellos. Si cierras ahora, se perderán los ' +
      'cambios que no se hayan guardado. Comprueba que queda espacio en el disco y vuelve a intentarlo.',
    buttons: ['Reintentar', 'Cerrar sin guardar'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  return r === 0
}

/**
 * Al cerrar: guarda, o hace la copia `sin-guardar` y avisa, o pregunta hasta que se guarde o Michael
 * decida cerrar sin guardar (entonces tampoco se instala la actualización pendiente en este cierre).
 */
async function cerrarSinPerder(c: CoreContext): Promise<void> {
  const r = await guardarOCopiar(c)
  if (r.kind === 'guardado') return
  if (r.kind === 'copia') {
    avisarCopiaSinGuardar(r.path)
    return
  }
  while (preguntarReintentar()) {
    try {
      await settleWrites(c)
      return
    } catch (e) {
      console.error('El reintento de guardado ha vuelto a fallar', e)
    }
  }
  // "Cerrar sin guardar": el diálogo es síncrono, así que no ha entrado nada desde que se eligió.
  salidaSinGuardarEn = c.queue.committedCount
  updater?.skipInstallOnQuit()
}

ipcMain.handle('api', async (_e, method: string, args: unknown[]) => {
  if (!handlers) return { ok: false, error: 'La base de datos aún no está lista.' }
  const fn = (handlers as Record<string, (...a: unknown[]) => unknown>)[method]
  if (typeof fn !== 'function') return { ok: false, error: `Método desconocido: ${method}` }
  try {
    const data = await fn(...(Array.isArray(args) ? args : []))
    return { ok: true, data }
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message, user: true }
    // Los cambios están hechos en memoria (`saved: true`: la interfaz refresca los datos para no
    // repetirlos); el mensaje es para Michael (se reintenta al guardar).
    if (e instanceof SaveError) {
      console.error(`[api] ${method}`, e)
      return { ok: false, error: e.message, user: true, saved: true }
    }
    console.error(`[api] ${method}`, e)
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
})

ipcMain.handle('theme', (_e, theme: 'system' | 'light' | 'dark') => {
  nativeTheme.themeSource = theme
  return nativeTheme.shouldUseDarkColors
})

const single = app.requestSingleInstanceLock()
if (!single) app.quit()
else {
  // Mientras arranca no se abre nada (la ventana se crea al acabar); después, se muestra o se vuelve a crear.
  app.on('second-instance', () => {
    if (arrancada) abrirVentana()
  })
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.miluclash.finanzas')
    if (!isDev) Menu.setApplicationMenu(null)
    try {
      await initData()
    } catch (e) {
      dialog.showErrorBox('Finanzas', `No se pudo abrir la base de datos:\n${e instanceof Error ? e.message : String(e)}`)
      app.quit()
      return
    }
    iniciarSegundoPlano()
    if (!(arrancarOculta && tray)) createWindow()
    arrancada = true
    updater = initUpdater({
      beforeInstall: async () => {
        const c = core
        if (!c) return
        await c.queue.onIdle()
        await c.queue.enqueueTask('core:backup.actualizar', async () => {
          createBackup(c, 'antes-de-actualizar')
        })
      },
      settle: async () => {
        const c = core
        if (!c) return { ok: true }
        const r = await guardarOCopiar(c)
        if (r.kind === 'fallo')
          return {
            ok: false,
            error:
              'No se han podido guardar tus últimos cambios (ni hacer una copia con ellos), así que la actualización no se ha instalado. Comprueba que queda espacio en el disco y vuelve a intentarlo.'
          }
        // Con la copia hecha, el cierre de la instalación sale sin repetirla si no entra nada más
        // (`salidaSinGuardarEn`); si entra alguna escritura, `before-quit` vuelve a empezar.
        if (r.kind === 'copia') avisarCopiaSinGuardar(r.path)
        return { ok: true }
      }
    })
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    // Con la bandeja activa la app sigue en segundo plano; sin ella, se sale como siempre.
    if (tray) return
    if (process.platform !== 'darwin') app.quit()
  })
  // Al cerrar no se puede perder nada: si la cola está trabajando o hay un guardado pendiente, se
  // espera y se reintenta el guardado; si falla, copia `sin-guardar` o diálogo (`cerrarSinPerder`).
  // Después se vuelve a pedir el cierre una sola vez; mientras tanto, `settling` evita empezar otro.
  // Se sale sin repetir nada si la cola está libre y no ha entrado ninguna escritura desde la copia
  // (o desde "Cerrar sin guardar"); si ha entrado alguna, se repite el proceso.
  let settling = false
  // Respuestas del asistente en curso: se cancelan y se espera (como mucho AI_STOP_MS) a que hayan
  // encolado lo que llevaban escrito; después se vuelve a pedir el cierre, que ya ve esas escrituras
  // en la cola. Solo se intenta una vez: si alguna no acaba a tiempo, se sigue cerrando igual.
  const AI_STOP_MS = 3000
  let aiStopTried = false
  // Recordatorios: se paran (sin más envíos ni long polling) y se espera, como mucho REMINDERS_STOP_MS,
  // a la vuelta en curso, para que su apunte entre en la cola antes de guardar y salir.
  const REMINDERS_STOP_MS = 3000
  let remindersStopTried = false
  app.on('before-quit', (e) => {
    const r = reminders
    if (r && !remindersStopTried) {
      remindersStopTried = true
      if (r.busy) {
        e.preventDefault()
        const timeout = new Promise<void>((res) => setTimeout(res, REMINDERS_STOP_MS))
        void Promise.race([r.stop(), timeout])
          .catch((err) => console.error('No se pudieron parar los recordatorios al cerrar', err))
          .finally(() => app.quit())
        return
      }
      void r.stop()
    }
    const a = assistant
    if (a && a.running > 0 && !aiStopTried) {
      e.preventDefault()
      aiStopTried = true
      const timeout = new Promise<void>((r) => setTimeout(r, AI_STOP_MS))
      void Promise.race([a.cancelAll(), timeout])
        .catch((err) => console.error('No se pudieron cancelar las respuestas del asistente al cerrar', err))
        .finally(() => app.quit())
      return
    }
    const c = core
    if (!c || puedeSalir(c)) return
    e.preventDefault()
    if (settling) return
    settling = true
    void cerrarSinPerder(c)
      .catch((err) => {
        // No debería pasar (`cerrarSinPerder` captura sus errores). Se sale igual, sin bucles.
        console.error('No se pudieron guardar los últimos cambios al cerrar', err)
        salidaSinGuardarEn = c.queue.committedCount
      })
      .finally(() => {
        settling = false
        app.quit()
      })
  })
}
