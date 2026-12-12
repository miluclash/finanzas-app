# Problemas conocidos

Registro de incidencias encontradas al usar la app: qué pasó, cómo se diagnosticó, qué se cambió y qué queda pendiente. Lo más nuevo arriba.

---

## Descuadres en la cuenta corriente y en la del bróker (12/12/2026)

**Estado:** cuentas cuadradas y dos causas arregladas en la 1.0.1 (#17 y #18). Quedan tres mejoras pendientes.

Michael tenía diferencias al conciliar la cuenta corriente y la de Trade Republic. Se revisó la base real en una copia de solo lectura. El arreglo de datos se aplicó con la app cerrada, después de una copia manual, y queda en el registro de auditoría. Aquí solo va lo que es de software: las cifras reales están en la vault de Obsidian de Michael, fuera del repo.

### Causas

1. **Compras duplicadas en la cuenta del bróker.** Las compras antiguas estaban apuntadas a mano y después entraron otra vez al importar el CSV de Trade Republic. El importador solo reconocía como repetidas las filas con su marca `[TR:id]` en las notas, así que no veía las manuales. Además, Trade Republic parte a veces una compra en dos filas (por ejemplo 2 + 0,035416 participaciones), así que comparar fila a fila tampoco habría bastado. Resultado: posiciones al doble y valor de la cartera inflado.
   - **Arreglo (1.0.1, #17):** `manualMatches()` en `importTradeRepublic.ts` agrupa las compras y ventas por tipo, fecha, ISIN y precio, y las da por repetidas si las unidades suman lo mismo. Los dividendos y los intereses se comparan por fecha, tipo, activo e importe. En la vista previa salen como «ya estaba apuntada a mano».
2. **Al bróker no le llegaba ningún ingreso de dinero.** La cuenta del bróker se creó a mano con saldo inicial 0 y fecha de apertura posterior a las primeras recargas. El importador descarta las recargas anteriores a la apertura porque supone que ya están en el saldo inicial, pero eso solo es verdad cuando crea él la cuenta. Resultado: efectivo negativo. Se corrigió en los datos con un ajuste.
3. **Un traspaso al bróker apuntado como gasto.** Michael no conseguía editar el traspaso, así que lo anuló y lo apuntó como gasto. Cuadraba la cuenta corriente, pero el dinero no llegaba al bróker y además contaba como gasto del mes. Un movimiento suelto no se puede convertir en transferencia: hay que anularlo y crear la transferencia desde su formulario.
4. **Un ingreso guardado como gasto por el autocompletado.** Las sugerencias del historial juntaban por nombre los movimientos de cualquier tipo y rellenaban el tipo del último. Con «Bizum» (enviado y recibido), un Bizum recibido se guardó como gasto. Además, ese mismo Bizum estaba apuntado dos veces.
   - **Arreglo (1.0.1, #18):** en `suggestGrouped()` se agrupa por nombre y tipo. Cada sugerencia muestra su tipo y salen primero las del tipo elegido en el formulario.
5. **Gastos apuntados por adelantado.** Los gastos con fecha futura, o con una fecha distinta a la del cargo real, hacen que la conciliación de un día concreto no cuadre aunque el saldo final esté bien.

### Cómo se encontró

- Se comparó cada conciliación con la anterior que cuadraba al céntimo y se acotó la diferencia a los movimientos que había entre las dos.
- En la cuenta del bróker se separaron posiciones y efectivo. Las posiciones sin las compras manuales coincidían exactamente con el valor que da Trade Republic, así que el resto era efectivo.

### Pendiente

- [ ] **Importador de Trade Republic con una cuenta de bróker ya creada:** avisar en la vista previa de las recargas anteriores a la fecha de apertura, que se descartan, y proponer sumarlas al saldo inicial.
- [ ] **Convertir un movimiento suelto en transferencia** desde el editor, en lugar de obligar a anularlo y crear otro. Ahora el formulario no deja guardar y no explica por qué.
- [ ] **Avisar al guardar un gasto con fecha futura**, o marcarlo como pendiente de cargo, para que no ensucie la conciliación.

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

- [ ] **«Mueve la sesión de mañana al sábado»**: el modelo consulta `entreno_dia`, pero no llega a proponer el cambio con `entreno_semana_mover`. Hay que revisar la descripción de la herramienta de mover para que acepte «mañana» y un día de destino directamente, o indicar en el prompt que, tras leer, debe proponer el cambio.
- [ ] **Preguntas mixtas** («¿Cuánto me gasto al mes en el gimnasio y cuántas veces voy?»): solo responde la parte de dinero y olvida la de entreno. Habría que pedir en el prompt que responda a todas las partes de la pregunta, o detectar las preguntas de dos módulos.
- [ ] **«¿Cuál es mi récord en press banca?»**: acierta, pero en 6 pasos (busca el ejercicio 4 veces) y tarda 20 s. Hay que hacer que `entreno_records` acepte el nombre del ejercicio sin búsqueda previa, o mejorar lo que devuelve `entreno_ejercicios`.
- [ ] **Evolución del patrimonio**: 23,5 s. Hay que revisar el tamaño de lo que devuelve `finanzas_patrimonio`.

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
