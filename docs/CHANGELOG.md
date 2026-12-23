# Registro de cambios

Una nota por PR, lo más nuevo arriba. Las versiones publicadas llevan su fecha; lo que está en `main` sin publicar va en "Sin publicar".

## Sin publicar

### Desarrollo: `npm run dev` con copia automática

- `npm run dev` trabaja siempre sobre una copia nueva de tu base (`%APPDATA%\Finanzas-dev`), con el título «Finanzas (pruebas)». No hace falta copia de seguridad ni cerrar la app instalada.
- `npm run dev:conservar` sigue con la última copia; `npm run dev:real` abre los datos reales.
- La app instalada no cambia.

## 1.1.1 (23/12/2026)

### Asistente: datos exactos

- **La app revisa cada respuesta antes de enseñártela.** Las cifras y fechas tienen que estar en tus datos. Si alguna no está, el modelo tiene que corregirla; si sigue sin comprobarse, lo ves en un «Aviso de la app».
- **Cada respuesta dice de dónde sale**: qué se ha consultado, cuándo y hasta qué día llegan los datos («Último entreno guardado: …»).
- **Sin datos cortados en silencio**: al modelo se le envían menos herramientas, así que caben más datos. Si aun así no caben, consulta por partes o te avisa de que la respuesta puede estar incompleta.
- **Preguntas dobles** («¿cuánto gasto en el gimnasio y cuántas veces voy?»): tiene que consultar las dos partes.
- **«Mueve la sesión de mañana al sábado»** ya prepara la propuesta. La sigues confirmando tú.
- **Récords**: encuentra «press banca» aunque el ejercicio se llame «Bench Press (Barbell)», sin dar vueltas.
- **Semana de entreno**: una sesión prevista para el jueves y hecha el martes ya no aparece como hecha el jueves.
- **Límite**: se comprueba que cada cifra existe en tus datos, no que la frase que la rodea sea correcta. Ante una decisión importante, mira la página.
- Las respuestas aparecen de golpe, ya revisadas, en vez de escribirse poco a poco.

### Asistente: consulta de recordatorios

- El asistente ya puede responder a preguntas como «¿qué recordatorios tengo pendientes?» o «¿marqué la transferencia como hecha?». Ve el estado de cada recordatorio, qué pulsaste en Telegram y cuándo, el próximo aviso y los últimos envíos.
- Solo consulta: no crea, cambia ni marca recordatorios, y no habla con Telegram.
- «Hecho» cierra el aviso, pero no significa que el movimiento esté apuntado en Finanzas.

## 1.1.0 (21/12/2026)

### F8 Recordatorios por Telegram

Al abrir tu base por primera vez con esta versión:
- la app hace la copia `antes-de-migrar`;
- crea las tablas de recordatorios con tres recordatorios de ejemplo, que puedes editar o borrar.

Tus cifras de Finanzas no cambian.

- **Recordatorios en el móvil** con un bot de Telegram que creas tú con @BotFather. Se configuran en *Ajustes y datos → Recordatorios*:
  - Pegas el token del bot (se guarda en el `.env` de tu carpeta de datos, nunca en la base) y pulsas **Vincular**. Después envías al bot el código que te da la app.
  - **Enviar mensaje de prueba** comprueba que llega.
- **Tres recordatorios de partida**:
  - *Transferencia a Inversiones*: desde el día 8 a las 10:00, y cada día hasta que pulses «Hecho».
  - *Plan de inversión*: desde el día 15 a las 10:00, y cada día hasta que pulses «Hecho».
  - *Verificación semanal*: los domingos a las 18:00.
- **Cada recordatorio es editable**: nombre, texto, mensual (a partir del día X, repitiendo a diario hasta «Hecho» o fin de mes) o semanal, hora y si está activo. Los mensuales pueden **no avisar si la transferencia ya está apuntada** ese mes: eliges la transferencia recurrente y la app comprueba si ya tiene su movimiento.
- **Botones en el mensaje**:
  - «Leído» calla el aviso hasta el día siguiente.
  - «Hecho» lo cierra hasta el próximo mes o semana.
  - «Recordar mañana» lo pospone un día.

  Nada de lo que pulsas en el móvil cambia tus datos financieros.
- **Si el PC estaba apagado** a la hora del aviso, se envía al encender, marcado «(atrasado)», siempre que siga dentro de su mes o de su semana. Si el PC pasa más de una semana apagado, el aviso semanal de esa semana se pierde.
- **Privacidad**:
  - Telegram puede leer los mensajes, así que solo se envía el texto que escribes tú, sin importes, saldos ni datos de la base. La pantalla te lo recuerda junto al texto.
  - La app solo habla con `api.telegram.org` y atiende únicamente a tu chat.
- **Segundo plano**: puedes hacer que la app siga en la **bandeja** al cerrar la ventana, para que los avisos sigan saliendo, y que se **abra al iniciar Windows** sin ventana. Al vincular Telegram, la bandeja se activa sola si no habías tocado antes ese ajuste.
- **Historial** con los últimos envíos y su estado.

## 1.0.1 (12/12/2026)

### Sugerencias de movimientos: separadas por tipo

- Al escribir la descripción de un movimiento, un mismo nombre usado como gasto y como ingreso (por ejemplo «Bizum») sale como dos sugerencias, cada una con su tipo. Antes salía una sola, que rellenaba el tipo del último movimiento: un Bizum recibido podía acabar guardado como gasto.
- Cada sugerencia muestra su tipo (Gasto, Ingreso o Reembolso), y salen primero las del tipo que ya tiene elegido el formulario.

### Importador de Trade Republic: no duplica lo apuntado a mano

- Al importar el CSV, las compras y ventas que ya estaban apuntadas a mano (sin la marca `[TR:…]`) se detectan y no se vuelven a crear. Coinciden si tienen la misma fecha, el mismo activo (ISIN) y el mismo precio y si las unidades suman lo mismo, aunque Trade Republic parta la compra en dos filas.
- Los dividendos y los intereses apuntados a mano se detectan por fecha, tipo, activo e importe.
- En la vista previa aparecen como «ya estaba apuntada a mano».
- Se ha regenerado el dorado sintético: la vista previa tiene un campo nuevo (`manualMatch`), y ninguna cifra cambia.

## 1.0.0 (07/12/2026)

Cierre de la evolución de Finanzas a panel de vida (fases F0 a F7). La app reúne ahora:
- **Finanzas**, con su lógica de siempre;
- **Entreno**, con sesiones de Hevy o a mano, plan semanal, objetivos, récords, running y natación;
- **gráficos y paneles** que montas tú;
- un **asistente de IA local** con Ollama (por defecto `qwen3.5:9b`) que propone cambios que confirmas tú.

Todo se guarda en tu equipo.

Al abrir tu base por primera vez con esta versión:
- la app hace la copia `antes-de-migrar`;
- crea las tablas de atajos y los campos de natación;
- tus cifras de Finanzas no cambian.

Si ya tenías guardado un modelo en Ajustes › Asistente, se mantiene.

### F7 Cierre (evolución a panel de vida)

Al abrir tu base por primera vez, la app hace la copia `antes-de-migrar` y crea las tablas nuevas (atajos de Finanzas y campos de natación de Entreno). Tus cifras de Finanzas no cambian.

- **Atajos de movimiento** (Finanzas › Recurrentes › Atajos):
  - Cada atajo es el nombre estándar de un gasto o ingreso habitual con sus palabras clave. En cuanto escribes una palabra clave en un movimiento nuevo (sin pulsar Intro, da igual mayúsculas o acentos), se rellenan descripción, comercio, categoría, cuenta, importe y recurrente, y aparece «Atajo «X» aplicado» con «Deshacer».
  - El importe solo se rellena si está vacío.
  - Las sugerencias del historial juntan las variantes del mismo nombre.
  - **Unificar nombres** renombra los movimientos antiguos que coinciden con un atajo. Enseña una vista previa en la que puedes desmarcar filas, y solo cambia la descripción y el comercio, nunca los importes.
  - Los atajos van en las exportaciones (JSON, Excel y CSV) y en las copias. Si borras una categoría o fusionas subcategorías, los atajos pasan a la de destino. Reemplazar con el Excel los borra.
- **Running**: en las sesiones de tipo Carrera, la distancia, el tiempo y la velocidad se calculan entre sí: escribes dos y sale el tercero. Se ve el ritmo (min/km) por serie y el de la sesión. Hay una métrica nueva, «Velocidad media de carrera».
- **Natación**:
  - Series por fase (calentamiento, principal y vuelta a la calma) con metros, descanso y notas. Sin tiempos.
  - «3 × 400 m» crea las tres filas de golpe.
  - Aviso para crear los estilos (Crol, Espalda, Braza, Mariposa y Estilos) si no están en tu catálogo.
  - El detalle de la sesión se agrupa por fase, con los metros de cada una.
  - Métricas nuevas: metros por estilo y metros por fase.
- **Rutinas**: distancia, descanso y fase objetivo por ejercicio. El botón **Rellenar con la rutina** carga la rutina en una sesión y pregunta si reemplazar o añadir si ya hay ejercicios.
- **Asistente**:
  - Mientras responde ves «Cargando el modelo…», el razonamiento (plegado al terminar) y cada paso con su resumen.
  - Entiende «hoy», «mañana», «el lunes», «el martes de la semana que viene»… y el prompt le prohíbe pedirte la fecha.
  - Herramienta nueva para «¿qué entreno toca hoy?».
  - Solo le llegan las herramientas del módulo de la pregunta (más rápido). Si no acierta, lo vuelve a intentar con todas.
  - El historial se recorta para que quepa en el contexto del modelo.
  - Ajustes › Asistente › **Mantener el modelo cargado** (5 min, 10 min, 30 min, 1 h o siempre).
  - Se quitan los logs de depuración.
  - `npm run ai:bateria` lanza 21 preguntas reales a tu Ollama para ver si el modelo elige bien.
- **Paneles**: si sales de un panel en modo editar con cambios sin guardar, la app pregunta antes («Seguir editando» o «Descartar cambios»).
- **Arreglos**:
  - El calendario de las fechas ya no corta la columna del domingo; se recoloca siempre dentro de la ventana.
  - Al reeditar una sesión ya no se pierden las notas de cada serie.
- **Prueba de extremo a extremo** (`npm run e2e`) de toda la app con datos sintéticos y un Ollama falso: Finanzas, atajos, Hevy, running, natación, rutinas, gráficos, aviso al salir y asistente con propuesta confirmada.
- **README** reescrito como guía completa.
- **Dorados**: con permiso de Michael, el dorado real se regeneró sobre la misma copia congelada y las mismas fechas. Solo cambian la versión del esquema de Finanzas (de 1 a 2) y las dos tablas de atajos, que están vacías. La línea base de F0 se guarda en `Finanzas-golden-F0`.

## 0.7.0 (04/12/2026)

Primera versión con el asistente de IA local (fase F6 de la evolución a panel de vida): un chat con un modelo de Ollama en el panel lateral, que lee tus datos de Finanzas y Entreno y propone cambios que confirmas tú. Para usarlo necesitas Ollama instalado y un modelo descargado (por defecto `qwen3:8b`); se activa en Ajustes › Asistente. Sin Ollama, el resto de la app funciona igual. Al abrir tu base por primera vez, la app hace la copia `antes-de-migrar` y crea las tablas nuevas del asistente; tus datos de Finanzas no cambian.

### Depuración de las respuestas de Ollama

- El modelo sigue cargado 10 minutos desde su última respuesta (`keep_alive`, antes eran 5), así que solo la primera pregunta paga la carga, de unos 11–12 s.
- Logs de depuración del proveedor en la consola del proceso principal (número de herramientas y tamaño, y cada línea de la respuesta con su hora). Con la app instalada no se ven.
- Nuevo `docs/PROBLEMAS.md` con el diagnóstico, las medidas y lo que queda pendiente.

### F6 IA local (evolución a panel de vida)

- **Asistente en el panel lateral**, con un modelo local de Ollama (por defecto `qwen3:8b`). No se conecta a nada fuera de tu equipo.
  - Responde en directo y enseña qué está consultando. Puedes pararlo.
  - Las conversaciones se guardan y se pueden borrar una a una o todas.
- **Qué puede leer**:
  - Las métricas de los gráficos y el resumen del mes.
  - Avisos, presupuestos, objetivos y patrimonio.
  - La semana de entreno, «¿qué me toca?», récords, objetivos y la revisión semanal.
  - Movimientos concretos cuando hace falta, como mucho 50 por búsqueda.
- **Qué puede cambiar**: lo que le pidas, y siempre lo confirmas tú antes de que se guarde.
  - Finanzas: movimientos, presupuestos y objetivos.
  - Entreno: sesiones manuales, objetivos, eventos, plan de la semana y rutinas.
  - Gráficos nuevos.
  - Si el registro cambió entretanto, la propuesta caduca y no se escribe nada.
- **Cómo lo confirmas**:
  - Los cambios sueltos, uno a uno.
  - Si son 3 o más cambios con un mismo criterio (p. ej. «pon en Ocio lo de Steam»), en una ventana con «Confirmar todo».
  - Los cambios usan el mismo guardado que las páginas, así que la lógica de Finanzas no cambia.
- **Sugerencias**: revisión semanal de entreno (adherencia, estancamientos, grupos por debajo de su mínimo, ritmo de objetivos, HYROX y récords) y avisos de Finanzas.
  - Las calcula la app, así que se ven aunque Ollama esté apagado.
  - «Coméntalo» le pide al asistente que te las explique.
  - Hay una tarjeta «Sugerencias» para los paneles, y los umbrales se cambian en Ajustes › Entreno.
- **Ajustes › Asistente**: activarlo, elegir el modelo entre los descargados, la dirección de Ollama (solo de este equipo), el razonamiento, probar la conexión y borrar las conversaciones. Si Ollama está apagado o falta el modelo, el panel te dice qué hacer y el resto de la app funciona igual.
- **Se ha eliminado el servidor MCP antiguo** y su sección de Ajustes.
- **Base de datos**: tablas del núcleo `core_ai_threads`, `core_ai_messages` y `core_settings` (migraciones 1003–1004, solo tablas nuevas, con la copia `antes-de-migrar` de siempre).
- Finanzas no cambia: los dos dorados dan las mismas cifras sin regenerar nada.

## 0.6.0 (26/11/2026)

Primera versión con Entreno, gráficos propios y paneles editables (fases F0 a F5 de la evolución a panel de vida). El nombre sigue siendo "Finanzas". Al abrir tu base por primera vez, la app hace una copia `antes-de-migrar` y crea las tablas nuevas de Entreno y del núcleo; tus datos de Finanzas no cambian.

### F5 Gráficos y panel de vida (evolución a panel de vida)

- **Constructor de gráficos**:
  - Eliges de 1 a 6 series con sus filtros, la agrupación (día, semana, mes, año o una dimensión como ejercicio o categoría), la división por dimensión para barras apiladas, el rango (últimas N semanas o meses, este año… o fechas), el tipo (línea, barras, área, barras apiladas, dispersión o tabla), la comparación con el periodo anterior y una línea de objetivo.
  - Tiene vista previa en vivo.
  - Las métricas de otra unidad salen desactivadas con el motivo.
- **Métricas para gráficos**:
  - Finanzas: ingresos, gastos, gasto por categoría y grupo, flujo neto, tasa de ahorro (con y sin extraordinarios), aportación a ahorro e inversiones, patrimonio, liquidez, saldo de cuentas, presupuesto, gasto presupuestado y valor de las inversiones. Dan las mismas cifras que las pantallas de siempre.
  - Entreno: las 17 de F4.
  - Los saldos toman el último valor y las tasas se recalculan, nunca se suman ni se promedian.
- **Paneles editables**: el Panel de Finanzas, el Resumen de Entreno y el Inicio se pueden editar. Arrastras las tarjetas (con ratón o teclado), cambias su tamaño, ocultas las fijas, añades gráficos propios y guardas con «Hecho». «Restaurar diseño» vuelve al de siempre. En modo edición, las tarjetas ocultas se ven abajo del todo, atenuadas y con «Mostrar», que las devuelve a su sitio.
- El presupuesto se dibuja siempre discontinuo. El periodo anterior se dibuja más claro y con trama.
- Base de datos: tablas del núcleo `core_charts` y `core_dashboards` (migraciones 1001–1002, solo tablas nuevas).
- Finanzas no cambia: los dos dorados dan las mismas cifras sin regenerar nada. El estado de Finanzas pasa a `appState.ts` sin cambiar su lógica.

### F4 Lógica y pantallas de entreno (evolución a panel de vida)

- **Métricas de entreno** (§6), como funciones puras con tests: volumen de carga y con peso corporal, series efectivas por grupo con su rango, e1RM (Epley o Brzycki), récords, adherencia semana a semana (sin compensar entre semanas y sin pasar del 100 %), frecuencia, duración y densidad, RPE y carga interna, natación, HYROX, progreso de objetivos con proyección y cuenta atrás.
- **Plan**: tipos de entreno ("Fuerza A", "Natación"…), semana base (boceto) y semana concreta, en la que puedes mover sesiones de día o cambiarlas de orden. Cada semana se guarda sola copiando el boceto vigente, así que cambiar el boceto no toca las semanas pasadas ni las que hayas editado. Bloques con fases de un evento y semanas de descarga.
- **Objetivos** de e1RM, peso × repeticiones, volumen semanal, frecuencia y evento, con gráfico de lo observado y proyección rotulada ("Proyección: 104,1 kg el 31 ene"). Al cumplirse, la app propone marcarlo como conseguido. Gestión de eventos.
- **Resumen de Entreno** como la maqueta aprobada: semana con el estado de cada día, próxima sesión, volumen semanal (comparado con los mismos días de la semana anterior), series por grupo, HYROX, objetivos, récords, últimas sesiones con su marca de récord y constancia de 12 semanas, por semana, mes o bloque.
- **Inicio**: las tarjetas de Entreno (semana, próxima sesión y récords recientes) muestran datos reales.
- **Más cosas**: estación HYROX en Ejercicios (propuesta automáticamente por el nombre), tipo de entreno en el detalle y en el alta manual de sesiones, "Asignar a sesiones ya importadas" y parámetros de métricas editables en Ajustes › Entreno.
- Migración 2006: solo columnas y tablas nuevas. Las migraciones aceptan un paso de datos, y los módulos, un paso de arranque que corre después de la copia diaria y no impide abrir la app si falla.
- Finanzas no cambia: los dos dorados dan las mismas cifras sin regenerar nada.

### F3 Datos de entreno (evolución a panel de vida)

- **Entreno ya tiene datos.** Tablas nuevas `trn_` (migraciones 2001–2005, solo tablas nuevas): sesiones y series con las mismas columnas que la exportación de Hevy, catálogo de ejercicios con grupos musculares y alias, reglas de tipo de sesión, ajustes, historial de importaciones y, sin pantallas todavía, bloques, rutinas, objetivos y eventos (llegan en F4). Antes de migrar se hace la copia `antes-de-migrar`, como siempre.
- **Importar de Hevy** (CSV, TSV o el mismo contenido en `.xlsx`): vista previa con sesiones nuevas, cambiadas, duplicadas, filas con error (línea, columna y motivo), ejercicios nuevos y avisos. Al confirmar se escribe todo en una sola operación, con copia `antes-de-importar`. Reimportar no duplica. Una sesión que cambiaste en Hevy sustituye sus series y conserva tus notas, el esfuerzo y el tipo si lo cambiaste a mano. Comprobado con una exportación real (fuera del repo): dos importaciones sin duplicar y el CSV exportado reproduce el original celda a celda.
- **Pantallas de Entreno**: Resumen con las últimas sesiones; Sesiones (lista, detalle, valoración, borrado); alta y edición manual (pensada para natación); Ejercicios (categoría, medida, peso corporal, grupos musculares, alias y unir dos); Ajustes › Entreno (grupos musculares, reglas de tipo, historial de importaciones, exportar y restaurar). Accesos en Ctrl+K.
- **Exportar Entreno** a CSV con la forma exacta de Hevy, a Excel (una hoja por tabla) y a JSON restaurable. Restaurar ese JSON solo toca Entreno, con copia previa.
- **Copias**: la copia completa ya incluye Entreno. Las copias de antes de esta versión se siguen pudiendo restaurar (Entreno queda vacío, con los grupos musculares y las reglas iniciales).
- `ISODate` y `MonthKey` pasan a `src/shared/types.ts`. Finanzas no cambia: los dos dorados dan las mismas cifras sin regenerar nada.
- Las capturas de las maquetas quedan solo a 1440×900. `.gitattributes` guarda las muestras inventadas de Hevy byte a byte.

### F2 Diseño (evolución a panel de vida)

- **Sistema de diseño nuevo.** Inter (cifras tabulares), iconos Phosphor, tokens de color, tipografía, espaciado, radios y densidades en `src/renderer/src/core/design/`, y componentes en `src/renderer/src/core/ui/`. Tema oscuro y claro con el mismo cuidado y contraste AA comprobado (`scripts/contrastes.mjs`); `scripts/auditar-tokens.mjs` avisa si una pantalla usa colores o medidas sueltas. Cada módulo tiene su identidad: Finanzas sobrio con un acento azul apagado, Entreno con lima.
- **Shell nuevo.** Barra lateral plegable con Inicio, Finanzas y Entreno, buscador de comandos con Ctrl+K, hueco para el asistente de IA (llega en la fase de IA local) y transiciones que respetan "reducir movimiento".
- **Inicio "panel de vida".** Disponible, por revisar, resumen de Finanzas y tendencia, con datos que ya calculaba la app. La parte de Entreno sale vacía hasta F3.
- **Finanzas reestilizada** con el mismo contenido y las mismas cifras. Lo secundario del Panel queda en "Más detalle". Movimientos tiene filtros avanzados, pastillas de filtros activos y tres densidades. Ajustes tiene navegación interna, barra de guardado y el estado de la última copia.
- **Rutas.** Finanzas pasa a `/finanzas/...`; las rutas antiguas redirigen a las nuevas.
- **Tema.** Oscuro / Claro / Sistema arriba en Ajustes, guardado como antes. Las instalaciones nuevas empiezan en oscuro (una base que ya tenía tema guardado lo conserva). Por eso el dorado sintético se ha regenerado: solo cambia `theme` de `system` a `dark`.
- **Maquetas** con datos inventados en `design/maquetas/` (`npm run maquetas`, accesible desde la red local) y sus capturas en `design/capturas/`. El brief y la revisión de diseño están en `docs/DISENO.md`.
- Se quitan `lucide-react` y la fuente IBM Plex. El orquestador de la evolución pasa a ser Opus 5.5.
- Sin cambios en el proceso principal salvo el tema por defecto y el color inicial de la ventana. Los dorados (sintético y con datos reales) dan las mismas cifras y los totales que suma la interfaz se han comparado contra `main`.

### F1 Núcleo (evolución a panel de vida)

- **Núcleo y módulos.** El proceso principal se reorganiza en `src/main/core/` (base de datos, cola de escritura, migraciones, registro de módulos, copias) y `src/main/modules/finanzas/`. La lógica de finanzas solo cambia de sitio: el test dorado (sintético y con datos reales) da exactamente las mismas cifras.
- **Cola de escritura.** Todas las escrituras en la base pasan por una cola única, una detrás de otra, cada una en su transacción y con un guardado en disco por operación (temporal + renombrado, como antes). Escribir fuera de la cola da error.
  - Abrir la app sin cambios ya no reescribe `finanzas.sqlite`.
  - Si hay migraciones pendientes sobre una base con datos, antes se hace una copia `antes-de-migrar`.
  - Restaurar una copia la pone al día en memoria antes de tocar el archivo: si no sirve para esta versión, no cambia nada y lo dice; la copia `antes-de-restaurar` solo se hace cuando la copia elegida es válida.
  - Al cerrar o actualizar se espera a que la cola termine. Si el último guardado falla, se hace una copia `sin-guardar` y se avisa; si tampoco se puede, se pregunta antes de cerrar y no se instala la actualización.
  - Si un guardado falla durante el uso, el aviso dice que el cambio está hecho y se reintentará, y la pantalla lo muestra.
- **Registro de módulos.** Cada sección se registra con sus migraciones (rango de versiones propio), sus métodos IPC y su semilla. Los métodos se llaman `<módulo>:<acción>` (`finanzas:tx.save`, `core:backup.create`).
- **Tests nuevos**: cola (incluidas 100 escrituras en paralelo), registro y migraciones, arranque, restauración y reglas de arquitectura de `CLAUDE.md` comprobadas sobre el código.
- Sin cambios de esquema, de versión ni de lo que se ve en la interfaz.

### F0 Cimientos (evolución a panel de vida)

- **Test dorado de finanzas.** Congela las cifras que calcula el proceso principal (saldos, patrimonio, resúmenes mensuales, movimientos, presupuestos, objetivos, recurrentes, previsiones, inversiones y plan de inversión) y avisa si alguna cambia.
  - `tests/golden-finanzas.test.ts`: con datos inventados, se ejecuta siempre (también en CI).
  - `tests/golden-finanzas.local.test.ts`: con una copia congelada de la base real, solo en la máquina de Michael. La copia y sus cifras viven fuera del repo, en `%APPDATA%\Finanzas-golden` (o `FINANZAS_GOLDEN_DIR`).
  - `npm run golden:capture` crea esa línea base.
  - No cubre: los totales que suma la propia interfaz (pies de tabla de Cuentas, Presupuestos, Recurrentes y Plan, y algún gráfico), la importación del Excel y las exportaciones a CSV y Excel.
- `.gitignore` ignora ahora `.env`, la carpeta de la línea base y las exportaciones de Hevy, y ancla a la raíz las carpetas de datos (`/data/`, `/private/`, `/backups/`) para no ignorar código con esos nombres.
- CI: los tests se ejecutan también en cada pull request (antes solo al llegar a `main`). Un pull request nunca publica instalador.
- Documentación de la evolución: `CLAUDE.md`, `docs/EVOLUCION.md`, `docs/NOMBRE_APP.md`, agentes en `.claude/agents/` y este registro.
- La app no cambia: ni código, ni base de datos, ni versión.

## 0.5.0 (08/11/2026)

- Servidor MCP de solo lectura para Claude Desktop.

## 0.4.0 (08/11/2026)

- Pestaña Plan: seguimiento del plan de inversión y sus reglas.

## 0.3.0 (11/10/2026)

- Actualizaciones automáticas desde GitHub Releases.

## 0.2.0 (11/10/2026)

- Importador del CSV de Trade Republic.

## 0.1.0 (11/10/2026)

- Primera versión: base de datos, cálculos, importación del Excel, interfaz e instalador de Windows.
