# Problemas conocidos

Registro de incidencias encontradas al usar la app: qué pasó, cómo se diagnosticó, qué se cambió y qué queda pendiente. Lo más nuevo arriba.

---

## Eficacia del asistente con `qwen3.5:9b` (07/12/2026)

**Estado:** aceptado para la 1.0. Se mejorará en un parche después de la 1.0 (decisión de Michael).

### Resultado de `npm run ai:bateria`

- **Prueba**: rama `evolucion/f7-cierre`, base sintética, `qwen3.5:9b` en la RTX 5060 de Michael, sin razonamiento.
- **Aciertos: 20/22**. Finanzas 10/10, Entreno 8/9 y mixtas 2/3.
- **Tiempos**:
  - respuesta completa: mediana 6,2 s y máximo 23,5 s (evolución del patrimonio);
  - primer trozo de texto: mediana 1,6 s;
  - ningún error.
- `gemma4:e2b` (Michael, a mano) daba respuestas sin sentido, como repetir la pregunta: es demasiado pequeño para 40 herramientas.

### Pendiente

- [x] (23/12/2026) **«Mueve la sesión de mañana al sábado»**: el modelo consulta `entreno_dia`, pero no llega a proponer el cambio con `entreno_semana_mover`. Hay que revisar la descripción de la herramienta de mover para que acepte «mañana» y un día de destino directamente, o indicar en el prompt que, tras leer, debe proponer el cambio.
- [x] (23/12/2026) **Preguntas mixtas** («¿Cuánto me gasto al mes en el gimnasio y cuántas veces voy?»): solo responde la parte de dinero y olvida la de entreno. Habría que pedir en el prompt que responda a todas las partes de la pregunta, o detectar las preguntas de dos módulos.
- [x] (23/12/2026) **«¿Cuál es mi récord en press banca?»**: acierta, pero en 6 pasos (busca el ejercicio 4 veces) y tarda 20 s. Hay que hacer que `entreno_records` acepte el nombre del ejercicio sin búsqueda previa, o mejorar lo que devuelve `entreno_ejercicios`.
- [x] **Sin sitio para los resultados** (23/12/2026, resuelto el mismo día sin las herramientas de acción cuando no se pide un cambio, `fitResult.ts` y aviso): si la pregunta no nombra ni Finanzas ni Entreno (o nombra los dos), se envían todas las herramientas (unos 7.900 tokens estimados de 12.288). Con el razonamiento activado no queda presupuesto y cada resultado se recorta a 400 caracteres: el modelo contesta con datos a medias. Resuelto solo para las preguntas de recordatorios (alcance `core`). Opciones: descripciones más cortas, menos herramientas por pregunta o una ventana mayor.
- [ ] **Aviso de más**: «puede estar incompleta» sigue saliendo aunque una segunda consulta más concreta sí quepa entera. Se deja así a propósito: mejor avisar de más que callarse.
- [ ] **Frases sin comprobar**: `verify.ts` comprueba cifras y fechas, no las palabras. En la prueba escribió «mismo volumen que el día anterior» sin que saliera de los datos.
- [ ] (aplazado por Michael el 23/12/2026) **Evolución del patrimonio**: 23,5 s. Hay que revisar el tamaño de lo que devuelve `finanzas_patrimonio`.

---

## Rendimiento del modelo local (04/12/2026)

**Estado:** casi todo resuelto en F7; queda medir los tiempos con `npm run ai:bateria`.

### Contexto

- Versión 0.6.0 con F6 (IA local) ya en `main`.
- Modelo `gemma4:e2b` en Ollama, 100 % en GPU, con contexto de 12 288 tokens.
- El modelo funciona bien: responde y usa las herramientas correctamente.

### Dónde está cada pieza

- **Prompt de sistema** (lo primero que recibe el modelo, antes del mensaje de Michael):
  - `systemPrompt(today)` en `src/main/core/ai/assistant.ts:88`;
  - se antepone al historial en `assistant.ts:338`;
  - el historial se recorta en `assistant.ts:305` (`AI_HISTORY_MAX_MESSAGES`).
- **Cuerpo de la petición a Ollama** (modelo, mensajes, herramientas, `think`, `keep_alive` y `num_ctx`): `body` en `src/main/core/ai/ollama.ts:211`.

### Problema

El chat de la app se quedaba «pensando» mucho rato antes de responder.

### Diagnóstico

- `chat()` ya usaba `stream: true`, y `think` estaba desactivado salvo que se pida.
- En las pruebas con logs, el modelo respondía y las herramientas funcionaban (p. ej. `entreno_semana`).
- La espera más larga era la **carga del modelo en memoria**: entre 11 y 12 s.
- Cada petición envía las **40 herramientas** (22 257 caracteres). El prompt ronda los 6 400–7 100 tokens.

### Cambio aplicado

`keep_alive: '10m'` en el cuerpo de `ollama.ts`, para que el modelo siga cargado 10 minutos desde su última respuesta (por defecto son 5):

```typescript
const body: Record<string, unknown> = {
  model: req.model,
  messages: toOllamaMessages(req.messages),
  stream: true,
  think: req.think === true,
  keep_alive: '10m',
  options: { num_ctx: this.numCtx }
}
```

Comprobado con `ollama ps`: la columna `UNTIL` marcaba 9 minutos y luego 7.

### Resultados

| Petición | Total | Carga | Procesar el prompt |
|---|---|---|---|
| 1.ª (en frío) | 12,5 s | 11,2 s | 1,0 s |
| 2.ª | 0,7 s | 0,03 s | 0,2 s |
| 3.ª | 5,5 s | 0,03 s | 5,0 s |
| 4.ª (llamada a herramienta) | 4,8 s | 0,01 s | 4,5 s |
| 5.ª (respuesta con el dato) | 0,5 s | 0,02 s | 0,1 s |

### Pendiente

- [x] Enviar solo las herramientas relevantes: hecho en F7 (`toolFilter.ts`, con reintento con todas si el primer paso no usa ninguna).
- [x] Vigilar el límite de contexto: hecho en F7 (`contextBudget.ts`, historial recortado por tokens estimados).
- [ ] Averiguar por qué las peticiones 3.ª y 4.ª tardaron 4–5 s en procesar el prompt a pesar de la caché. Con menos herramientas por petición (F7) debería bajar: medir con `npm run ai:bateria`.
- [x] El modelo pedía la fecha porque las herramientas exigían AAAA-MM-DD: en F7 aceptan «hoy», «mañana», días de la semana…, sin fecha usan hoy y el prompt prohíbe pedirla. Hay herramienta `entreno_dia`.
- [x] Quitar los `console.log` de depuración de `ollama.ts`: hecho en F7.
- [x] `keep_alive` editable: Ajustes › Asistente › Mantener el modelo cargado (F7).

### Conceptos

- **Streaming**: la respuesta llega por trozos. No la acelera, pero empieza a verse antes.
- **`keep_alive`**: cuánto tiempo sigue el modelo en memoria desde su última respuesta (5 minutos por defecto en Ollama). Pasado ese tiempo, la siguiente petición vuelve a pagar la carga.
- **Herramientas**: sus definiciones también ocupan contexto y hay que procesarlas en cada petición.
