# CLAUDE.md — Finanzas (evolución a panel de vida)

App de escritorio para Windows, un solo usuario (Michael), datos 100 % locales. Hoy tiene la sección **Finanzas** y está evolucionando a un panel de vida con una segunda sección, **Entreno**. El plan completo está en `docs/EVOLUCION.md`: léelo antes de cualquier tarea.

## Stack

Electron 44 · React 19 · TypeScript · Tailwind 4 · Recharts · SQLite con sql.js (WASM) · Zod · ExcelJS · Vitest · electron-builder (NSIS) · GitHub Actions.

## Comandos

```bash
npm install
npm run dev        # app en desarrollo, sobre una copia nueva de los datos reales
npm run dev:conservar  # igual, con la copia de la última vez
npm test           # Vitest
npm run typecheck  # obligatorio antes de cada commit
npm run build
```

`npm run dev` (`scripts/dev.mjs`) copia la base real a `%APPDATA%\Finanzas-dev` y trabaja ahí, sin el `.env` (no usa el bot). Tiene datos reales: no se lee ni se lleva al repo. Con `FINANZAS_DATA_DIR=<carpeta>` se usa esa carpeta. `npm run dev:real` abre los datos reales: nunca sin una copia de seguridad hecha ese mismo día.

### Test dorado de finanzas

- `npm test` ejecuta siempre el dorado sintético (`tests/golden-finanzas.test.ts`, datos inventados) y, si existe la línea base, el dorado real (`tests/golden-finanzas.local.test.ts`).
- La línea base real (copia congelada de la base, `golden.json` y `meta.json`) vive fuera del repo: `%APPDATA%\Finanzas-golden`, o la carpeta de `FINANZAS_GOLDEN_DIR`. Se crea con `npm run golden:capture`, que solo lee la base original.
- **Se captura en `main` al empezar una fase y no se vuelve a capturar durante ella.** Si el dorado falla, el resultado cambió: no se recaptura ni se edita la instantánea, se avisa al orquestador.
- Nadie imprime ni copia al repo el contenido de esa carpeta. Si el dorado real falla, la salida solo nombra las claves que difieren; el detalle queda en `ultimo-diff.json` dentro de la carpeta.
- Si cambia a propósito la estructura de lo que cubre el dorado (por ejemplo, un handler nuevo), se regenera el sintético con `npm run golden:update` y se explica en el PR.

## Reglas que no se rompen

1. **El nombre sigue siendo "Finanzas"** durante toda la evolución. No renombres nada (app, repo, appId, carpeta de datos, variables `FINANZAS_*`). El cambio de nombre es un parche aparte. Si añades un sitio nuevo donde aparece el nombre, apúntalo en `docs/NOMBRE_APP.md` (el agente `registro-nombre` lo mantiene).
2. **La lógica financiera no cambia.** Mover código de sitio sí; cambiar resultados no. El test dorado de finanzas (`tests/golden-finanzas.local.test.ts`) debe dar exactamente las mismas cifras antes y después de cada fase.
3. **Todas las escrituras en la base de datos pasan por la cola de escritura** (`src/main/core/writeQueue.ts`). Ningún servicio, importador ni herramienta de IA llama a `db.save()` ni escribe fuera de la cola. Lecturas: libres, desde el estado en memoria.
4. **Dinero en céntimos enteros**; cantidades y precios de inversión con decimal.js. Pesos en kg con decimales, duraciones en segundos enteros, distancias en km.
5. **Migraciones solo hacia delante**, una por cambio, nunca editar una migración ya publicada. Antes de aplicar migraciones, la app hace copia de seguridad automática.
6. **Tablas nuevas con prefijo**: `trn_` (entreno), `core_` (núcleo compartido). Las tablas de finanzas no se renombran.
7. **Privacidad**: el repo es público. Nada de datos reales, capturas con datos reales, `.env` ni archivos de Hevy en el repo. Las claves van en un `.env` fuera del repo (en la carpeta de datos), y `.env` está en `.gitignore`.
8. **IA solo local** (Ollama en `localhost`). Ninguna llamada a APIs externas de IA. El servidor MCP antiguo se eliminó en F6; el asistente local vive en `src/main/core/ai/` y solo `ollama.ts` habla por la red. **Única excepción (F8)**: `src/main/core/reminders/telegram.ts` envía los recordatorios, solo a `https://api.telegram.org` y sin seguir redirecciones. Los mensajes son el texto que escribe Michael, sin datos de la base, y nada de lo que llega desde Telegram toca datos financieros. Lo comprueba `tests/core/reglas.test.ts`.
9. **Todo lo configurable es editable desde la app**: catálogos, objetivos, planes, gráficos, parámetros de métricas.
10. Interfaz y textos en **español de España**, tono cercano y claro.

## Arquitectura objetivo

```
src/shared/            Tipos, dinero, fechas, validación común
src/main/core/         Núcleo: db, cola de escritura, registro de módulos, backups, import/export, IA local, gráficos
src/main/modules/finanzas/   Servicios de finanzas (movidos, sin cambiar lógica)
src/main/modules/entreno/    Servicios de entreno
src/shared/modules/<módulo>/ Lógica pura de cada módulo (funciones puras y testeadas)
src/renderer/src/core/       Shell, navegación, sistema de diseño, constructor de gráficos, panel de IA
src/renderer/src/modules/<módulo>/  Páginas de cada módulo
```

La interfaz nunca toca la base de datos: pide datos al proceso principal por IPC.

## Cómo se trabaja

- Una fase = una rama `evolucion/fN-<tema>` = un PR. Michael revisa, prueba en Windows y hace merge.
- Orquestador en la sesión principal (Opus 5.5). Delega en los agentes de `.claude/agents/`. **Al lanzar un agente, pásale explícitamente el `effort` de la tabla de `docs/EVOLUCION.md`** (no te fíes solo del frontmatter).
- Búsquedas y tareas mecánicas → effort bajo. Código nuevo y revisión → effort alto.
- Cada PR termina con: tests en verde, typecheck limpio, revisión del agente `revisor` y una nota en `docs/CHANGELOG.md`.
- No publiques versiones (tags) sin que Michael lo pida: la app instalada se actualiza sola.
- Si una decisión no está en `docs/EVOLUCION.md` y no se puede deshacer fácilmente, pregunta a Michael antes.

### Cómo ha funcionado en F3–F5 (síguelo)

- **Plan**: modo plan, explora con `explorador` (haiku · low) y pregunta a Michael solo lo que cambia el diseño. Michael suele **editar el plan y devolverlo al rechazar**: ese texto pasa a ser el plan aprobado, se guarda tal cual en el archivo de plan y no se reinterpreta.
- **Contrato primero**: si dos agentes trabajan en paralelo sobre la misma frontera (tipos, IPC, componentes), el orquestador escribe y sube antes un archivo de tipos compartido (como `src/shared/core/metrics-types.ts` en F5) y los dos compilan contra él.
- **Los agentes no hacen commits.** El orquestador revisa el diff, pasa `npm run typecheck`, `npm test` y los dorados, y hace un commit por etapa (`F<N> etapa 1A: …`), solo con los archivos de esa etapa si hay otro agente trabajando.
  - Si otro agente tiene el árbol a medias, en F6 se verificó cada etapa en una worktree temporal de `HEAD` dentro del scratchpad, con solo los archivos de esa etapa y `node_modules` enlazado con una unión (`mklink /J`).
  - Al acabar, se quita primero la unión (`rmdir`) y luego `git worktree remove --force`, para no borrar el `node_modules` real.
- **Encargos a agentes**: autocontenidos (qué leer, qué archivos son suyos y cuáles no tocar, qué agentes trabajan a la vez, verificación e informe con extensión máxima). Para continuar o corregir, `SendMessage` al mismo agente, que conserva el contexto. Si un agente se corta por el límite de uso, se le reanuda con `SendMessage` cuando se restablece, sin empezar otro.
- **Antes de cerrar**: `tests` cubre huecos (sin tocar producción), `revisor` revisa la rama entera, los arreglos los hace el agente dueño de cada parte, `registro-nombre` actualiza `docs/NOMBRE_APP.md`, y el orquestador escribe `docs/CHANGELOG.md` y la sección «Cómo quedó tras F<N>» de `docs/EVOLUCION.md`.
- **PR**: `gh` no está instalado. Se sube la rama y se da a Michael el enlace `https://github.com/miluclash/finanzas-app/pull/new/<rama>` con título y texto listos.
- **Pruebas en Windows**: recuérdale que reinicie `npm run dev`, porque no recarga el proceso principal (un error «Método desconocido» casi siempre es eso).
- **Dorado real**: `%APPDATA%\Finanzas-golden` se capturó en F0 y sigue valiendo. No se recaptura con `--force` sin que Michael lo pida.
- **Publicar** (solo si Michael lo pide): rama `version/X.Y.Z` con `npm version X.Y.Z --no-git-tag-version` y la nota en el CHANGELOG. Michael hace el merge y pulsa «Run workflow» en GitHub Actions, que compila y publica el release.
