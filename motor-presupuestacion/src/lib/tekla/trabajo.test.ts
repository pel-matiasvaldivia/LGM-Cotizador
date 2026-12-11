import { describe, expect, it } from 'vitest'
import { sitioPorDefecto } from '@/lib/calculo/cargas'
import { calcular, opcionesPorDefecto } from '@/lib/calculo/estructura'
import { modeloDesdeCalculo } from '@/lib/cad/modelo-estructural'
import {
  procesarResultado, SUBCONJUNTO_AGREGADAS, trabajoParaTekla, validarPiezas, VERSION_CONTRATO,
  type PiezaDeTekla, type TrabajoParaTekla,
} from './trabajo'

const modelo = modeloDesdeCalculo(calcular(opcionesPorDefecto(
  { luz: 20, largo: 50, alturaAlero: 8, pendientePct: 10, separacionPorticos: 6.25 },
  sitioPorDefecto('Mendoza', 'Las Heras'), 'ALMA_LLENA',
)))

const datos = {
  trabajoId: 't1',
  proyecto: { id: 'p1', codigo: 'PROY-1', cliente: 'Agro SA' },
  calculo: { version: 2, estado: 'verificado', verificadoPor: 'Ing. X' },
}

/** Lo que devolvería Tekla si dibujó exactamente lo que se le mandó. */
function espejo(t: TrabajoParaTekla): PiezaDeTekla[] {
  return t.piezas.map((p) => ({
    clave: p.clave, guid: `g-${p.clave}`, nombre: p.nombre, perfil: p.perfil, material: p.material,
    largoMm: p.largoMm, pesoKg: (p.kgM * p.largoMm) / 1000, conjunto: '',
  }))
}

describe('trabajoParaTekla', () => {
  const t = trabajoParaTekla(modelo, datos)

  it('manda cada pieza del modelo con su llave, extremos y orientación', () => {
    expect(t.version).toBe(VERSION_CONTRATO)
    expect(t.piezas).toHaveLength(modelo.piezas.length)
    const col = t.piezas.find((p) => p.nombre === 'Columna de pórtico')!
    expect(col.clave).toMatch(/^COL-/)
    expect(col.inicio).toHaveLength(3)
    expect(col.clase).toBe('2')
    expect(new Set(t.piezas.map((p) => p.clave)).size).toBe(t.piezas.length)
  })

  it('sin equivalencia, usa el nombre del cotizador y lo avisa', () => {
    expect(t.piezas.every((p) => !p.perfilDeCatalogo && p.perfil === p.perfilCotizador)).toBe(true)
    expect(t.avisos.some((a) => a.includes('Sin equivalencia'))).toBe(true)
  })

  it('con equivalencia, usa el nombre del catálogo de Tekla', () => {
    const nombre = modelo.piezas[0].perfil.nombre
    const conEq = trabajoParaTekla(modelo, datos, { [nombre]: 'HEA300' })
    const p = conEq.piezas.find((x) => x.perfilCotizador === nombre)!
    expect(p.perfil).toBe('HEA300')
    expect(p.perfilDeCatalogo).toBe(true)
  })
})

describe('procesarResultado', () => {
  const t = trabajoParaTekla(modelo, datos)

  it('si Tekla devuelve lo mismo, no hay cambios y el peso coincide', () => {
    const r = procesarResultado(espejo(t), t)
    expect(r.cambios).toEqual([])
    expect(r.resumen.agregadas).toBe(0)
    expect(r.resumen.piezas).toBe(t.piezas.length)
    expect(r.resumen.diferenciaPeso).toBeCloseTo(0, 6)
    // Las piezas iguales se agrupan en un renglón con su cantidad.
    expect(r.lineas.reduce((s, l) => s + l.cantidad, 0)).toBe(t.piezas.length)
    expect(r.lineas.length).toBeLessThan(t.piezas.length)
    expect(r.lineas.every((l) => l.subconjunto !== SUBCONJUNTO_AGREGADAS)).toBe(true)
  })

  it('detecta perfil cambiado, pieza quitada y piezas agregadas por oficina técnica', () => {
    const piezas = espejo(t)
    const cambiada = piezas[0]
    cambiada.perfil = 'W410x46'
    const quitada = piezas.pop()!
    piezas.push({ clave: null, guid: 'x', nombre: 'PLATE', perfil: 'PL12*250', material: 'F-24', largoMm: 400, pesoKg: 9.4, conjunto: 'A1' })
    piezas.push({ clave: null, guid: 'y', nombre: 'PLATE', perfil: 'PL12*250', material: 'F-24', largoMm: 400, pesoKg: 9.4, conjunto: 'A2' })

    const r = procesarResultado(piezas, t)
    expect(r.cambios).toContainEqual(expect.objectContaining({ clave: cambiada.clave, tipo: 'perfil', despues: 'W410x46' }))
    expect(r.cambios).toContainEqual(expect.objectContaining({ clave: quitada.clave, tipo: 'quitada' }))
    expect(r.resumen).toMatchObject({ agregadas: 2, quitadas: 1 })
    const chapa = r.lineas.find((l) => l.subconjunto === SUBCONJUNTO_AGREGADAS)!
    expect(chapa).toMatchObject({ codigo: 'PL12*250', cantidad: 2, largoMm: 400, pesoUnitarioKg: 9.4 })
  })

  it('un largo distinto en más de 2 cm es un cambio; el redondeo no', () => {
    const piezas = espejo(t)
    piezas[0].largoMm += 5
    piezas[1].largoMm += 150
    const r = procesarResultado(piezas, t)
    const largos = r.cambios.filter((c) => c.tipo === 'largo')
    expect(largos).toHaveLength(1)
    expect(largos[0].clave).toBe(piezas[1].clave)
  })

  it('el perfil se compara sin importar mayúsculas ni si vino con el nombre del cotizador', () => {
    const piezas = espejo(t)
    piezas[0].perfil = piezas[0].perfil.toUpperCase()
    expect(procesarResultado(piezas, t).cambios.filter((c) => c.tipo === 'perfil')).toEqual([])
  })
})

describe('validarPiezas', () => {
  it('rechaza listas vacías y piezas sin perfil, largo o peso', () => {
    expect(validarPiezas([])).toEqual({ error: expect.stringContaining('no tiene piezas') })
    expect(validarPiezas('x')).toEqual({ error: expect.any(String) })
    expect(validarPiezas([{ perfil: 'IPE200', largoMm: 100 }])).toEqual({ error: expect.stringContaining('Pieza 1') })
    expect(validarPiezas([{ perfil: 'IPE200', largoMm: -1, pesoKg: 2 }])).toEqual({ error: expect.any(String) })
  })

  it('normaliza la pieza', () => {
    const r = validarPiezas([{ perfil: ' IPE200 ', largoMm: '6000', pesoKg: 134.4, clave: '' }])
    expect(r).toEqual({ piezas: [expect.objectContaining({ perfil: 'IPE200', largoMm: 6000, clave: null })] })
  })
})
