// Migración 2007 (F7, natación): fase y descanso por serie, y metros, descanso y fase objetivo en los
// ejercicios de una rutina. Sobre una base con datos de la 2006, sobre una base vacía, restricciones
// en SQL y vuelta completa (guardar, leer, hechos, exportar y restaurar). Datos inventados.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Db } from '../../src/main/core/db'
import { migrate } from '../../src/main/core/migrations'
import { WriteQueue } from '../../src/main/core/writeQueue'
import { exportJsonObject, hevyViewTable } from '../../src/main/modules/entreno/exports'
import { setFacts } from '../../src/main/modules/entreno/facts'
import { applyHevyWorkouts } from '../../src/main/modules/entreno/hevyApply'
import { MIGRATIONS } from '../../src/main/modules/entreno/migrations'
import { MIGRATIONS as FIN_MIGRATIONS } from '../../src/main/modules/finanzas/migrations'
import { HEVY_VIEW_COLUMNS, SWIM_PHASES } from '../../src/shared/modules/entreno/types'
import { entrenoApp, escribir, META, noDialogs, serie, sesion } from './helpers'

const dirs: string[] = []
function tmpDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finanzas-2007-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const now = '2026-11-20T10:00:00.000Z'
const cols = (db: Db, t: string) => db.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name)
const NUEVAS: Record<string, string[]> = {
  trn_sets: ['phase', 'rest_seconds'],
  trn_routine_items: ['target_distance_km', 'target_rest_seconds', 'phase']
}

/** Base tal como la dejaba F4–F6 (entreno hasta la 2006) con sesiones de Hevy y una rutina, en `file`. */
async function base2006(file: string): Promise<void> {
  const db = await Db.open(file)
  const q = new WriteQueue(() => db)
  migrate(db, [...FIN_MIGRATIONS, ...MIGRATIONS.filter((m) => m.version <= 2006)], (l, fn) => q.runNow(l, fn))
  q.runNow('test:datos-2006', () => {
    db.run("INSERT INTO trn_exercises (title, category, measure, created_at, updated_at) VALUES ('Crol ficticio', 'SWIM', 'DISTANCE_DURATION', ?, ?)", [now, now])
    db.run("INSERT INTO trn_exercises (title, created_at, updated_at) VALUES ('Press banca ficticio', ?, ?)", [now, now])
    db.run("INSERT INTO trn_routines (name, kind, created_at, updated_at) VALUES ('Natación A', 'SWIM', ?, ?)", [now, now])
    db.run('INSERT INTO trn_routine_items (routine_id, exercise_id, item_order, target_sets, notes) VALUES (1, 1, 0, 3, ?)', ['75 normal + 25 rápido'])
    db.run(
      `INSERT INTO trn_workouts (title, start_time, end_time, kind, routine_id, source, hevy_key, created_at, updated_at)
       VALUES ('Natación', '2026-11-05T07:05', '2026-11-05T08:00', 'SWIM', 1, 'HEVY', 'Natación|2026-11-05T07:05', ?, ?)`,
      [now, now]
    )
    db.run(
      `INSERT INTO trn_workouts (title, start_time, kind, source, created_at, updated_at)
       VALUES ('Fuerza', '2026-11-06T18:00', 'GYM', 'MANUAL', ?, ?)`,
      [now, now]
    )
    db.run(
      `INSERT INTO trn_sets (workout_id, exercise_title, set_index, set_type, distance_km, duration_seconds, exercise_id, exercise_order, notes)
       VALUES (1, 'Crol ficticio', 0, 'normal', 0.4, 480, 1, 0, 'serie'), (1, 'Crol ficticio', 1, 'normal', 0.4, 470, 1, 0, NULL),
              (2, 'Press banca ficticio', 0, 'warmup', NULL, NULL, 2, 0, NULL)`
    )
    db.run('UPDATE trn_sets SET weight_kg = 60, reps = 8 WHERE workout_id = 2')
  })
  db.close()
}

/** Contenido de las tablas tocadas, sin las columnas nuevas. */
function volcado(db: Db): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {}
  for (const t of ['trn_sets', 'trn_routine_items', 'trn_workouts', 'trn_routines', 'trn_exercises']) {
    const c = cols(db, t).filter((x) => !(NUEVAS[t] ?? []).includes(x))
    out[t] = db.all(`SELECT ${c.join(', ')} FROM ${t} ORDER BY rowid`)
  }
  return out
}

describe('migración 2007 sobre una base con datos de la 2006', () => {
  it('copia antes de migrar, añade las columnas en NULL, la vista de Hevy no cambia y no toca lo demás', async () => {
    const dir = tmpDir()
    const file = path.join(dir, 'finanzas.sqlite')
    const backups = path.join(dir, 'backups')
    await base2006(file)
    const vieja = await Db.open(file)
    const antes = volcado(vieja)
    const hevyAntes = hevyViewTable(vieja)
    const vistaAntes = vieja.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'trn_v_hevy'")
    expect(cols(vieja, 'trn_sets')).not.toContain('phase')
    vieja.close()

    const { db, h } = await entrenoApp({ dbPath: file, backupsDir: backups })
    expect(fs.readdirSync(backups).filter((f) => f.endsWith('-antes-de-migrar.sqlite'))).toHaveLength(1)
    expect(db.get('SELECT name FROM schema_migrations WHERE version = 2007')).toEqual({
      name: 'entreno: fase y descanso por serie, y objetivos de natación en las rutinas'
    })
    for (const [t, nuevas] of Object.entries(NUEVAS)) {
      expect(cols(db, t)).toEqual(expect.arrayContaining(nuevas))
      expect(db.all(`SELECT DISTINCT ${nuevas.join(', ')} FROM ${t}`)).toEqual([Object.fromEntries(nuevas.map((c) => [c, null]))])
    }
    expect(volcado(db)).toEqual(antes)
    expect(hevyViewTable(db)).toEqual(hevyAntes)
    expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'trn_v_hevy'")).toEqual(vistaAntes)
    expect(cols(db, 'trn_v_hevy')).toEqual([...HEVY_VIEW_COLUMNS])
    expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(db.get<{ integrity_check: string }>('PRAGMA integrity_check')!.integrity_check).toBe('ok')
    // Lo de antes se lee con los campos nuevos en null.
    const w = h['entreno:workouts.get'](1)
    expect(w.exercises[0].sets.map((s) => [s.distanceKm, s.phase, s.restSeconds])).toEqual([
      [0.4, null, null],
      [0.4, null, null]
    ])
    expect(h['entreno:routines.list']()[0].items[0]).toMatchObject({ targetSets: 3, targetDistanceKm: null, targetRestSeconds: null, phase: null })
    db.close()
  })

  it('base vacía: las columnas están y las versiones de entreno acaban en la 2007', async () => {
    const { db } = await entrenoApp()
    for (const [t, nuevas] of Object.entries(NUEVAS)) expect(cols(db, t)).toEqual(expect.arrayContaining(nuevas))
    expect(db.get<{ v: number }>('SELECT MAX(version) AS v FROM schema_migrations WHERE version BETWEEN 2000 AND 2999')!.v).toBe(2007)
  })

  it('las fases escritas en la migración son las de SWIM_PHASES', () => {
    const m = MIGRATIONS.find((x) => x.version === 2007)!
    const listas = [...m.up.matchAll(/phase IN \(([^)]*)\)/g)].map((x) => x[1].split(',').map((v) => v.trim().replace(/'/g, '')))
    expect(listas).toHaveLength(2)
    for (const l of listas) expect(l).toEqual([...SWIM_PHASES])
  })
})

describe('restricciones de la 2007 en SQL', () => {
  it('fase válida, descanso entero y no negativo, distancia objetivo no negativa', async () => {
    const { ctx, db } = await entrenoApp()
    const vale = (sql: string, p: (string | number | null)[] = []) => escribir(ctx, () => db.run(sql, p))
    const falla = (sql: string, p: (string | number | null)[] = []) => expect(() => vale(sql, p), sql).toThrow(/constraint/i)
    vale("INSERT INTO trn_exercises (title, created_at, updated_at) VALUES ('Crol', ?, ?)", [now, now])
    vale("INSERT INTO trn_workouts (title, start_time, source, created_at, updated_at) VALUES ('N', '2026-11-05T07:05', 'MANUAL', ?, ?)", [now, now])
    const set = (extra: string, v: (string | number | null)[]) =>
      `INSERT INTO trn_sets (workout_id, exercise_title, set_index, exercise_id, exercise_order, ${extra}) VALUES (1, 'Crol', ${v.length}, 1, 0, ${v.map(() => '?').join(', ')})`
    falla(set('phase', ['FAST']), ['FAST'])
    falla(set('rest_seconds', [-1]), [-1])
    falla(set('rest_seconds', [2.5]), [2.5])
    vale(set('phase, rest_seconds', ['MAIN', 30]), ['MAIN', 30])
    vale("INSERT INTO trn_routines (name, created_at, updated_at) VALUES ('Natación', ?, ?)", [now, now])
    const item = (order: number, extra: string, v: (string | number | null)[]) =>
      `INSERT INTO trn_routine_items (routine_id, exercise_id, item_order, ${extra}) VALUES (1, 1, ${order}, ${v.map(() => '?').join(', ')})`
    falla(item(0, 'target_distance_km', [-0.1]), [-0.1])
    falla(item(0, 'target_distance_km', ['mucho']), ['mucho'])
    falla(item(0, 'target_rest_seconds', [-5]), [-5])
    falla(item(0, 'target_rest_seconds', [1.5]), [1.5])
    falla(item(0, 'phase', ['warmup']), ['warmup'])
    vale(item(0, 'target_distance_km, target_rest_seconds, phase', [0.4, 30, 'COOLDOWN']), [0.4, 30, 'COOLDOWN'])
  })
})

describe('series y rutinas con los campos nuevos', () => {
  async function appNatacion() {
    const app = await entrenoApp()
    const crol = (await app.h['entreno:exercises.save']({ title: 'Crol ficticio', category: 'SWIM', measure: 'DISTANCE_DURATION' })).id
    const estilos = (await app.h['entreno:exercises.save']({ title: 'Estilos ficticio', category: 'SWIM', measure: 'DISTANCE_DURATION' })).id
    return { ...app, crol, estilos }
  }

  it('una sesión manual guarda y devuelve fase y descanso (detalle, hechos, JSON y restaurado)', async () => {
    const app = await appNatacion()
    const { h, crol, estilos } = app
    const w = await h['entreno:workouts.saveManual']({
      title: 'Natación',
      startTime: '2026-12-01T07:00',
      exercises: [
        { exerciseId: crol, sets: [{ distanceKm: 0.2, phase: 'WARMUP' }] },
        { exerciseId: estilos, sets: [0, 1, 2, 3].map(() => ({ distanceKm: 0.05, phase: 'WARMUP' as const, restSeconds: 15 })) },
        {
          exerciseId: crol,
          sets: [0, 1, 2].map(() => ({ distanceKm: 0.4, phase: 'MAIN' as const, restSeconds: 30, notes: '75 normal + 25 rápido' }))
        },
        { exerciseId: crol, sets: [{ distanceKm: 0.15, phase: 'COOLDOWN', restSeconds: null }] }
      ]
    })
    const leidas = w.exercises.flatMap((e) => e.sets.map((s) => [s.distanceKm, s.phase, s.restSeconds]))
    expect(leidas).toEqual([
      [0.2, 'WARMUP', null],
      ...Array(4).fill([0.05, 'WARMUP', 15]),
      ...Array(3).fill([0.4, 'MAIN', 30]),
      [0.15, 'COOLDOWN', null]
    ])
    expect(h['entreno:workouts.get'](w.id)).toEqual(w)
    expect(setFacts(app.db).map((s) => [s.phase, s.restSeconds])).toEqual(leidas.map(([, p, r]) => [p, r]))

    // Validación con Zod antes de escribir.
    const mal = (set: Record<string, unknown>) =>
      h['entreno:workouts.saveManual']({ title: 'X', startTime: '2026-12-02T07:00', exercises: [{ exerciseId: crol, sets: [set as never] }] })
    await expect(mal({ phase: 'RAPIDO' })).rejects.toThrow(/Fase no válida/)
    await expect(mal({ restSeconds: -10 })).rejects.toThrow(/negativo/)
    await expect(mal({ restSeconds: 12.5 })).rejects.toThrow(/entero/)
    await expect(mal({ distanceKm: 1000.5 })).rejects.toThrow('La distancia no puede pasar de 1000 km')
    await expect(mal({ distanceKm: 1000 })).resolves.toMatchObject({ setCount: 1 })

    // Exportar a JSON y restaurar en otra app conserva las columnas nuevas.
    const exported = exportJsonObject(app.db)
    expect(exported.tables.trn_sets.filter((r) => r.phase === 'MAIN' && r.rest_seconds === 30)).toHaveLength(3)
    const f = path.join(tmpDir(), 'natacion.json')
    fs.writeFileSync(f, JSON.stringify(exported))
    const b = await entrenoApp({ dbPath: null, backupsDir: null }, { ...noDialogs, openFile: async () => f })
    await b.h['entreno:restore.json']()
    expect(exportJsonObject(b.db).tables).toEqual(exported.tables)
    expect(b.h['entreno:workouts.get'](w.id)).toEqual(w)
  })

  it('un JSON de antes de la 2007 (sin las columnas) se restaura con ellas en NULL', async () => {
    const app = await appNatacion()
    await app.h['entreno:workouts.saveManual']({
      title: 'Natación',
      startTime: '2026-12-01T07:00',
      exercises: [{ exerciseId: app.crol, sets: [{ distanceKm: 0.4 }] }]
    })
    await app.h['entreno:routines.save']({ name: 'Natación A', kind: 'SWIM', items: [{ exerciseId: app.crol, targetSets: 3 }] })
    const o = JSON.parse(JSON.stringify(exportJsonObject(app.db)))
    o.schemaVersion = 2006
    for (const [t, nuevas] of Object.entries(NUEVAS)) for (const r of o.tables[t]) for (const c of nuevas) delete r[c]
    const f = path.join(tmpDir(), 'f6.json')
    fs.writeFileSync(f, JSON.stringify(o))
    const b = await entrenoApp({ dbPath: null, backupsDir: null }, { ...noDialogs, openFile: async () => f })
    await b.h['entreno:restore.json']()
    expect(b.db.all('SELECT phase, rest_seconds FROM trn_sets')).toEqual([{ phase: null, rest_seconds: null }])
    expect(b.h['entreno:routines.list']()[0].items[0]).toMatchObject({ targetSets: 3, targetDistanceKm: null, targetRestSeconds: null, phase: null })
  })

  it('las rutinas guardan metros, descanso y fase objetivo de cada ejercicio', async () => {
    const { h, crol, estilos } = await appNatacion()
    const r = await h['entreno:routines.save']({
      name: 'Natación de Michael ficticia',
      kind: 'SWIM',
      items: [
        { exerciseId: crol, targetSets: 1, targetDistanceKm: 0.2, phase: 'WARMUP' },
        { exerciseId: estilos, targetSets: 4, targetDistanceKm: 0.05, phase: 'WARMUP' },
        { exerciseId: crol, targetSets: 3, targetDistanceKm: 0.4, targetRestSeconds: 30, phase: 'MAIN', notes: '75 normal + 25 rápido' },
        { exerciseId: crol, targetSets: 1, targetDistanceKm: 0.15, phase: 'COOLDOWN' }
      ]
    })
    expect(r.items.map((i) => [i.order, i.targetSets, i.targetDistanceKm, i.targetRestSeconds, i.phase, i.notes])).toEqual([
      [0, 1, 0.2, null, 'WARMUP', null],
      [1, 4, 0.05, null, 'WARMUP', null],
      [2, 3, 0.4, 30, 'MAIN', '75 normal + 25 rápido'],
      [3, 1, 0.15, null, 'COOLDOWN', null]
    ])
    expect(h['entreno:routines.list']().find((x) => x.id === r.id)).toEqual(r)
    const mal = (item: Record<string, unknown>) => h['entreno:routines.save']({ name: 'Otra', kind: 'SWIM', items: [{ exerciseId: crol, ...item }] })
    await expect(mal({ targetDistanceKm: -1 })).rejects.toThrow(/negativo/)
    await expect(mal({ targetRestSeconds: 2.5 })).rejects.toThrow(/entero/)
    await expect(mal({ targetDistanceKm: 1500 })).rejects.toThrow('La distancia no puede pasar de 1000 km')
    await expect(mal({ phase: 'FAST' })).rejects.toThrow(/Fase no válida/)
  })

  it('lo importado de Hevy deja fase y descanso en NULL', async () => {
    const { ctx, db } = await entrenoApp()
    escribir(ctx, () =>
      applyHevyWorkouts(db, {
        meta: META,
        newWorkouts: [sesion('Natación', '2026-11-05T07:05', [serie('Swimming', 0, 0, { weightKg: null, reps: null, distanceKm: 0.4, durationSeconds: 480 })])],
        changedWorkouts: []
      })
    )
    expect(db.all('SELECT distance_km, phase, rest_seconds FROM trn_sets')).toEqual([{ distance_km: 0.4, phase: null, rest_seconds: null }])
  })
})
