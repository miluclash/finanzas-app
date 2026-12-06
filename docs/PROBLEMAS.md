# Problemas conocidos

Registro de incidencias encontradas al usar la app: qué pasó, cómo se diagnosticó, qué se cambió y qué queda pendiente. Lo más nuevo arriba.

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
