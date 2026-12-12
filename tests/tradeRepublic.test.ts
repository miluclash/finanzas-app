import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { allBalances } from '../src/shared/modules/finanzas/ledger'
import { portfolioSummary } from '../src/shared/modules/finanzas/investments'
import { applyTradeRepublic, parseCsv, previewTradeRepublicText } from '../src/main/modules/finanzas/importTradeRepublic'
import { saveInstrument, saveOp } from '../src/main/modules/finanzas/investments'
import { account, escribir, memoryApp } from './helpers'

const sample = fs.readFileSync(path.join(__dirname, 'fixtures/tr-sample.csv'), 'utf8')

describe('importador de Trade Republic', () => {
  it('lee CSV con comillas y comas dentro de campos', () => {
    expect(parseCsv('"a","b, c"\n"1","2"')).toEqual([['a', 'b, c'], ['1', '2']])
  })

  it('vista previa: tipos, activos nuevos, efectivo y filas no soportadas', async () => {
    const s = await memoryApp()
    const p = previewTradeRepublicText(s, sample, 'x.csv')
    expect(p.rows.map((r) => r.kind)).toEqual(['DEPOSIT', 'BUY', 'BUY', 'DIVIDEND', 'INTEREST'])
    expect(p.skipped).toHaveLength(1)
    expect(p.newInstruments.map((i) => [i.name, i.assetClass])).toEqual([
      ['Xtrackers MSCI World UCITS ETF 1C', 'ETF'],
      ['CHEVRON', 'STOCK']
    ])
    // 100 netos − 51 − 21 + 0,15 + 0,01
    expect(p.totals.cashCents).toBe(10000 - 5100 - 2100 + 15 + 1)
  })

  it('aplica: crea bróker, transferencias, operaciones, y no duplica al reimportar', async () => {
    const s = await memoryApp()
    const santander = account(s, { name: 'Santander', openingBalanceCents: 100000, openingDate: '2026-06-01' })
    const p = previewTradeRepublicText(s, sample, 'x.csv')
    const r = escribir(s, () => applyTradeRepublic(s, p.token, { brokerAccountId: null, sourceAccountId: santander.id }))
    expect(r.created).toBe(5)
    const ctx = s.ctx()
    const bal = new Map(allBalances(ctx).map((b) => [b.accountId, b.cashCents]))
    expect(bal.get(santander.id)).toBe(100000 - 10100)
    expect(bal.get(r.brokerAccountId)).toBe(10000 - 5100 - 2100 + 15 + 1)
    expect(ctx.instruments).toHaveLength(2)
    expect(portfolioSummary(ctx).cashCents).toBe(2816)
    const again = previewTradeRepublicText(s, sample, 'x.csv')
    expect(again.rows.every((x) => x.duplicate)).toBe(true)
    expect(escribir(s, () => applyTradeRepublic(s, again.token, { brokerAccountId: r.brokerAccountId, sourceAccountId: santander.id })).created).toBe(0)
  })

  it('lo anterior a la cuenta de origen va al saldo inicial del bróker', async () => {
    const s = await memoryApp()
    const santander = account(s, { name: 'Santander', openingBalanceCents: 0, openingDate: '2026-07-01' })
    const p = previewTradeRepublicText(s, sample, 'x.csv')
    const r = escribir(s, () => applyTradeRepublic(s, p.token, { brokerAccountId: null, sourceAccountId: santander.id }))
    const ctx = s.ctx()
    const broker = ctx.accountById.get(r.brokerAccountId)!
    expect(broker.openingDate).toBe('2026-07-01')
    expect(broker.openingBalanceCents).toBe(10000 - 5100 - 2100)
    expect(broker.initialContributionsCents).toBe(10100)
    expect(allBalances(ctx).find((b) => b.accountId === santander.id)!.balanceCents).toBe(0)
    expect(allBalances(ctx).find((b) => b.accountId === broker.id)!.cashCents).toBe(2816)
  })

  it('no duplica lo que ya estaba apuntado a mano (aunque el CSV parta la compra en dos filas)', async () => {
    const s = await memoryApp()
    const santander = account(s, { name: 'Santander', openingBalanceCents: 100000, openingDate: '2026-06-01' })
    const broker = account(s, { name: 'Trade Republic', type: 'INVESTMENT', openingBalanceCents: 0, openingDate: '2026-06-01' })
    escribir(s, () => {
      const world = saveInstrument(s, { name: 'World', isin: 'IE00BJ0KDQ92', assetClass: 'ETF', currency: 'EUR', accountId: broker.id, active: true })
      saveOp(s, { date: '2026-06-03', accountId: broker.id, instrumentId: world.id, type: 'BUY', quantity: '0.5', price: '100', amountCents: null, feeCents: 100, taxCents: 0, affectsCash: true, notes: null })
      saveOp(s, { date: '2026-08-01', accountId: broker.id, instrumentId: null, type: 'INTEREST', quantity: null, price: null, amountCents: 1, feeCents: 0, taxCents: 0, affectsCash: true, notes: null })
    })
    // el CSV parte la compra de 0,5 en 0,3 + 0,2
    const split = sample.replace(
      /^(.*"BUY","FUND".*?)"0\.5","100\.00","-50\.00"(.*)"t2"(.*)$/m,
      (_m, a, b, c) => `${a}"0.3","100.00","-30.00"${b}"t2a"${c}\n${a}"0.2","100.00","-20.00"${b}"t2b"${c}`
    )
    const p = previewTradeRepublicText(s, split, 'x.csv')
    expect(p.rows.filter((r) => r.manualMatch).map((r) => r.id)).toEqual(['t2a', 't2b', 't5'])
    expect(p.rows.find((r) => r.id === 't3')!.duplicate).toBe(false)
    const r = escribir(s, () => applyTradeRepublic(s, p.token, { brokerAccountId: broker.id, sourceAccountId: santander.id }))
    expect(r.created).toBe(3)
    expect(r.skippedDuplicates).toBe(3)
    expect(s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM investment_ops WHERE type = 'BUY'")!.n).toBe(2)
  })

  it('una compra a mano con otras unidades no tapa la del CSV', async () => {
    const s = await memoryApp()
    const broker = account(s, { name: 'Trade Republic', type: 'INVESTMENT', openingBalanceCents: 0, openingDate: '2026-06-01' })
    escribir(s, () => {
      const world = saveInstrument(s, { name: 'World', isin: 'IE00BJ0KDQ92', assetClass: 'ETF', currency: 'EUR', accountId: broker.id, active: true })
      saveOp(s, { date: '2026-06-03', accountId: broker.id, instrumentId: world.id, type: 'BUY', quantity: '0.4', price: '100', amountCents: null, feeCents: 100, taxCents: 0, affectsCash: true, notes: null })
    })
    const p = previewTradeRepublicText(s, sample, 'x.csv')
    expect(p.rows.some((r) => r.manualMatch)).toBe(false)
  })
})
