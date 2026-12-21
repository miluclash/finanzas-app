// Migraciones del núcleo (rango 1000–1999). Solo hacia delante: nunca se edita una ya publicada.
//
// 1001 `core_charts`: gráficos guardados del constructor (F5). `spec` es la especificación JSON
//      (versión 1, validada con Zod y las reglas del motor al guardar y al cargar).
// 1002 `core_dashboards`: una fila por panel con su lista ordenada de tarjetas. Sin fila, el panel
//      usa el diseño por defecto de la interfaz; "Restaurar diseño" borra la fila.
// 1003 `core_ai_threads` y `core_ai_messages`: conversaciones del asistente (F6). Los mensajes se
//      ordenan por `seq` dentro de su hilo y se borran con él (ON DELETE CASCADE). Las llamadas a
//      herramientas y las propuestas del mensaje (con su estado) van en columnas JSON; solo los
//      mensajes del asistente las llevan, y solo los de herramienta llevan `tool_call_id`/`tool_name`.
// 1004 `core_settings`: ajustes del núcleo, clave/valor. `value` es JSON en texto (`true`,
//      `"qwen3:8b"`…); hoy solo las claves `ai.*` del asistente.
// 1005 `core_reminders` y `core_reminder_events`: recordatorios por Telegram (F8). Un recordatorio es
//      mensual (`from_day`) o semanal (`weekday`, 1 = lunes … 7 = domingo), con hora local y una
//      comprobación opcional de un módulo (`check_provider` + `check_params` JSON). Un evento por
//      recordatorio y periodo (`YYYY-MM` o semana ISO `YYYY-Www`, UNIQUE), que se borra con su
//      recordatorio. El paso de datos añade los tres recordatorios iniciales (editables y borrables).
//      Los ajustes `telegram.*` y `app.*` van en `core_settings` sin migración.
import type { Db } from './db'
import type { Migration } from './migrations'

/** Recordatorios iniciales de la migración 1005 (ids fijos para reconocerlos). */
export const INITIAL_REMINDERS = [
  {
    id: 'rec-transferencia',
    title: 'Transferencia a Inversiones',
    message: 'Recuerda hacer la transferencia del salario a Inversiones',
    kind: 'MONTHLY',
    fromDay: 8,
    weekday: null,
    hour: 10
  },
  {
    id: 'rec-plan-inversion',
    title: 'Plan de inversión',
    message: 'Recuerda revisar y crear el plan de inversión del mes',
    kind: 'MONTHLY',
    fromDay: 15,
    weekday: null,
    hour: 10
  },
  {
    id: 'rec-verificacion',
    title: 'Verificación semanal',
    message: 'Recuerda hacer la verificación de saldos de las cuentas de Finanzas',
    kind: 'WEEKLY',
    fromDay: null,
    weekday: 7,
    hour: 18
  }
] as const

function insertInitialReminders(db: Db): void {
  const ts = new Date().toISOString()
  for (const r of INITIAL_REMINDERS)
    db.run(
      `INSERT INTO core_reminders (id, title, message, kind, from_day, weekday, hour, minute, check_provider, check_params, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, 1, ?, ?)`,
      [r.id, r.title, r.message, r.kind, r.fromDay, r.weekday, r.hour, ts, ts]
    )
}

export const CORE_MIGRATIONS: readonly Migration[] = [
  {
    version: 1001,
    name: 'core_charts',
    up: `CREATE TABLE core_charts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL CHECK (length(trim(title)) > 0),
      module TEXT NOT NULL,
      spec TEXT NOT NULL CHECK (json_valid(spec)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`
  },
  {
    version: 1002,
    name: 'core_dashboards',
    up: `CREATE TABLE core_dashboards (
      dashboard_id TEXT PRIMARY KEY CHECK (dashboard_id IN ('inicio', 'finanzas', 'entreno')),
      cards TEXT NOT NULL CHECK (json_valid(cards) AND json_type(cards) = 'array'),
      updated_at TEXT NOT NULL
    );`
  },
  {
    version: 1003,
    name: 'core_ai_threads y core_ai_messages',
    up: `CREATE TABLE core_ai_threads (
      id TEXT PRIMARY KEY CHECK (length(id) > 0),
      title TEXT NOT NULL CHECK (length(trim(title)) > 0),
      model TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX core_ai_threads_updated ON core_ai_threads (updated_at);
    CREATE TABLE core_ai_messages (
      id TEXT PRIMARY KEY CHECK (length(id) > 0),
      thread_id TEXT NOT NULL REFERENCES core_ai_threads (id) ON DELETE CASCADE,
      seq INTEGER NOT NULL CHECK (seq > 0),
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
      content TEXT NOT NULL,
      tool_calls_json TEXT CHECK (
        tool_calls_json IS NULL OR (role = 'assistant' AND json_valid(tool_calls_json) AND json_type(tool_calls_json) = 'array')
      ),
      tool_call_id TEXT CHECK (tool_call_id IS NULL OR role = 'tool'),
      tool_name TEXT CHECK (tool_name IS NULL OR role = 'tool'),
      proposals_json TEXT CHECK (
        proposals_json IS NULL OR (role = 'assistant' AND json_valid(proposals_json) AND json_type(proposals_json) = 'array')
      ),
      created_at TEXT NOT NULL,
      UNIQUE (thread_id, seq)
    );
    CREATE INDEX core_ai_messages_proposals ON core_ai_messages (thread_id) WHERE proposals_json IS NOT NULL;`
  },
  {
    version: 1004,
    name: 'core_settings',
    up: `CREATE TABLE core_settings (
      key TEXT PRIMARY KEY CHECK (length(key) > 0 AND key = trim(key)),
      value TEXT NOT NULL CHECK (json_valid(value)),
      updated_at TEXT NOT NULL
    );`
  },
  {
    version: 1005,
    name: 'core_reminders y core_reminder_events',
    up: `CREATE TABLE core_reminders (
      id TEXT PRIMARY KEY CHECK (length(id) > 0),
      title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 60),
      message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 300),
      kind TEXT NOT NULL CHECK (kind IN ('MONTHLY', 'WEEKLY')),
      from_day INTEGER CHECK (from_day BETWEEN 1 AND 28),
      weekday INTEGER CHECK (weekday BETWEEN 1 AND 7),
      hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
      minute INTEGER NOT NULL CHECK (minute BETWEEN 0 AND 59),
      check_provider TEXT CHECK (check_provider IS NULL OR length(check_provider) > 0),
      check_params TEXT CHECK (check_params IS NULL OR (json_valid(check_params) AND json_type(check_params) = 'object')),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK ((kind = 'MONTHLY' AND from_day IS NOT NULL AND weekday IS NULL) OR (kind = 'WEEKLY' AND weekday IS NOT NULL AND from_day IS NULL)),
      CHECK ((check_provider IS NULL) = (check_params IS NULL))
    );
    CREATE TABLE core_reminder_events (
      id TEXT PRIMARY KEY CHECK (length(id) > 0),
      reminder_id TEXT NOT NULL REFERENCES core_reminders (id) ON DELETE CASCADE,
      period_key TEXT NOT NULL CHECK (
        period_key GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' OR period_key GLOB '[0-9][0-9][0-9][0-9]-W[0-5][0-9]'
      ),
      state TEXT NOT NULL CHECK (state IN ('SENT', 'READ', 'DONE', 'SNOOZED', 'SKIPPED')),
      send_count INTEGER NOT NULL DEFAULT 0 CHECK (send_count >= 0),
      last_sent_date TEXT CHECK (last_sent_date IS NULL OR last_sent_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
      snooze_until TEXT CHECK (snooze_until IS NULL OR snooze_until GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
      telegram_message_id INTEGER,
      updated_at TEXT NOT NULL,
      UNIQUE (reminder_id, period_key),
      CHECK (state <> 'SNOOZED' OR snooze_until IS NOT NULL)
    );
    CREATE INDEX core_reminder_events_updated ON core_reminder_events (updated_at);`,
    data: insertInitialReminders
  }
]
