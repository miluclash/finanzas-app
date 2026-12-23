# Finanzas

App de escritorio para Windows con dos secciones:

- **Finanzas**: cuentas, movimientos, presupuestos, objetivos, inversiones y patrimonio.
- **Entreno**: sesiones importadas de Hevy o apuntadas a mano, con plan semanal, objetivos, récords y métricas.

Tiene además:

- gráficos y paneles que montas tú;
- un asistente de IA que funciona en tu propio equipo.

Es para un solo usuario y todo se guarda en local. No se conecta a ningún banco ni a ningún servicio en la nube.

- **Plan de la evolución y decisiones:** [`docs/EVOLUCION.md`](docs/EVOLUCION.md)
- **Cambios de cada versión:** [`docs/CHANGELOG.md`](docs/CHANGELOG.md)
- **Problemas conocidos:** [`docs/PROBLEMAS.md`](docs/PROBLEMAS.md)

## Instalar (Windows)

1. Descarga `Finanzas-Setup-x.y.z.exe` desde **Releases**, en GitHub.
2. Ejecútalo. El instalador no está firmado, así que Windows puede mostrar «Windows protegió su PC». Pulsa **Más información → Ejecutar de todas formas**.
3. La primera vez que abras la app puedes elegir entre:
   - **Importar mi FINANCIAL_MASTER.xlsx**: verás una vista previa antes de importar nada.
   - **Empezar de cero**.

**Actualizaciones.** La app busca una versión nueva al abrirse y cada 6 horas. Si la encuentra:

- la descarga en segundo plano;
- hace una copia de seguridad;
- la instala al cerrar la app.

Mientras tanto, en la barra lateral aparece *Reiniciar y actualizar*. Tus datos no se tocan.

## Qué hace cada parte

### Inicio

Un panel de vida que mezcla tarjetas de Finanzas y de Entreno. Con **Editar panel** puedes:

- añadir, quitar, mover y cambiar de tamaño las tarjetas;
- volver al diseño por defecto.

Si cambias de página con cambios sin guardar, la app te pregunta antes (al cerrar la ventana, no).

### Finanzas

- **Movimientos**:
  - alta rápida con sugerencias del historial, edición, anulación y borrado;
  - transferencias de dos apuntes que siempre cuadran;
  - reembolsos que restan de su categoría;
  - detección de duplicados.
- **Atajos** (en *Recurrentes*): el nombre estándar de un gasto o ingreso habitual con sus palabras clave.
  - Al escribir una palabra clave (por ejemplo, «gym») en un movimiento nuevo, se rellenan la descripción, el comercio, la categoría, la cuenta, el importe y el recurrente.
  - **Unificar nombres** renombra los movimientos antiguos que se escribieron de varias formas. Antes enseña una vista previa y solo cambia el texto, nunca los importes.
- **Cuentas**:
  - saldo calculado desde la apertura;
  - verificación con el saldo del banco: cuenta los movimientos hasta la fecha que pones, incluidos los futuros si eliges esa fecha.
- **Panel**: disponible para gastar, liquidez, patrimonio, inversiones, cifras del mes, avisos y próximos cargos.
- **Presupuestos** por mes y categoría, y control mensual de gastos fijos, variables y extraordinarios.
- **Recurrentes** con su próxima fecha, emparejados con los movimientos reales, y aviso de los cargos sin registrar.
- **Objetivos** de ahorro con hucha o reservas, ritmo y aportación necesaria.
- **Patrimonio** mes a mes y **previsión** a 12 meses con escenarios.
- **Inversiones**:
  - activos y operaciones;
  - precios manuales, coste medio o FIFO, y plusvalías;
  - reparto objetivo por bloques.
  - Importa el CSV de Trade Republic (*Inversiones → Importar de Trade Republic*).

### Entreno

- **Sesiones**:
  - importadas de Hevy o apuntadas a mano;
  - cada serie se apunta con lo que mide su ejercicio: peso y repeticiones, tiempo, o distancia y tiempo.
- **Running** (sesiones de tipo Carrera): apunta dos de estos tres datos y la app calcula el tercero:
  - distancia;
  - tiempo;
  - velocidad.

  Verás la velocidad (km/h) y el ritmo (min/km).
- **Natación**:
  - por fases (calentamiento, principal y vuelta a la calma), con metros, estilo, descanso y notas;
  - «3 × 400 m» crea las tres series de golpe;
  - no se guardan tiempos de nado.
- **Rutinas** (tipos de entreno): ejercicios previstos con series, repeticiones, distancia, descanso y fase. **Rellenar con la rutina** carga una rutina en una sesión nueva.
- **Plan**: boceto semanal y plan de cada semana, comparados con lo que hiciste (adherencia).
- **Objetivos y eventos** (por ejemplo, HYROX), con su ritmo y una estimación de cuándo llegarías.
- **Ejercicios**: catálogo editable con categoría, qué se mide, grupos musculares y alias de Hevy.

### Gráficos y paneles

- El constructor de gráficos sirve para cualquier métrica de los dos módulos. Puedes elegir:
  - la agrupación (día, semana, mes o año);
  - el rango de fechas y los filtros;
  - el tipo de gráfico;
  - si comparar con el periodo anterior;
  - una línea de objetivo.
- Cada módulo tiene su panel editable, y el Inicio mezcla los dos.

### Asistente (IA local)

Un modelo de IA que funciona en tu equipo con [Ollama](https://ollama.com). La app solo habla con Ollama en `localhost`, así que nada sale de tu equipo.

- Responde preguntas sobre tus datos de Finanzas y de Entreno usando las mismas cifras que ves en la app.
- Mientras responde, ves qué consulta paso a paso, su razonamiento (plegado) y si está cargando el modelo.
- Entiende «hoy», «mañana» o «el lunes» y está instruido para no pedirte la fecha (aunque depende del modelo).
- Puede **proponer** cambios: un movimiento, un objetivo, el plan de la semana o un gráfico, entre otros. Solo se aplican cuando pulsas **Confirmar**.
- Las **sugerencias** (revisión semanal de entreno y avisos de finanzas) funcionan aunque Ollama esté apagado.
- Si Ollama no está arrancado, la app funciona igual y el panel lo dice.

**Cómo ponerlo en marcha:**

1. Instala Ollama para Windows desde [ollama.com](https://ollama.com).
2. Descarga el modelo por defecto con `ollama pull qwen3.5:9b`. Necesita unos 7 GB y va bien con una GPU de 8 GB.
3. En *Ajustes y datos → Asistente* comprueba la dirección (por defecto `http://localhost:11434`). Allí también eliges:
   - el modelo;
   - si quieres que razone antes de responder;
   - cuánto tiempo sigue el modelo cargado tras responder.

### Recordatorios en el móvil (Telegram)

La app te avisa en Telegram de lo que no quieres olvidar: la transferencia a Inversiones, el plan de inversión del mes o la verificación semanal de saldos.

- Cada recordatorio es mensual (a partir de un día, y repite a diario hasta que lo marcas como hecho) o semanal, a la hora que elijas.
- Los mensajes llevan los botones **Leído**, **Hecho** y **Recordar mañana**. Nada de lo que pulsas en el móvil toca tus datos financieros.
- Un recordatorio mensual puede no avisar si la transferencia recurrente que elijas ya está apuntada ese mes.
- Si el PC estaba apagado a la hora del aviso, se envía al encenderlo, marcado «(atrasado)», siempre que siga dentro de su mes o de su semana.
- Para que los avisos salgan con la ventana cerrada, activa la bandeja y, si quieres, que la app se abra al iniciar Windows.

**Privacidad.** Telegram puede leer los mensajes de los bots, así que la app solo envía el texto que escribes tú, sin importes ni datos de la base. No pongas datos personales en ese texto.

**Cómo ponerlo en marcha:**

1. En Telegram, abre una conversación con **@BotFather**, envía `/newbot` y sigue los pasos (nombre y usuario del bot). Te dará un **token**.
2. En *Ajustes y datos → Recordatorios*, pega el token y guárdalo. Se guarda en el archivo `.env` de tu carpeta de datos, no en la base ni en el repositorio.
3. Pulsa **Vincular** y envía a tu bot el mensaje `/start CÓDIGO` con el código que te muestra la app (vale 10 minutos).
4. Pulsa **Enviar mensaje de prueba** para comprobar que llega.

## Importar de Hevy

1. En la app Hevy: **Perfil → Ajustes → Export & Import Data → Export Workouts**. Guarda el archivo (CSV, TSV o XLSX).
2. En la app: busca «Importar de Hevy» con **Ctrl K**, o ve a *Ajustes y datos → Entreno*.
3. Revisa la vista previa (sesiones nuevas, repetidas y errores) y confirma.

Puedes importar el mismo archivo, o uno más nuevo, tantas veces como quieras: lo que ya estaba no se duplica.

## Dónde están tus datos

| Qué | Dónde |
|---|---|
| Base de datos | `%APPDATA%\Finanzas\finanzas.sqlite` |
| Copias automáticas | `%APPDATA%\Finanzas\backups\` (una al día al abrir la app y otra antes de cada migración o actualización) |
| Token del bot de Telegram | `%APPDATA%\Finanzas\.env` (`TELEGRAM_BOT_TOKEN`); no va en la base ni en las copias |

- **Copias de seguridad**: en *Ajustes y datos → Datos y copias* puedes:
  - crear una copia;
  - restaurar cualquier copia (antes se guarda el estado actual);
  - abrir la carpeta.

  Copiar a mano `finanzas.sqlite` también sirve.
- **Exportar**: a Excel (una hoja por tabla), CSV (separador `;` y coma decimal) o JSON (completo y restaurable).
- **Privacidad**:
  - el repositorio es público y solo contiene código, nada de datos reales;
  - `.gitignore` excluye `*.sqlite`, `FINANCIAL_MASTER*.xlsx`, las exportaciones de Hevy y `.env`;
  - las conexiones de red de la app son Ollama en `localhost`, `api.telegram.org` (solo si activas los recordatorios) y la comprobación de actualizaciones en GitHub.

## Atajos de teclado

| Tecla | Acción |
|---|---|
| `Ctrl K` | Buscar o ir a… (pantallas y acciones) |
| `Ctrl B` | Plegar o desplegar la barra lateral |
| `N` | Nuevo movimiento |
| `T` | Nueva transferencia entre cuentas |
| `Esc` | Cerrar el formulario o el diálogo |

## Desarrollo

Requisitos: Node.js 22 o superior y Git.

```bash
npm install
npm run dev          # la app en modo desarrollo, sobre una copia de tus datos (el proceso principal no se recarga solo: reinícialo tras cambiarlo)
npm test             # tests (Vitest), incluidos los dorados de finanzas
npm run typecheck    # comprobación de tipos (obligatoria antes de cada commit)
npm run build        # compila a out/
npm run e2e          # prueba de extremo a extremo con Electron (necesita FINANZAS_DATA_DIR y npm run build)
npm run ai:bateria   # preguntas reales a tu Ollama para ver si el modelo elige bien las herramientas (necesita FINANZAS_DATA_DIR)
npm run dist:win     # instalador .exe en release/ (en Windows)
```

**Copia automática.** `npm run dev` copia tu base a `%APPDATA%\Finanzas-dev` y abre esa copia: tus datos reales no se tocan y puedes tener abierta a la vez la app instalada. Cada vez se hace una copia nueva; con `npm run dev:conservar` sigues con la anterior. La copia no usa Telegram. Para trabajar con los datos reales, `npm run dev:real` (haz antes una copia de seguridad).

**Datos de prueba.** Pon `FINANZAS_DATA_DIR=C:\ruta\a\carpeta` antes de `npm run dev` para trabajar con una carpeta de datos separada de la real. La prueba de extremo a extremo y la batería del asistente se niegan a arrancar sin ella.

**Tests dorados de finanzas.** Garantizan que los resultados financieros no cambian al mover o reorganizar código.

- El **sintético** (`tests/golden-finanzas.test.ts`) usa datos inventados y está en el repo. Se regenera con `npm run golden:update` solo cuando un cambio de estructura es intencionado.
- El **real** (`tests/golden-finanzas.local.test.ts`) usa una copia congelada de tu base. Esa copia vive fuera del repo, en `%APPDATA%\Finanzas-golden`, y se crea con `npm run golden:capture`. Si falla, solo nombra las claves que cambian.

**Publicar una versión.** Sube la versión en `package.json` y lanza el workflow desde la pestaña **Actions** (*Run workflow*). GitHub lo compila en una máquina Windows y lo publica en Releases.

### Arquitectura

```
src/shared/                       Tipos, dinero, fechas y validación comunes
src/shared/core/                  Contratos del núcleo (métricas, gráficos, IA) y motor de gráficos (puro)
src/shared/modules/<módulo>/      Lógica pura de cada módulo (finanzas, entreno), con tests
src/main/core/                    Núcleo: SQLite (sql.js), cola de escritura, migraciones, registro de
                                  módulos, copias, import/export, gráficos e IA local (core/ai/)
src/main/modules/<módulo>/        Servicios, migraciones, IPC y herramientas de IA de cada módulo
src/preload/                      Puente seguro hacia la interfaz (contextIsolation)
src/renderer/src/core/            Shell, navegación, sistema de diseño, constructor de gráficos, asistente
src/renderer/src/modules/<módulo>/  Páginas de cada módulo
tests/                            Tests (los *.local.test.ts solo corren con datos reales en local)
scripts/                          Dorados, prueba de extremo a extremo, batería del asistente, capturas
```

Reglas que no se rompen (detalle en [`CLAUDE.md`](CLAUDE.md)):

- La interfaz nunca toca la base: lo pide todo por IPC.
- Todas las escrituras pasan por la cola (`src/main/core/writeQueue.ts`).
- El dinero va en céntimos enteros.
- Las migraciones solo van hacia delante, con copia automática antes de aplicarlas.
- Las tablas nuevas llevan prefijo: `trn_` (entreno), `core_` (núcleo) o `fin_` (lo nuevo de finanzas).
- La IA es solo local: los únicos `fetch` del proceso principal están en `src/main/core/ai/ollama.ts` (Ollama en este equipo) y en `src/main/core/reminders/telegram.ts` (solo `api.telegram.org`, para los recordatorios).

## Fuera de alcance por ahora

- Cotizaciones automáticas: los precios se introducen a mano.
- Peso corporal y nutrición: quizá un módulo propio en el futuro.
- Firma de código del instalador: requiere un certificado de pago.
