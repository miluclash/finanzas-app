// Prueba de extremo a extremo sobre la app compilada (F7).
// Finanzas: alta, búsqueda, edición, transferencia y recálculo. Después: importar Hevy (con vista previa y sin
// duplicar), crear un gráfico en un panel, aviso al salir de un panel editando, y el asistente contra el
// Ollama falso (scripts/ollama-falso.mjs): pasos visibles, propuesta, confirmar y comprobar que se escribió.
//
// Uso (Windows; en Linux sin pantalla, anteponer `xvfb-run`):
//   npm run build
//   FINANZAS_DATA_DIR=<carpeta de datos de prueba NUEVA> npm run e2e [-- <carpeta-capturas>]
// Escribe en esa base (movimientos, sesiones, un gráfico, un objetivo): usa una carpeta desechable, nunca los
// datos reales. Las capturas van a <carpeta-capturas> (por defecto test-output/e2e, ignorada por git).
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { exigirDatosDePrueba } from './datos-prueba.mjs'
import { iniciarOllamaFalso } from './ollama-falso.mjs'

exigirDatosDePrueba('e2e')
const require = createRequire(import.meta.url)
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_HEVY = path.join(RAIZ, 'tests', 'fixtures', 'hevy-ficticio-sesiones.csv')
const out = process.argv[2] ?? 'test-output/e2e'
fs.mkdirSync(out, { recursive: true })
const app = await electron.launch({ executablePath: require('electron'), args: ['--no-sandbox', RAIZ], env: { ...process.env, FINANZAS_TEST_OPEN_FILE: FIXTURE_HEVY } })
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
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

// 9) Asistente contra el Ollama falso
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
