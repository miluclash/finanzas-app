// `npm run dev` trabaja sobre una copia: ni toca la base real ni se lleva el token de Telegram. Carpetas temporales.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let appdata: string
let real: string
let dev: string
beforeEach(() => {
  appdata = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-copia-'))
  real = path.join(appdata, 'Finanzas')
  dev = path.join(appdata, 'Finanzas-dev')
  fs.mkdirSync(real)
  fs.writeFileSync(path.join(real, 'finanzas.sqlite'), 'base uno')
  fs.writeFileSync(path.join(real, '.env'), 'CLAVE=inventada')
})
afterEach(() => fs.rmSync(appdata, { recursive: true, force: true }))

function dev_(args: string[] = [], extra: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, APPDATA: appdata, ...extra }
  if (!extra.FINANZAS_DATA_DIR) delete env.FINANZAS_DATA_DIR
  return spawnSync(process.execPath, ['scripts/dev.mjs', '--solo-copia', ...args], { env, encoding: 'utf8' })
}
const base = (dir: string) => fs.readFileSync(path.join(dir, 'finanzas.sqlite'), 'utf8')

describe('npm run dev con copia', () => {
  it('copia la base, no el .env, y la original queda igual', () => {
    expect(dev_().status).toBe(0)
    expect(base(dev)).toBe('base uno')
    expect(fs.existsSync(path.join(dev, '.env'))).toBe(false)
    expect(fs.readdirSync(real).sort()).toEqual(['.env', 'finanzas.sqlite'])
    expect(base(real)).toBe('base uno')
  })

  it('cada vez es una copia nueva; con --conservar sigue la anterior', () => {
    dev_()
    fs.writeFileSync(path.join(dev, 'finanzas.sqlite'), 'cambios de prueba')
    dev_(['--conservar'])
    expect(base(dev)).toBe('cambios de prueba')
    dev_()
    expect(base(dev)).toBe('base uno')
  })

  it('una carpeta Finanzas-dev que no es suya no se toca', () => {
    fs.mkdirSync(dev)
    fs.writeFileSync(path.join(dev, 'finanzas.sqlite'), 'de otro')
    expect(dev_().status).toBe(1)
    expect(base(dev)).toBe('de otro')
  })

  it('un token pegado en la copia no sobrevive, ni con --conservar', () => {
    dev_()
    for (const args of [[], ['--conservar']]) {
      fs.writeFileSync(path.join(dev, '.env'), 'CLAVE=inventada')
      expect(dev_(args).status).toBe(0)
      expect(fs.existsSync(path.join(dev, '.env'))).toBe(false)
    }
  })

  it('se niega si la carpeta es la real: por FINANZAS_DATA_DIR o por un enlace', () => {
    expect(dev_([], { FINANZAS_DATA_DIR: real }).status).toBe(1)
    fs.writeFileSync(path.join(real, '.copia-de-prueba'), '')
    fs.mkdirSync(path.join(real, 'backups'))
    fs.symlinkSync(real, dev, 'junction')
    expect(dev_().status).toBe(1)
    expect(fs.readdirSync(real).sort()).toEqual(['.copia-de-prueba', '.env', 'backups', 'finanzas.sqlite'])
    fs.unlinkSync(dev)
  })

  it('sin base real quita la copia vieja; con FINANZAS_DATA_DIR o --real no copia nada', () => {
    dev_()
    fs.rmSync(path.join(real, 'finanzas.sqlite'))
    expect(dev_().status).toBe(0)
    expect(fs.existsSync(path.join(dev, 'finanzas.sqlite'))).toBe(false)
    fs.rmSync(dev, { recursive: true })
    expect(dev_([], { FINANZAS_DATA_DIR: path.join(appdata, 'otra') }).status).toBe(0)
    expect(dev_(['--real']).status).toBe(0)
    expect(fs.existsSync(dev)).toBe(false)
  })
})
