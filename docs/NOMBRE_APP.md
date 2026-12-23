# Dónde se usa el nombre de la app

Inventario de todos los sitios donde aparece "Finanzas" / "finanzas" como **nombre de la app** (no como nombre del módulo de finanzas). Sirve para el parche de cambio de nombre y para cualquier cambio futuro.

Lo mantiene el agente `registro-nombre`. Regla: si una tarea añade un sitio nuevo con el nombre de la app, se apunta aquí en el mismo PR.

Última revisión: F8 cierre (19/12/2026), versión 1.0.1, commit `4e12994` (rama `evolucion/f8-recordatorios`). Se añaden el título de ventana y tooltip de la bandeja (`APP_TITLE`), el texto de la migración 1005 y las pruebas de recordatorios. Antes: F7 cierre (06/12/2026), versión 0.7.0, commit `65651dd`.

## Cómo regenerar el inventario

```bash
git grep -n -i "finanzas" -- . ':!package-lock.json' ':!docs/NOMBRE_APP.md'
```

Después hay que separar a mano lo que es nombre de la app de lo que es el módulo de Finanzas (que se queda como está, ver la última sección).

## Inventario

### Críticos: cambiarlos rompe datos o actualizaciones

| Archivo | Qué | Riesgo al cambiarlo |
|---|---|---|
| `electron-builder.yml` | `appId: com.miluclash.finanzas` (línea 1) | Windows lo trata como otra app: instalación nueva, no actualización |
| `src/main/index.ts` | `app.setAppUserModelId('com.miluclash.finanzas')` (línea 403) | Debe coincidir con el appId (notificaciones, barra de tareas) |
| `src/main/index.ts` | Carpeta de datos `path.join(app.getPath('appData'), 'Finanzas')` (línea 44) | La app arrancaría sin datos. Hace falta migrar `%APPDATA%\Finanzas` |
| `src/main/index.ts` | Archivo `finanzas.sqlite` (línea 213) | Igual que el anterior |
| `electron-builder.yml` | `publish.repo: finanzas-app` (línea 39) | Si se renombra el repo de GitHub, el autoupdater busca releases en el sitio viejo |
| `src/main/core/updater.ts` | Comentario sobre `%APPDATA%\Finanzas` (línea 3) | Solo documentación. Antes estaba en `src/main/updater.ts` |
| `scripts/golden-capture.mjs` | Lee `%APPDATA%\Finanzas\finanzas.sqlite` como origen de la captura (líneas 6, 23-24, 48 y 66; salvo `FINANZAS_DATA_DIR`) | Si cambia la carpeta de datos, hay que cambiar también este script |
| `scripts/dev.mjs`, `tests/dev-copia.test.ts`, `src/main/index.ts` (`APP_TITLE`), `CLAUDE.md`, `README.md` | `npm run dev` lee `%APPDATA%\Finanzas` y crea `%APPDATA%\Finanzas-dev`; título «Finanzas (pruebas)» | Cambiar las dos carpetas y el título a la vez que la carpeta de datos |
| `tests/golden-finanzas.local.test.ts` | Carpeta dorada `%APPDATA%\Finanzas-golden` (con `finanzas.sqlite`, `meta.json` y `golden.json`, líneas 5 y 17), fuera del repo | Si la app cambia de nombre, hay que mover esa carpeta o recapturar la línea base |

### Variables de entorno

| Variable | Dónde |
|---|---|
| `FINANZAS_DATA_DIR` | `src/main/index.ts` (43), `src/main/core/updater.ts` (43), `scripts/e2e.mjs` (2, 8, 31), `scripts/ai-bateria.mjs` (15, 17, 196), `scripts/datos-prueba.mjs` (20-29), `scripts/screenshots.mjs` (5 y 37), `scripts/golden-capture.mjs` (6, 23 y 66), `scripts/dev.mjs`, `tests/core/reglas.test.ts` (126-127: fija qué archivos la leen), `CLAUDE.md` (19), `README.md` (167-168, 172) |
| `FINANZAS_DATOS_PRUEBA_DIR` | `tests/datos-prueba.local.test.ts` (4 y 13, comentarios en 3-5; nueva en F2), `scripts/e2e.mjs` (44: la pasa a la prueba de datos de prueba). Solo para el test de datos de prueba y el e2e |
| `FINANZAS_TEST_OPEN_FILE` | `src/main/index.ts` (190), `scripts/e2e.mjs` (54 y 160 comentario). Nueva en F7 (e2e): salta el diálogo nativo de abrir archivo |
| `FINANZAS_GOLDEN_DIR` | `tests/golden-finanzas.local.test.ts` (5 y 17), `scripts/golden-capture.mjs` (6, 24 y 100), `scripts/datos-prueba.mjs` (26: lista de carpetas prohibidas), `CLAUDE.md` (24), `docs/CHANGELOG.md` (11) |
| `FINANZAS_GOLDEN_UPDATE` | `tests/golden-finanzas.local.test.ts` (22), `scripts/golden-capture.mjs` (100) (variable interna: `1` = modo captura) |
| `FINANZAS_HEVY_FILE` | `tests/hevy-real.local.test.ts` (1-2 comentarios, 13). Nueva en F3. Solo para la prueba con el CSV real de Hevy, que nunca va al repo |

### Visibles para el usuario

| Archivo | Qué |
|---|---|
| `package.json` | `name: finanzas-app` (línea 2), `productName: Finanzas` (línea 3), `description` (línea 5) |
| `electron-builder.yml` | `productName` (línea 2), `artifactName: Finanzas-Setup-${version}` (línea 23), `shortcutName` (línea 30) |
| `src/main/index.ts` | Constante `APP_TITLE = 'Finanzas'` (línea 78; «Finanzas (pruebas)» con datos aparte): título de la ventana principal y tooltip de la bandeja (F8). Título de los diálogos `mostrarDialogo` de aviso y de reintento (líneas 319 y 333) y del error al abrir la base de datos (línea 408). El `showMessageBoxSync` está en el helper de la línea 312 |
| `src/main/core/coreMigrations.ts` | Texto inicial del recordatorio semanal «Recuerda hacer la verificación de saldos de las cuentas de Finanzas» (migración 1005, línea 45). Nuevo en F8. La migración está publicada: no se edita. Si Michael no ha cambiado el texto, el parche de nombre añade una migración nueva que lo actualiza |
| `src/renderer/index.html` | `<title>` (línea 10) |
| `src/renderer/src/core/shell/Sidebar.tsx` | Cabecera de la barra lateral: texto «Finanzas» (línea 64, visible con la barra desplegada). Antes estaba en `src/renderer/src/components/Layout.tsx` (línea 60) |
| `src/renderer/src/modules/finanzas/Welcome.tsx` | Pantalla de bienvenida: título `<h1>Finanzas</h1>` (línea 23). Antes estaba en `src/renderer/src/pages/Welcome.tsx` (línea 18). Vive en la carpeta del módulo, pero el texto es el nombre de la app |
| `.github/workflows/build.yml` | Nombre del artefacto (46), título de la release (53), texto de la release (61-62) |
| `README.md` | Título (1), instrucciones de descarga (21), rutas de datos y copias (132-133 y 140, reescrito en F7), ruta de la carpeta dorada (177) |
| `docs/ESPECIFICACION.md` | Ruta de datos (34) |
| `design/maquetas/index.html` | `<title>Finanzas · maquetas de diseño</title>` (línea 6). Solo maquetas de diseño, no se distribuyen |
| `design/maquetas/src/pantallas/Sistema.tsx` | Texto «Finanzas · tokens.css» en la pantalla de sistema de la maqueta (línea 31). Solo maquetas |

### Internos

| Archivo | Qué |
|---|---|
| `src/main/core/backup.ts` | Nombre de las copias `finanzas-<fecha>-<tipo>.sqlite` (67), que incluye los tipos nuevos `antes-de-migrar` y `sin-guardar`; filtro de copias automáticas `finanzas-<fecha>` (93) |
| `src/main/modules/finanzas/exports.ts` | Identificador `app: 'finanzas-app'` en las exportaciones JSON (línea 24; se valida al importar, línea 41: cambiarlo impide restaurar exportaciones antiguas); `wb.creator = 'Finanzas'` en Excel (línea 90) |
| `src/main/modules/finanzas/handlers.ts` | Nombres de archivo por defecto de la exportación `finanzas-<fecha>.json` y `.xlsx` (líneas 164 y 171) |
| `src/main/core/handlers.ts` | Filtro «Copia de Finanzas» del diálogo de restauración (línea 119, visible) |
| `src/main/index.ts` | Comentario de la carpeta de datos (línea 40) |
| `src/renderer/src/core/shell/theme.ts` | Clave de caché del tema en localStorage `finanzas-tema` (línea 10), para evitar destello al arrancar. Cambiarla solo invalida la caché, no los datos |
| `src/renderer/src/core/shell/AppShell.tsx` | Claves de localStorage `finanzas-barra-plegada` (línea 11) y `finanzas-asistente-ancho` (línea 12): preferencias de interfaz. `scripts/screenshots.mjs` (53) usa `finanzas-barra-plegada` y debe cambiar a la vez |
| `src/renderer/src/modules/finanzas/Transactions.tsx` | Clave de localStorage `finanzas-densidad-tabla` (línea 39): densidad elegida en la tabla de movimientos |
| `src/renderer/src/env.d.ts` (3 y 22), `src/renderer/src/lib/api.ts` (18), `src/preload/index.ts` (24), `src/renderer/src/core/shell/UpdateFooter.tsx` (13 y 29), `src/renderer/src/core/shell/theme.ts` (33) | Puente `window.finanzas` (nombre interno del bridge de IPC) y su tipo `FinanzasBridge`. `Layout.tsx` y `components/UpdateFooter.tsx` ya no existen: el puente se usa ahora desde `core/shell/` |
| `.claude/agents/arquitecto-datos.md` | Línea 8: «app Finanzas» (el resto de agentes solo nombra el módulo) |
| `CLAUDE.md`, `docs/EVOLUCION.md`, `docs/PROMPT_ARRANQUE.md`, `docs/CHANGELOG.md` | Documentación: título, carpeta de datos, variables y regla del nombre. Solo documentación |
| `.gitignore` | Patrón `Finanzas-golden/` (línea 22; carpeta de la línea base del test dorado, fuera del repo) |
| `scripts/e2e.mjs`, `scripts/ai-bateria.mjs`, `scripts/datos-prueba.mjs` | Scripts de prueba. Comentarios y comprobaciones que nombran `%APPDATA%\Finanzas` (e2e línea 11; datos-prueba líneas 3 y 26: se niegan a usar esa carpeta) y la base `finanzas.sqlite` de prueba (e2e líneas 33-39). Solo scripts, no se distribuyen |
| `tests/persistence.test.ts`, `tests/core/registro.test.ts`, `tests/core/restaurar.test.ts`, `tests/core/arranque.test.ts`, `tests/core/writeQueue*.test.ts` | Nombres de carpetas temporales `finanzas-*` y del archivo `finanzas.sqlite` en tests |
| `tests/golden/sintetico.golden.json` | `"app": "finanzas-app"` en la instantánea sintética (línea 7138). Si cambia el identificador, regenerar con `npm run golden:update` y explicarlo en el PR |
| `src/main/modules/entreno/exports.ts` | `ENTRENO_JSON_APP = 'finanzas-entreno'` (línea 17; comentario en 16). Marca de las exportaciones JSON de Entreno, que se valida al restaurar. Nuevo en F3. Cambiarlo impide restaurar exportaciones antiguas, salvo que se acepten los dos valores. Su comentario menciona `finanzas-app` (el de Finanzas) |
| `tests/entreno/importacion.test.ts` | `app: 'finanzas-entreno'` y `app: 'finanzas-app'` en JSON de prueba (líneas 260-262 y 285), y carpeta temporal `finanzas-hevy-test-` (14). Nuevo en F3 |
| `tests/entreno/cola-copias-borrado.test.ts`, `tests/entreno/migraciones.test.ts` | Carpetas temporales `finanzas-f3-huecos-` (14) y `finanzas-entreno-` (19), y archivo `finanzas.sqlite` en tests. Nuevo en F3 |
| `tests/core/migracion-datos-arranque.test.ts`, `tests/entreno/migracion-2006.test.ts`, `tests/entreno/planificacion.test.ts`, `tests/entreno/bloques-objetivos.test.ts` | Carpetas temporales `finanzas-mig-datos-`, `finanzas-2006-`, `finanzas-plan-` y `finanzas-f4-` (en `os.tmpdir()`), y archivo `finanzas.sqlite` en tests. Nuevo en F4 |
| `tests/core/graficos-integracion.test.ts`, `tests/core/graficos-migraciones.test.ts` | Carpetas temporales `finanzas-f5i-` (línea 27) y `finanzas-f5-` (línea 17, en `os.tmpdir()`), y archivo `finanzas.sqlite` en tests (línea 69 de migraciones). Nuevo en F5 |
| `tests/core/ia-migraciones.test.ts` | Carpeta temporal `finanzas-f6-` (línea 21, en `os.tmpdir()`) y archivo `finanzas.sqlite` (línea 73). Nuevo en F6 |
| `tests/core/recordatorios-migracion.test.ts`, `tests/core/recordatorios-telegram.test.ts` | Carpetas temporales `finanzas-f8-` (línea 24) y `finanzas-env-` (telegram, línea 548), y el texto «Recuerda hacer la verificación de saldos de las cuentas de Finanzas (atrasado)» (línea 503), archivo `finanzas.sqlite` (línea 79), y el texto de recordatorio de prueba «…cuentas de Finanzas» (línea 70). Nuevo en F8 |
| `tests/core/recordatorios-huecos.test.ts` | Carpeta temporal `finanzas-env2-` (línea 43, en `os.tmpdir()`). Nuevo en F8 (cierre) |
| `tests/hevy-real.local.test.ts` | Carpeta por defecto `%USERPROFILE%\Finanzas-hevy\` con los CSV de Hevy (línea 15), fuera del repo. Es una carpeta del usuario, no de la app: cambiar el nombre de la app no la afecta. Nuevo en F3 |

## Del módulo Finanzas (no se renombra)

Estos sitios usan "finanzas" como id o nombre de la sección Finanzas, no como nombre de la app. El parche de cambio de nombre **no** debe tocarlos.

| Archivo | Qué |
|---|---|
| `src/main/modules/finanzas/index.ts` | `id: 'finanzas'` (línea 10) y `name: 'Finanzas'` (línea 11): nombre de la sección Finanzas, no de la app |
| `src/main/core/migrations.ts` | Rango de versiones del módulo `finanzas: [1, 999]` (línea 20) |
| `src/main/core/writeQueue.ts` | Etiquetas de la cola `finanzas:<acción>` (línea 4) |
| `src/main/modules/finanzas/handlers.ts` | Etiqueta de escritura `finanzas:<handler>` (línea 53) |
| Métodos IPC `finanzas:<acción>` | `src/main/modules/finanzas/handlers.ts`, `src/renderer/src/modules/finanzas/*.tsx`, `src/renderer/src/core/ajustes/*.tsx`, `src/renderer/src/core/inicio/Inicio.tsx`, `src/renderer/src/core/shell/theme.ts`, `src/renderer/src/lib/catalog.ts`, `tests/golden/collect.ts` |
| Comprobaciones de recordatorios del módulo | `src/main/modules/finanzas/reminderChecks.ts` (id `finanzas.recurrenteCubierta`); `src/renderer/src/core/ajustes/Recordatorios.tsx` (línea 638: «regla recurrente… en Recurrentes (Finanzas)», nombre de la sección). Nuevo en F8 |
| `src/shared/core/reminders-types.ts` | Comentario (línea 29) que nombra `finanzas.recurrenteCubierta`. Solo documentación del módulo |
| Rutas, ids y nombres de módulo | `src/main/modules/finanzas/`, `src/shared/modules/finanzas/`, `src/renderer/src/modules/finanzas/`, `src/renderer/src/core/shell/nav.ts` (`SECCIONES.finanzas`, rutas `/finanzas`), `src/renderer/src/core/shell/CommandPalette.tsx` (ids `finanzas-<sección>`), `src/renderer/src/core/shell/AppShell.tsx` (estado `finanzas` del menú), `src/renderer/src/core/inicio/Inicio.tsx` (tarjeta «Finanzas»), `src/main/app.ts` (`finanzasModule`), `tests/*finanzas*` (p. ej. `golden-finanzas.test.ts`) |
| Maquetas y capturas de módulo | `design/maquetas/` (rutas `#/finanzas`, `data-module="finanzas"`), `scripts/maquetas-capturas.mjs` (rutas `#/finanzas` y slugs `finanzas-*` de las capturas), `scripts/contrastes.mjs` y `design/maquetas/contrastes.mjs` (id del módulo) |

## Checklist del parche de cambio de nombre

1. Copia de seguridad manual de `%APPDATA%\Finanzas`.
2. Decidir si se cambia el `appId` (recomendado **no** cambiarlo: el usuario no lo ve y evita reinstalar).
3. Al arrancar, si existe `%APPDATA%\Finanzas` y no existe la carpeta nueva, migrarla (copiar, verificar, y dejar la vieja hasta confirmar).
4. Mantener `FINANZAS_DATA_DIR` como alias durante una versión.
5. Si se renombra el repo de GitHub, actualizar `publish.repo` y comprobar que GitHub redirige las releases.
6. Cambiar textos visibles, workflow y README.
7. Regenerar este inventario y dejarlo en cero pendientes, sin tocar la sección de módulo Finanzas.
