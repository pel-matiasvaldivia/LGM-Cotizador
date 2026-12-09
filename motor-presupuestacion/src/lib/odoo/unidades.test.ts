import { describe, expect, it } from 'vitest'
import { convertirCantidad, familiaDe, type LineaAConvertir } from './unidades'

/** Una columna W310x38.7 de 8 m: 38,7 kg/m × 8 m = 309,6 kg cada una. */
function columna(patch: Partial<LineaAConvertir> = {}): LineaAConvertir {
  return { cantidad: 24, unidad: 'u', largoMm: 8000, pesoUnitarioKg: 309.6, ...patch }
}

describe('familiaDe', () => {
  it('reconoce las maneras en que cada sistema escribe la misma unidad', () => {
    expect(familiaDe('u')).toBe('unidad')
    expect(familiaDe('Unidades')).toBe('unidad')
    expect(familiaDe('c/u')).toBe('unidad')
    expect(familiaDe('Barras')).toBe('unidad')
    expect(familiaDe('KG')).toBe('peso')
    expect(familiaDe('Kilogramos')).toBe('peso')
    expect(familiaDe('ml')).toBe('longitud')
    expect(familiaDe('Metros')).toBe('longitud')
    expect(familiaDe('m²')).toBe('area')
  })

  it('no adivina una unidad que no conoce', () => {
    expect(familiaDe('rollos')).toBe('desconocida')
    expect(familiaDe('')).toBe('desconocida')
  })
})

describe('convertirCantidad', () => {
  it('misma familia: el número pasa igual', () => {
    const r = convertirCantidad(columna(), 'Unidades')
    expect(r).toEqual({ ok: true, cantidad: 24, nota: '' })
  })

  it('piezas a kilos: usa el peso de cada pieza', () => {
    // Es el caso frecuente: el cálculo cuenta columnas, Odoo lleva kilos.
    const r = convertirCantidad(columna(), 'kg')
    expect(r.ok && r.cantidad).toBeCloseTo(7430.4, 4)
    expect(r.ok && r.nota).toMatch(/24 piezas × 309.60 kg/)
  })

  it('las toneladas son mil kilos, también dentro de la misma familia', () => {
    const r = convertirCantidad(columna({ unidad: 'kg', cantidad: 2500 }), 'tn')
    expect(r.ok && r.cantidad).toBeCloseTo(2.5, 6)
  })

  it('piezas a metros: usa el largo de cada pieza', () => {
    const r = convertirCantidad(columna(), 'm')
    expect(r.ok && r.cantidad).toBeCloseTo(192, 6)
  })

  it('metros a kilos: deduce el peso por metro del largo y el peso', () => {
    const r = convertirCantidad(columna({ unidad: 'm', cantidad: 100 }), 'kg')
    // 309,6 kg / 8 m = 38,7 kg/m
    expect(r.ok && r.cantidad).toBeCloseTo(3870, 4)
  })

  it('kilos a metros: la inversa', () => {
    const r = convertirCantidad(columna({ unidad: 'kg', cantidad: 3870 }), 'Metros')
    expect(r.ok && r.cantidad).toBeCloseTo(100, 6)
  })

  it('NO convierte piezas a kilos si el renglón no trae el peso', () => {
    // Acá está lo que importa: sin peso, mandar 24 dejaría una lista que pide
    // 24 kg de acero donde hacen falta siete toneladas y media. Preferimos un
    // renglón declarado afuera que un número silenciosamente mal.
    const r = convertirCantidad(columna({ pesoUnitarioKg: 0 }), 'kg')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.motivo).toMatch(/no trae peso/)
  })

  it('NO convierte piezas a metros si el renglón no trae el largo', () => {
    const r = convertirCantidad(columna({ largoMm: 0 }), 'm')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.motivo).toMatch(/no trae largo/)
  })

  it('una unidad que no conoce ninguna de las dos partes deja el renglón afuera', () => {
    expect(convertirCantidad(columna(), 'rollos').ok).toBe(false)
    expect(convertirCantidad(columna({ unidad: 'bolsones' }), 'kg').ok).toBe(false)
  })

  it('no inventa un factor entre metros cuadrados y piezas', () => {
    const r = convertirCantidad(columna(), 'm²')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.motivo).toMatch(/no hay con qué convertir/)
  })
})
