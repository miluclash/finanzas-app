// Prueba de extremo a extremo sobre la app compilada (F7).
// Finanzas: alta, búsqueda, edición, transferencia y recálculo. Después: importar Hevy (con vista previa y sin
// duplicar), crear un gráfico en un panel, aviso al salir de un panel editando, y el asistente contra el
// Ollama falso (scripts/ollama-falso.mjs): pasos visibles, propuesta, confirmar y comprobar que se escribió.
//
// Uso (Windows; en Linux sin pantalla, anteponer `xvfb-run`):
//   npm run build
//   FINANZAS_DATA_DIR=<carpeta de datos de prueba> npm run e2e [-- <carpeta-capturas>]
// La prueba prepara sola una base sintética nueva en esa carpeta en cada ejecución (si la carpeta ya trae la base de
// una ejecución anterior, la sustituye; si trae una base que no es suya, se niega). Nunca borra nada fuera de la
// carpeta, y se niega con los datos reales (%APPDATA%\Finanzas). Escribe movimientos, sesiones, un gráfico y un objetivo.
// Las capturas van a <carpeta-capturas> (por defecto test-output/e2e, ignorada por git).
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { exigirDatosDePrueba } from './datos-prueba.mjs'
import { iniciarOllamaFalso } from './ollama-falso.mjs'

exigirDatosDePrueba('e2e')
const require = createRequire(import.meta.url)
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_HEVY = path.join(RAIZ, 'tests', 'fixtures', 'hevy-ficticio-sesiones.csv')

// Base nueva en cada ejecución: la prueba escribe en la base, así que antes genera los datos sintéticos (los del
// test dorado, todo inventado) en FINANZAS_DATA_DIR. Solo borra la base que dejó una ejecución anterior de ESTA
// prueba (la reconoce por la marca .e2e-datos) y solo dentro de esa carpeta; si hay una base sin marca, se niega.
const DIR_DATOS = path.resolve(process.env.FINANZAS_DATA_DIR)
const MARCA = path.join(DIR_DATOS, '.e2e-datos')
const BASE = path.join(DIR_DATOS, 'finanzas.sqlite')
if (fs.existsSync(BASE)) {
  if (!fs.existsSync(MARCA)) {
    console.error(`e2e: en ${DIR_DATOS} ya hay un finanzas.sqlite que no es de una ejecución anterior de la prueba (no tiene la marca .e2e-datos). No lo toco: usa una carpeta nueva o vacía.`)
    process.exit(1)
  }
  for (const f of fs.readdirSync(DIR_DATOS)) if (/^finanzas.sqlite(-journal|-wal|-shm)?$/.test(f)) fs.rmSync(path.join(DIR_DATOS, f))
}
fs.mkdirSync(DIR_DATOS, { recursive: true })
const gen = spawnSync(process.execPath, [path.join(RAIZ, 'node_modules', 'vitest', 'vitest.mjs'), 'run', 'tests/datos-prueba.local.test.ts'], {
  cwd: RAIZ,
  env: { ...process.env, FINANZAS_DATOS_PRUEBA_DIR: DIR_DATOS },
  encoding: 'utf8'
})
if (gen.status !== 0 || !fs.existsSync(BASE)) {
  console.error('e2e: no se han podido generar los datos de prueba.\n' + (gen.stdout ?? '') + (gen.stderr ?? ''))
  process.exit(1)
}
fs.writeFileSync(MARCA, 'Datos sintéticos de scripts/e2e.mjs: se regeneran en cada ejecución.\n')
const out = process.argv[2] ?? 'test-output/e2e'
fs.mkdirSync(out, { recursive: true })
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', RAIZ], env: { ...process.env, FINANZAS_TEST_OPEN_FILE: FIXTURE_HEVY } })
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
win.setDefaultTimeout(20_000)
await win.setViewportSize({ width: 1440, height: 960 })
const shot = (n) => win.screenshot({ path: path.join(out, n + '.png') })
// El disponible vive en la tarjeta #disponible del Panel (/finanzas): se vuelve a él antes de leerlo
const available = async () => {
  await win.evaluate(() => (window.location.hash = '#/finanzas'))
  await win.waitForSelector('#disponible .kpi-num')
  await win.waitForTimeout(400)
  return (await win.locator('#disponible .kpi-num').first().innerText()).trim()
}
const dialogo = () => win.locator('[role="dialog"][aria-modal="true"]')

await win.evaluate(() => (window.location.hash = '#/finanzas'))
await win.waitForSelector('text=Disponible para gastar')
const before = await available()
console.log('Disponible antes:', before)

// 1) Alta rápida con la tecla N
await win.keyboard.press('n')
await win.getByRole('dialog', { name: 'Nuevo gasto' }).waitFor()
const dlg = dialogo()
await dlg.locator('input[inputmode="decimal"]').first().fill('12,34')
await dlg.getByPlaceholder('Ej.: Mercadona, Nómina octubre…').fill('Prueba e2e supermercado')
await dlg.getByLabel('Categoría', { exact: true }).selectOption({ index: 1 }) // la primera categoría del catálogo ("Food" en la copia de datos original)
await win.waitForTimeout(400)
await shot('01-alta')
await dlg.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(600)
const after = await available()
console.log('Disponible después:', after)
assert.notEqual(before, after, 'el disponible debe cambiar tras el alta')

// 2) Buscarlo en Movimientos
await win.evaluate(() => (window.location.hash = '#/finanzas/movimientos'))
await win.getByPlaceholder('Buscar descripción, comercio, nota, importe…').fill('e2e')
await win.waitForTimeout(900)
const row = win.locator('tr', { hasText: 'Prueba e2e supermercado' })
assert.equal(await row.count(), 1, 'el movimiento aparece en el historial')
await shot('02-busqueda')

// 3) Abrir la fila y editarlo
await row.click()
await win.getByRole('button', { name: 'Editar', exact: true }).waitFor()
await shot('03-fila-abierta')
await win.getByRole('button', { name: 'Editar', exact: true }).click()
await win.getByRole('dialog', { name: /Editar movimiento/ }).waitFor()
const edit = dialogo()
await win.waitForTimeout(500)
const amount = edit.locator('input[inputmode="decimal"]').first()
await amount.fill('20')
await win.waitForTimeout(400)
await edit.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(700)
assert.ok((await win.locator('tr', { hasText: 'Prueba e2e supermercado' }).first().innerText()).includes('-20,00'), 'el importe editado se ve en la tabla')

// 4) Transferencia con la tecla T
const beforeT = await available()
await win.keyboard.press('t')
await win.getByRole('dialog', { name: 'Nueva transferencia' }).waitFor()
const t = dialogo()
await t.locator('input[inputmode="decimal"]').first().fill('5')
// Sale de la cuenta líquida por defecto y entra en una hucha (así el disponible cambia), sea cual sea el nombre en cada base de datos
const destinos = await t.getByLabel('Entra en (destino)').locator('option').allInnerTexts()
await t.getByLabel('Entra en (destino)').selectOption({ label: destinos.find((o) => /hucha|colch/i.test(o)) ?? destinos.at(-1) })
await win.waitForTimeout(300)
await shot('04-transferencia')
await t.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(700)
const afterT = await available()
console.log('Disponible tras transferencia:', beforeT, '->', afterT)
assert.notEqual(beforeT, afterT)
await shot('05-panel-final')

// 5) Revisión de duplicados visible (el botón «Revisar ahora» de Inicio lleva aquí)
await win.evaluate(() => (window.location.hash = '#/finanzas/movimientos?vista=revision'))
await win.waitForTimeout(800)
await shot('06-revision')

const llamar = (metodo, ...args) => win.evaluate(([m, a]) => window.finanzas.call(m, a), [metodo, args])
const datos = async (metodo, ...args) => {
  const r = await llamar(metodo, ...args)
  assert.ok(r.ok, `${metodo}: ${r.error}`)
  return r.data
}
const ir = async (hash) => {
  await win.evaluate((h) => (window.location.hash = h), hash)
  await win.waitForTimeout(500)
}
const paso = (t) => console.log('-', t)

// 6) Importar Hevy: vista previa, confirmación, y una segunda vez sin duplicar
paso('importar Hevy')
const titulosHevy = ['Natación técnica', 'Core rápido', 'Torso A']
const sesionesHevy = async () => (await datos('entreno:workouts.list', {})).filter((w) => titulosHevy.includes(w.title))
const antesHevy = (await sesionesHevy()).length
await ir('#/entreno/sesiones')
const abrirImportar = async () => {
  await win.getByRole('button', { name: 'Importar de Hevy' }).first().click()
  await win.getByRole('button', { name: /Elegir archivo/ }).click() // el diálogo nativo se salta con FINANZAS_TEST_OPEN_FILE
  await win.getByLabel('Resumen de la importación').waitFor()
}
await abrirImportar()
await shot('07-hevy-vista-previa')
await win.getByRole('button', { name: /^Importar \d+ sesion/ }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(800)
const trasHevy = await sesionesHevy()
assert.equal(trasHevy.length - antesHevy, titulosHevy.length, 'se importan las sesiones del archivo')
for (const t of titulosHevy) assert.ok((await win.getByText(t, { exact: true }).count()) > 0, `«${t}» aparece en la lista de Sesiones`)
await shot('08-hevy-sesiones')
await abrirImportar()
assert.ok(await win.getByRole('button', { name: 'Nada que importar' }).isDisabled(), 'al importar otra vez no hay nada que importar')
await shot('09-hevy-segunda-vez')
await win.getByRole('button', { name: 'Cancelar' }).click()
await dialogo().waitFor({ state: 'detached' })
assert.equal((await sesionesHevy()).length, trasHevy.length, 'la segunda importación no duplica')

// 7) Constructor de gráficos: crear, guardar el panel y comprobar que sigue al recargar
paso('gráfico en un panel')
const TITULO_GRAFICO = 'Gráfico e2e'
await ir('#/finanzas')
await win.getByRole('button', { name: 'Editar panel' }).click()
await win.getByRole('button', { name: 'Añadir tarjeta' }).click()
await win.getByRole('button', { name: 'Nuevo gráfico' }).click()
await win.getByRole('dialog', { name: 'Nuevo gráfico' }).waitFor()
await win.getByLabel('Título', { exact: true }).fill(TITULO_GRAFICO)
await win.waitForTimeout(600)
await shot('10-constructor')
await win.getByRole('button', { name: 'Guardar gráfico' }).click()
await win.getByRole('dialog', { name: 'Nuevo gráfico' }).waitFor({ state: 'detached' })
await win.getByRole('button', { name: 'Hecho' }).click()
await win.getByText('Panel guardado').waitFor()
await win.reload()
await win.waitForSelector('#disponible .kpi-num')
await win.waitForTimeout(600)
assert.ok((await win.getByText(TITULO_GRAFICO).count()) > 0, 'el gráfico sigue en el panel tras recargar')
assert.ok((await datos('core:charts.list')).some((g) => g.title === TITULO_GRAFICO), 'el gráfico está guardado')
await shot('11-grafico-en-panel')

// 8) Aviso al salir de un panel editando con cambios
paso('aviso al salir del panel')
await win.getByRole('button', { name: 'Editar panel' }).click()
await win.locator('[data-card-id]').first().locator('[data-accion="despues"]').click()
await win.getByRole('link', { name: 'Movimientos' }).first().click()
await win.getByText('¿Salir sin guardar el panel?').waitFor()
await shot('12-aviso-salir')
await win.getByRole('button', { name: 'Seguir editando' }).click()
await win.getByText('¿Salir sin guardar el panel?').waitFor({ state: 'detached' })
assert.ok(win.url().endsWith('#/finanzas'), 'Seguir editando se queda en el panel')
assert.ok(await win.getByRole('region', { name: 'Edición del panel' }).isVisible(), 'sigue en modo editar')
await win.getByRole('link', { name: 'Movimientos' }).first().click()
await win.getByRole('button', { name: 'Descartar cambios' }).click()
await win.waitForURL(/#\/finanzas\/movimientos/)

// 9) Atajos de movimiento: crear, palabra clave repetida, unificar nombres (solo descripción y comercio)
paso('atajos')
const KW = 'prueba e2e'
await ir('#/finanzas/recurrentes')
await win.getByRole('tab', { name: 'Atajos' }).click()
await win.getByRole('button', { name: 'Nuevo atajo' }).first().click()
await win.getByRole('dialog', { name: 'Nuevo atajo' }).waitFor()
const formAtajo = async (nombre) => {
  const d = dialogo()
  await d.getByLabel('Nombre estándar').fill(nombre)
  await d.getByLabel('Comercio (opcional)').fill('Súper e2e SL')
  await d.getByLabel('Categoría', { exact: true }).selectOption({ index: 1 })
  await d.getByLabel('Cuenta', { exact: true }).selectOption({ index: 1 })
  await d.getByLabel('Importe habitual (opcional)').fill('7,50')
  const recurrentes = await d.getByLabel('Recurrente (opcional)').locator('option').count()
  if (recurrentes > 1) await d.getByLabel('Recurrente (opcional)').selectOption({ index: 1 })
  await d.getByLabel('Nueva palabra clave').fill(KW)
  await d.getByRole('button', { name: 'Añadir', exact: true }).click()
  return d
}
let d = await formAtajo('Súper e2e')
await shot('16-atajo-nuevo')
await d.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(500)
const atajos = await datos('finanzas:shortcuts.list')
const atajo = atajos.find((a) => a.name === 'Súper e2e')
assert.ok(atajo, 'el atajo se ha guardado')
assert.ok(atajo.keywords.map((k) => k.toLowerCase()).includes(KW), 'con su palabra clave')

// La misma palabra clave en otro atajo: aviso en el modal y no se guarda
await win.getByRole('button', { name: 'Nuevo atajo' }).first().click()
await win.getByRole('dialog', { name: 'Nuevo atajo' }).waitFor()
d = await formAtajo('Otro e2e')
await d.getByRole('button', { name: 'Guardar', exact: true }).click()
await d.getByRole('alert').first().waitFor()
await shot('17-atajo-repetido')
await d.getByRole('button', { name: 'Cancelar' }).click()
await dialogo().waitFor({ state: 'detached' })
assert.equal((await datos('finanzas:shortcuts.list')).length, atajos.length, 'el atajo repetido no se guarda')

// Unificar nombres
const sinTexto = (t) => ({ ...t, description: null, merchant: null, updatedAt: null })
const listaTx = async () => {
  const r = await datos('finanzas:tx.list', {})
  return r.rows ?? r.items ?? r
}
const txAntes = (await listaTx()).filter((t) => t.id)
const cuentasAntes = JSON.stringify(await datos('finanzas:accounts.list'))
await win.getByRole('button', { name: 'Unificar nombres de Súper e2e' }).click()
await win.getByRole('dialog', { name: 'Unificar nombres: Súper e2e' }).waitFor()
const estado = await dialogo().getByRole('status').first().innerText()
console.log('  unificar:', estado.replace(/\s+/g, ' '))
await shot('18-unificar')
await dialogo().getByRole('button', { name: /^Unificar \d+ movimiento/ }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(700)
const txDespues = await listaTx()
const cambiados = txDespues.filter((t) => t.description === 'Súper e2e')
assert.ok(cambiados.length >= 1, 'se han renombrado movimientos')
for (const t of txDespues) {
  const antes = txAntes.find((x) => x.id === t.id)
  assert.ok(antes, 'no aparecen ni desaparecen movimientos')
  if (antes.description !== t.description) assert.deepEqual(sinTexto({ ...t, updatedAt: antes.updatedAt }), sinTexto(antes), 'solo cambian la descripción y el comercio')
}
assert.equal(txDespues.length, txAntes.length)
assert.equal(JSON.stringify(await datos('finanzas:accounts.list')), cuentasAntes, 'los saldos no cambian')

// Editor de movimientos: escribir la palabra clave (sin Intro ni salir del campo) aplica el atajo tras una pausa corta
await ir('#/finanzas/movimientos')
await win.keyboard.press('n')
await win.getByRole('dialog', { name: 'Nuevo gasto' }).waitFor()
const nuevoTx = dialogo()
await nuevoTx.getByRole('combobox', { name: 'Concepto' }).fill(KW)
// La lista sale mientras se escribe y se cierra sola al aplicarse el atajo (~300 ms): no se exige para no depender del reloj
await nuevoTx.getByRole('listbox', { name: 'Sugerencias: atajos e historial' }).waitFor({ timeout: 1500 }).then(() => shot('19-sugerencias-atajo')).catch(() => {})
await nuevoTx.getByText(/Atajo «.+» aplicado/).waitFor()
assert.equal(await nuevoTx.getByRole('combobox', { name: 'Concepto' }).inputValue(), 'Súper e2e', 'la descripción pasa al nombre estándar')
assert.equal(await nuevoTx.locator('input[inputmode="decimal"]').first().inputValue(), '7,50', 'el importe del atajo se rellena')
assert.equal(await nuevoTx.getByLabel('Categoría', { exact: true }).inputValue(), atajo.categoryId, 'y la categoría')
await shot('20-atajo-aplicado')
// Deshacer devuelve el formulario a como estaba (y no se vuelve a aplicar solo), y se puede escribir otra vez
await nuevoTx.getByRole('button', { name: 'Deshacer' }).click()
assert.equal(await nuevoTx.getByRole('combobox', { name: 'Concepto' }).inputValue(), KW, 'Deshacer devuelve lo escrito')
assert.equal(await nuevoTx.locator('input[inputmode="decimal"]').first().inputValue(), '', 'y deja el importe vacío')
await win.waitForTimeout(700)
assert.equal(await nuevoTx.getByText(/Atajo «.+» aplicado/).count(), 0, 'no se reaplica solo')
await nuevoTx.getByRole('combobox', { name: 'Concepto' }).fill('')
await nuevoTx.getByRole('combobox', { name: 'Concepto' }).fill(KW)
await nuevoTx.getByText(/Atajo «.+» aplicado/).waitFor()
// La validación en vivo del formulario va con 250 ms de retraso: se espera antes de guardar
await win.waitForTimeout(700)
const idsAntes = new Set(txDespues.map((t) => t.id))
await nuevoTx.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await win.waitForTimeout(700)
const nuevo = (await listaTx()).filter((t) => !idsAntes.has(t.id))
assert.equal(nuevo.length, 1, 'se crea un movimiento')
assert.equal(nuevo[0].categoryId, atajo.categoryId)
assert.equal(nuevo[0].accountId, atajo.accountId)
assert.equal(nuevo[0].recurringId ?? null, atajo.recurringId ?? null, 'queda enlazado a su recurrente si el atajo lo tenía')

// 10) Running: distancia y tiempo, velocidad y ritmo calculados
paso('running')
const ej = async (title, category, measure) => {
  const r = await llamar('entreno:exercises.save', { title, category, measure })
  assert.ok(r.ok, r.error)
}
await ej('Carrera e2e', 'CARDIO', 'DISTANCE_DURATION')
const elegirEjercicio = async (nombre) => {
  await win.getByRole('button', { name: 'Añadir ejercicio' }).click()
  await win.getByRole('dialog', { name: 'Añadir ejercicio' }).waitFor()
  await win.getByRole('textbox', { name: 'Buscar ejercicio' }).fill(nombre)
  await dialogo().getByRole('button', { name: new RegExp(nombre) }).first().click()
  await dialogo().waitFor({ state: 'detached' })
}
await ir('#/entreno/sesiones/nueva')
await win.getByLabel('Título', { exact: true }).fill('Carrera de prueba e2e')
await elegirEjercicio('Carrera e2e')
// El modo carrera (km, velocidad y ritmo) solo se activa con el tipo de sesión Carrera: en otro tipo no hay campo de velocidad
await win.getByLabel('Tipo de sesión', { exact: true }).selectOption({ label: 'Gimnasio' })
await win.getByLabel('Distancia de serie 1 de Carrera e2e').waitFor()
assert.equal(await win.getByLabel('Velocidad de serie 1 de Carrera e2e').count(), 0, 'en una sesión de Gimnasio no sale la velocidad')
await win.getByLabel('Tipo de sesión', { exact: true }).selectOption({ label: 'Carrera' })
await win.getByLabel('Distancia de serie 1 de Carrera e2e').fill('5')
await win.getByLabel('Tiempo de serie 1 de Carrera e2e').fill('25:00')
await win.waitForTimeout(300)
const vel = await win.getByLabel('Velocidad de serie 1 de Carrera e2e').inputValue()
assert.match(vel, /^12([.,]0+)?$/, `velocidad calculada (12 km/h), sale «${vel}»`)
assert.match((await win.locator('output[aria-label="Ritmo de serie 1 de Carrera e2e"]').innerText()).trim(), /^5:00\s*\/km$/, 'ritmo 5:00 /km')
await shot('21-running-editor')
await win.getByRole('button', { name: 'Guardar sesión' }).click()
await win.waitForURL(/#\/entreno\/sesiones\/\d+$/)
await win.getByText('Velocidad media').waitFor()
const detalle = await win.locator('main').innerText().catch(() => win.innerText('body'))
assert.match(detalle, /12[.,]0\s*km\/h/, 'velocidad en el detalle')
assert.match(detalle, /5:00\s*\/km/, 'ritmo en el detalle')
await shot('22-running-detalle')

// 11) Natación: estilos que faltan, repeticiones de golpe y detalle por fases
paso('natación')
await ir('#/entreno/sesiones/nueva')
await win.getByLabel('Título', { exact: true }).fill('Natación de prueba e2e')
await win.getByLabel('Tipo de sesión', { exact: true }).selectOption({ label: 'Natación' })
await win.getByText('Faltan los estilos de natación en tu catálogo').waitFor()
await shot('23-natacion-faltan')
await win.getByRole('button', { name: 'Crear los que faltan' }).click()
await win.getByText('Faltan los estilos de natación en tu catálogo').waitFor({ state: 'detached' })
await elegirEjercicio('Crol')
const tarjetaCrol = win.locator('article[aria-label="Crol"]')
const rep = tarjetaCrol.getByRole('group', { name: 'Crear repeticiones de golpe' })
await rep.getByLabel('Repeticiones').fill('3 × 400 m')
await rep.getByLabel('Fase', { exact: true }).selectOption({ index: 2 }) // principal
await rep.getByLabel('Descanso (s)').fill('30')
await rep.getByRole('button', { name: 'Crear filas' }).click()
await win.waitForTimeout(300)
assert.equal(await tarjetaCrol.getByLabel(/^Metros de serie \d+ de Crol$/).count(), 3, 'tres filas de 400 m')
await shot('24-natacion-editor')
await win.getByRole('button', { name: 'Guardar sesión' }).click()
await win.waitForURL(/#\/entreno\/sesiones\/\d+$/)
await win.getByRole('heading', { level: 2 }).filter({ hasText: /1\.200 m/ }).waitFor()
await shot('25-natacion-detalle')

// 12) Rellenar con la rutina (natación)
paso('rellenar con la rutina')
// «Crol» vino de la importación de Hevy sin clasificar: se pone en Natación, como haría Michael en Ejercicios
const crol = (await datos('entreno:exercises.list')).find((e) => e.title === 'Crol')
assert.ok(crol, 'Crol está en el catálogo')
await datos('entreno:exercises.save', { id: crol.id, title: crol.title, category: 'SWIM', measure: crol.measure })
await win.reload() // la interfaz guarda el catálogo en caché: lo que se cambia por IPC se ve al recargar
await ir('#/entreno/plan?vista=tipos')
await win.getByRole('button', { name: 'Nuevo tipo de entreno' }).first().click()
await win.getByRole('dialog', { name: 'Nuevo tipo de entreno' }).waitFor()
const tipo = dialogo()
await tipo.getByLabel('Nombre', { exact: true }).fill('Natación e2e')
await tipo.getByLabel('Tipo de sesión', { exact: true }).selectOption({ label: 'Natación' })
const previstos = tipo.getByRole('region', { name: 'Ejercicios previstos' })
await previstos.getByLabel('Añadir ejercicio', { exact: true }).selectOption({ label: 'Crol' })
await previstos.getByRole('button', { name: 'Añadir', exact: true }).click()
await previstos.getByLabel('Series', { exact: true }).fill('3')
await previstos.getByLabel('Metros por serie').fill('400')
await previstos.getByLabel('Descanso (s)').fill('30')
await previstos.getByLabel('Fase', { exact: true }).selectOption({ index: 2 })
await shot('26-tipo-entreno')
await tipo.getByRole('button', { name: 'Guardar', exact: true }).click()
await dialogo().waitFor({ state: 'detached' })
await ir('#/entreno/sesiones/nueva')
await win.getByLabel('Título', { exact: true }).fill('Rutina de prueba e2e')
await elegirEjercicio('Carrera e2e') // algo ya puesto: saldrá la pregunta
const opcionRutina = (await win.getByLabel('Tipo de entreno (opcional)').locator('option').allInnerTexts()).find((o) => o.includes('Natación e2e'))
await win.getByLabel('Tipo de entreno (opcional)').selectOption({ label: opcionRutina })
await win.getByRole('button', { name: 'Rellenar con la rutina' }).click()
await win.getByRole('dialog', { name: 'Ya tienes ejercicios en la sesión' }).waitFor()
await shot('27-rellenar-pregunta')
await win.getByRole('button', { name: 'Reemplazar lo actual' }).click()
await win.locator('article[aria-label="Crol"]').waitFor()
assert.equal(await win.locator('article[aria-label="Carrera e2e"]').count(), 0, 'Reemplazar quita lo anterior')
assert.equal(await win.getByLabel(/^Metros de serie \d+ de Crol$/).count(), 3, 'la rutina pone 3 series de Crol')
assert.equal(await win.getByLabel('Metros de serie 1 de Crol').inputValue().then((v) => v.replace(/\D/g, '')), '400')
await shot('28-rellenar-hecho')

// 13) Asistente contra el Ollama falso
paso('asistente con Ollama falso')
const falso = await iniciarOllamaFalso()
try {
  const ajustes = await datos('core:ai.settings.save', { enabled: true, baseUrl: falso.url, model: 'qwen3:8b', think: true })
  assert.equal(ajustes.baseUrl, falso.url)
  const estado = await datos('core:ai.status')
  assert.equal(estado.state, 'ready', `el asistente está listo (${estado.message})`)
  await ir('#/finanzas')
  await win.getByRole('button', { name: 'Abrir el asistente' }).click()
  const caja = win.getByPlaceholder('Escribe tu pregunta')
  await caja.fill('¿Cuánto he gastado este mes?')
  await win.getByRole('button', { name: 'Enviar', exact: true }).click()
  await win.getByLabel('Pasos del asistente').first().waitFor()
  await win.getByText(/He usado finanzas_resumen_mes/).waitFor()
  await shot('13-asistente-lectura')

  const objetivosAntes = (await datos('finanzas:goals.list')).length
  await caja.fill('Crea un objetivo de ahorro llamado Viaje e2e de 500 euros')
  await win.getByRole('button', { name: 'Enviar', exact: true }).click()
  await win.getByRole('button', { name: 'Confirmar', exact: true }).waitFor({ timeout: 30_000 })
  await shot('14-asistente-propuesta')
  assert.equal((await datos('finanzas:goals.list')).length, objetivosAntes, 'una propuesta sin confirmar no escribe nada')
  await win.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await win.waitForTimeout(1200)
  const objetivos = await datos('finanzas:goals.list')
  assert.equal(objetivos.length, objetivosAntes + 1, 'al confirmar se escribe el objetivo')
  assert.ok(objetivos.some((o) => o.goal.name === 'Viaje e2e' && o.goal.targetCents === 50000), 'el objetivo tiene el nombre y el importe pedidos')
  await shot('15-asistente-confirmada')

  const chats = falso.peticiones
  assert.ok(chats.length >= 4, 'el modelo falso recibió las peticiones de los dos turnos')
  assert.ok(chats.every((c) => c.think === true && c.keep_alive), 'se manda think y keep_alive')
  assert.ok(!chats[0].herramientas.some((n) => n.startsWith('entreno_')), 'una pregunta de dinero no lleva herramientas de Entreno')
} finally {
  await falso.cerrar()
}

console.log('ERRORES', JSON.stringify(errors))
assert.equal(errors.length, 0, 'sin errores en la consola')
await app.close()
console.log('E2E OK')
