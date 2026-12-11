import { describe, expect, it } from 'vitest'
import { calcularAnalisis, camposDelRatio } from './analisis-precios'

const categorias = [
  { id: 'of', costoHoraUsd: 10 },
  { id: 'ay', costoHoraUsd: 6 },
  { id: 'nada', costoHoraUsd: 0 },
]

describe('calcularAnalisis', () => {
  it('suma materiales con desperdicio y mano de obra por etapa', () => {
    const r = calcularAnalisis([
      { tipo: 'material', cantidad: 25, desperdicioPct: 8, precioUnitarioUsd: 1.5 }, // 25 kg acero
      { tipo: 'material', cantidad: 0.1, precioUnitarioUsd: 20 },                    // pintura
      { tipo: 'mano_obra', cantidad: 0.5, categoriaId: 'of', etapa: 'fabricacion' },
      { tipo: 'mano_obra', cantidad: 0.5, categoriaId: 'ay', etapa: 'fabricacion' },
      { tipo: 'mano_obra', cantidad: 0.3, categoriaId: 'of', etapa: 'montaje' },
    ], categorias)
    expect(r.materialUsd).toBeCloseTo(25 * 1.08 * 1.5 + 2, 6)
    expect(r.moFabUsd).toBeCloseTo(5 + 3, 6)
    expect(r.moMontajeUsd).toBeCloseTo(3, 6)
    expect(r.moUsd).toBeCloseTo(11, 6)
    expect(r.hhFab).toBeCloseTo(1, 6)
    expect(r.hhMontaje).toBeCloseTo(0.3, 6)
    expect(r.totalUsd).toBeCloseTo(r.materialUsd + 11, 6)
    expect(r.sinCosto).toBe(0)
  })

  it('las horas sin costo hora cuentan como horas pero se avisan', () => {
    const r = calcularAnalisis([
      { tipo: 'mano_obra', cantidad: 2, categoriaId: 'nada' },
      { tipo: 'mano_obra', cantidad: 1, categoriaId: null },
      { tipo: 'mano_obra', cantidad: 1, categoriaId: 'borrada' },
    ], categorias)
    expect(r.hhFab).toBe(4)
    expect(r.moUsd).toBe(0)
    expect(r.sinCosto).toBe(3)
  })

  it('ignora negativos y valores no numéricos', () => {
    const r = calcularAnalisis([
      { tipo: 'material', cantidad: -3, precioUnitarioUsd: 10 },
      { tipo: 'material', cantidad: Number.NaN, precioUnitarioUsd: 10 },
      { tipo: 'mano_obra', cantidad: -1, categoriaId: 'of' },
    ], categorias)
    expect(r.totalUsd).toBe(0)
    expect(r.hhFab).toBe(0)
  })

  it('sin líneas da todo en cero', () => {
    expect(calcularAnalisis([], categorias).totalUsd).toBe(0)
  })
})

describe('camposDelRatio', () => {
  it('pasa el análisis a las columnas que lee el motor', () => {
    const r = calcularAnalisis([
      { tipo: 'material', cantidad: 1, precioUnitarioUsd: 100 },
      { tipo: 'mano_obra', cantidad: 2, categoriaId: 'of', etapa: 'montaje' },
    ], categorias)
    expect(camposDelRatio(r, 1000)).toEqual({
      precioMaterialUsd: 100,
      precioMoUsd: 20,
      precioMoFabUsd: 0,
      precioMoMontajeUsd: 20,
      precioUnitarioUsd: 120,
      precioUnitarioArs: 120000,
      hhFabPorUnidad: 0,
      hhMontajePorUnidad: 2,
    })
  })
})
