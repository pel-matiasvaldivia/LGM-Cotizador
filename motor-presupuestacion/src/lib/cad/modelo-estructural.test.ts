import { describe, expect, it } from 'vitest'
import { sitioPorDefecto, type GeometriaNave } from '@/lib/calculo/cargas'
import { calcular, opcionesPorDefecto, type Calculo } from '@/lib/calculo/estructura'
import { diferencias, modeloDesdeCalculo, vanosDesdeLosExtremos } from './modelo-estructural'

const NAVE: GeometriaNave = {
  luz: 20, largo: 50, alturaAlero: 8, pendientePct: 10, separacionPorticos: 6.25,
}

function calc(cambios: Partial<GeometriaNave> = {}, tipologia = 'ALMA_LLENA', extra = {}): Calculo {
  return calcular({
    ...opcionesPorDefecto({ ...NAVE, ...cambios }, sitioPorDefecto('Mendoza', 'Las Heras'), tipologia),
    ...extra,
  })
}

describe('el modelo dice lo mismo que el cálculo', () => {
  for (const tipologia of ['ALMA_LLENA', 'ALVEOLAR', 'RETICULADA']) {
    it(`${tipologia}: cada elemento tiene tantas piezas como cuenta el cálculo, y del mismo largo`, () => {
      const c = calc({}, tipologia)
      const m = modeloDesdeCalculo(c)
      for (const e of c.elementos) {
        const piezas = m.piezas.filter((p) => p.rol === e.rol)
        expect(piezas, e.rol).toHaveLength(e.cantidad)
        // El largo de cada pieza es el del despiece: es el mismo acero, dicho dos veces.
        for (const p of piezas) expect(Math.abs(p.largoMm - e.largoMm), e.rol).toBeLessThanOrEqual(2)
        expect(new Set(piezas.map((p) => p.perfil.nombre))).toEqual(new Set([e.seccion.nombre]))
      }
      // Ningún aviso de que el modelo y el cálculo no cuadren.
      expect(m.avisos.filter((a) => /el modelo tiene|miden distinto|no se reparten/.test(a))).toEqual([])
    })
  }

  it('las llaves no se repiten', () => {
    const m = modeloDesdeCalculo(calc())
    expect(new Set(m.piezas.map((p) => p.clave)).size).toBe(m.piezas.length)
  })

  it('los pórticos van de punta a punta de la nave', () => {
    const m = modeloDesdeCalculo(calc())
    expect(m.ejesX[0]).toBe(0)
    expect(m.ejesX[m.ejesX.length - 1]).toBe(50000)
    expect(m.ejesX).toHaveLength(9)
  })
})

describe('la orientación de las secciones', () => {
  const m = modeloDesdeCalculo(calc())
  const pieza = (clave: string) => m.piezas.find((p) => p.clave === clave)!

  it('la columna tiene la altura de la sección en el plano del pórtico', () => {
    // Girada 90° flexionaría por su eje débil: es otro cálculo.
    expect(pieza('COL-3-A').canto).toEqual({ x: 0, y: 1, z: 0 })
  })

  it('el dintel tiene la altura perpendicular a la cubierta', () => {
    const d = pieza('DIN-3-A')
    const largo = { x: d.b.x - d.a.x, y: d.b.y - d.a.y, z: d.b.z - d.a.z }
    const producto = largo.x * d.canto.x + largo.y * d.canto.y + largo.z * d.canto.z
    expect(Math.abs(producto)).toBeLessThan(1e-6)
    expect(d.canto.z).toBeGreaterThan(0.99)
  })

  it('la correa de cubierta apoya sobre el dintel, no adentro de él', () => {
    const c = pieza('CC-2-A-1')
    const din = pieza('DIN-2-A')
    // Sobre el eje del dintel, a media altura de las dos secciones.
    const apoyo = din.perfil.alturaMm / 2 + c.perfil.alturaMm / 2
    expect(c.a.z).toBeGreaterThan(8000 + apoyo * 0.99 - 1)
  })

  it('la correa lateral va por fuera de la columna, donde se atornilla la chapa', () => {
    expect(pieza('CL-2-A-3').a.y).toBeLessThan(0)
    expect(pieza('CL-2-B-3').a.y).toBeGreaterThan(20000)
  })
})

describe('las llaves no cambian entre versiones del cálculo', () => {
  it('cambiar un perfil no cambia ninguna llave', () => {
    const v1 = modeloDesdeCalculo(calc())
    const v2 = modeloDesdeCalculo(calc({}, 'ALMA_LLENA', { forzados: { 'Columna de pórtico': 'W530x66' } }))
    expect(v2.piezas.map((p) => p.clave).sort()).toEqual(v1.piezas.map((p) => p.clave).sort())
  })

  it('las diferencias dicen qué piezas cambiaron de perfil y nada más', () => {
    const v1 = modeloDesdeCalculo(calc())
    const v2 = modeloDesdeCalculo(calc({}, 'ALMA_LLENA', { forzados: { 'Columna de pórtico': 'W530x66' } }))
    const cambios = diferencias(v1, v2)

    const columnas = cambios.filter((c) => c.tipo === 'perfil' && c.clave.startsWith('COL-'))
    expect(columnas).toHaveLength(18)
    expect(columnas[0].despues).toBe('W530x66')
    expect(cambios.some((c) => c.tipo === 'agregada' || c.tipo === 'quitada')).toBe(false)
  })

  it('una nave más larga agrega pórticos y no renombra los que ya estaban', () => {
    const v1 = modeloDesdeCalculo(calc())
    const v2 = modeloDesdeCalculo(calc({ largo: 56.25 }))
    const cambios = diferencias(v1, v2)
    expect(cambios.filter((c) => c.tipo === 'agregada' && /^COL-10-/.test(c.clave))).toHaveLength(2)
    expect(cambios.some((c) => c.tipo === 'quitada')).toBe(false)
    // La columna del eje 1 sigue siendo la misma pieza.
    expect(cambios.some((c) => c.clave === 'COL-1-A')).toBe(false)
  })

  it('dos modelos iguales no tienen diferencias', () => {
    expect(diferencias(modeloDesdeCalculo(calc()), modeloDesdeCalculo(calc()))).toEqual([])
  })
})

describe('lo que el modelo avisa', () => {
  it('un cálculo viejo, hecho con la separación pedida y no la real, se detecta', () => {
    // Así guardaba la geometría el motor antes de la corrección: 50 m con
    // pórticos "cada 6 m" son 9 pórticos cada 6,25.
    const c = calc()
    const viejo = { ...c, geometria: { ...c.geometria, separacionPorticos: 6 } }
    const m = modeloDesdeCalculo(viejo)
    expect(m.avisos.join(' ')).toMatch(/anterior a la corrección/)
    // Y el modelo igual dibuja la nave entera, no 48 m de 50.
    expect(m.ejesX[m.ejesX.length - 1]).toBe(50000)
  })

  it('dice dónde ubicó el arriostramiento, porque el cálculo no lo dice', () => {
    expect(modeloDesdeCalculo(calc()).avisos.join(' ')).toMatch(/no dice cuáles/)
  })

  it('en alveolar y reticulada avisa que el pórtico es una barra equivalente', () => {
    expect(modeloDesdeCalculo(calc({}, 'RETICULADA')).avisos.join(' ')).toMatch(/barra equivalente/)
    expect(modeloDesdeCalculo(calc({}, 'ALMA_LLENA')).avisos.join(' ')).not.toMatch(/barra equivalente/)
  })

  it('avisa la correa lateral a nivel del piso', () => {
    expect(modeloDesdeCalculo(calc()).avisos.join(' ')).toMatch(/a ras del suelo/)
  })
})

describe('vanosDesdeLosExtremos', () => {
  it('arranca por las puntas, que es donde llega la fuerza del frontón', () => {
    expect(vanosDesdeLosExtremos(8, 1)).toEqual([0])
    expect(vanosDesdeLosExtremos(8, 2)).toEqual([0, 7])
    expect(vanosDesdeLosExtremos(8, 3)).toEqual([0, 1, 7])
    expect(vanosDesdeLosExtremos(8, 4)).toEqual([0, 1, 6, 7])
  })

  it('no pide más vanos de los que hay', () => {
    expect(vanosDesdeLosExtremos(2, 5)).toEqual([0, 1])
    expect(vanosDesdeLosExtremos(1, 1)).toEqual([0])
  })
})
