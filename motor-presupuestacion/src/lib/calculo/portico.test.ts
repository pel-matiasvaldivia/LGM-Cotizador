// El solver se valida contra los casos que tienen solución exacta de manual.
//
// Es la única manera de saber que está bien: si la viga simplemente apoyada
// da wL²/8 en el centro y 5wL⁴/384EI de flecha, y la empotrada-empotrada da
// wL²/12 en el apoyo, entonces el ensamble, las cargas equivalentes, el
// cambio de coordenadas y la recuperación de esfuerzos están todos bien. Si
// alguno estuviera mal, no habría forma de que los tres números salgan.

import { describe, expect, it } from 'vitest'
import { resolver, type Modelo } from './portico'

const E = 200000 // MPa
const I = 1e8 // mm⁴
const A = 1e4 // mm²

function vigaRecta(largo: number, tramos: number, apoyo: Modelo['nudos'][0]['apoyo'], derecha: Modelo['nudos'][0]['apoyo']) {
  const nudos = Array.from({ length: tramos + 1 }, (_, i) => ({
    x: (largo * i) / tramos,
    y: 0,
    apoyo: i === 0 ? apoyo : i === tramos ? derecha : undefined,
  }))
  const barras = Array.from({ length: tramos }, (_, i) => ({
    a: i, b: i + 1, area: A, inercia: I, e: E, rol: `tramo ${i + 1}`,
  }))
  return { nudos, barras }
}

describe('viga simplemente apoyada con carga uniforme', () => {
  const L = 6000 // mm
  const w = -10 // N/mm, hacia abajo
  const { nudos, barras } = vigaRecta(L, 2, { x: true, y: true }, { y: true })
  const m: Modelo = {
    nudos,
    barras,
    distribuidas: barras.map((_, i) => ({ barra: i, perpendicular: w })),
    nodales: [],
  }
  const r = resolver(m)

  it('da el momento máximo en el centro: wL²/8', () => {
    const exacto = (Math.abs(w) * L ** 2) / 8
    const centro = r.barras[0].estaciones.at(-1)!.m
    expect(Math.abs(centro)).toBeCloseTo(exacto, -2)
  })

  it('da la flecha en el centro: 5wL⁴/384EI', () => {
    const exacto = (5 * Math.abs(w) * L ** 4) / (384 * E * I)
    expect(Math.abs(r.corrimientos[1].dy)).toBeCloseTo(exacto, 3)
  })

  it('reparte la carga mitad y mitad entre los apoyos', () => {
    const total = Math.abs(w) * L
    expect(r.reacciones[0].fy).toBeCloseTo(total / 2, -1)
    expect(r.reacciones[2].fy).toBeCloseTo(total / 2, -1)
  })

  it('no deja momento en los apoyos', () => {
    expect(Math.abs(r.barras[0].estaciones[0].m)).toBeLessThan(1)
  })
})

describe('viga empotrada en los dos extremos con carga uniforme', () => {
  const L = 6000
  const w = -10
  const { nudos, barras } = vigaRecta(L, 2,
    { x: true, y: true, giro: true }, { x: true, y: true, giro: true })
  const m: Modelo = {
    nudos, barras,
    distribuidas: barras.map((_, i) => ({ barra: i, perpendicular: w })),
    nodales: [],
  }
  const r = resolver(m)

  it('da wL²/12 en el empotramiento', () => {
    const exacto = (Math.abs(w) * L ** 2) / 12
    expect(Math.abs(r.barras[0].estaciones[0].m)).toBeCloseTo(exacto, -2)
  })

  it('da wL²/24 en el centro', () => {
    const exacto = (Math.abs(w) * L ** 2) / 24
    expect(Math.abs(r.barras[0].estaciones.at(-1)!.m)).toBeCloseTo(exacto, -2)
  })

  it('da la flecha en el centro: wL⁴/384EI', () => {
    const exacto = (Math.abs(w) * L ** 4) / (384 * E * I)
    expect(Math.abs(r.corrimientos[1].dy)).toBeCloseTo(exacto, 3)
  })
})

describe('voladizo con carga en la punta', () => {
  const L = 3000
  const P = -5000 // N
  const m: Modelo = {
    nudos: [{ x: 0, y: 0, apoyo: { x: true, y: true, giro: true } }, { x: L, y: 0 }],
    barras: [{ a: 0, b: 1, area: A, inercia: I, e: E, rol: 'voladizo' }],
    distribuidas: [],
    nodales: [{ nudo: 1, fy: P }],
  }
  const r = resolver(m)

  it('da PL en el empotramiento', () => {
    expect(Math.abs(r.barras[0].estaciones[0].m)).toBeCloseTo(Math.abs(P) * L, -2)
  })

  it('da la flecha en la punta: PL³/3EI', () => {
    const exacto = (Math.abs(P) * L ** 3) / (3 * E * I)
    expect(Math.abs(r.corrimientos[1].dy)).toBeCloseTo(exacto, 4)
  })

  it('da corte constante igual a la carga', () => {
    for (const e of r.barras[0].estaciones) expect(Math.abs(e.v)).toBeCloseTo(Math.abs(P), -1)
  })
})

describe('barra traccionada', () => {
  const L = 2000
  const P = 50000 // N
  const m: Modelo = {
    nudos: [{ x: 0, y: 0, apoyo: { x: true, y: true, giro: true } }, { x: L, y: 0, apoyo: { y: true } }],
    barras: [{ a: 0, b: 1, area: A, inercia: I, e: E, rol: 'tensor' }],
    distribuidas: [],
    nodales: [{ nudo: 1, fx: P }],
  }
  const r = resolver(m)

  it('da axil de tracción positivo e igual a la carga', () => {
    expect(r.barras[0].estaciones[0].n).toBeCloseTo(P, -1)
    expect(r.barras[0].nMax).toBeCloseTo(P, -1)
  })

  it('da el alargamiento PL/EA', () => {
    expect(r.corrimientos[1].dx).toBeCloseTo((P * L) / (E * A), 6)
  })
})

describe('barra comprimida', () => {
  it('da axil negativo', () => {
    const L = 2000
    const m: Modelo = {
      nudos: [{ x: 0, y: 0, apoyo: { x: true, y: true, giro: true } }, { x: L, y: 0, apoyo: { y: true } }],
      barras: [{ a: 0, b: 1, area: A, inercia: I, e: E, rol: 'puntal' }],
      distribuidas: [],
      nodales: [{ nudo: 1, fx: -30000 }],
    }
    const r = resolver(m)
    expect(r.barras[0].nMin).toBeCloseTo(-30000, -1)
  })
})

describe('pórtico a dos aguas', () => {
  // Nave de 20 m de luz, 6 m de altura de columna, 10% de pendiente.
  const luz = 20000
  const hCol = 6000
  const flecha = (luz / 2) * 0.1
  const w = -2 // N/mm sobre los dinteles
  const m: Modelo = {
    nudos: [
      { x: 0, y: 0, apoyo: { x: true, y: true, giro: true } },
      { x: 0, y: hCol },
      { x: luz / 2, y: hCol + flecha },
      { x: luz, y: hCol },
      { x: luz, y: 0, apoyo: { x: true, y: true, giro: true } },
    ],
    barras: [
      { a: 0, b: 1, area: A, inercia: I, e: E, rol: 'columna izquierda' },
      { a: 1, b: 2, area: A, inercia: I, e: E, rol: 'dintel izquierdo' },
      { a: 2, b: 3, area: A, inercia: I, e: E, rol: 'dintel derecho' },
      { a: 3, b: 4, area: A, inercia: I, e: E, rol: 'columna derecha' },
    ],
    // El eje local y de los dos dinteles apunta hacia arriba (es la normal a
    // la faldón), así que una carga que baja es negativa en los dos.
    distribuidas: [
      { barra: 1, perpendicular: w },
      { barra: 2, perpendicular: w },
    ],
    nodales: [],
  }
  const r = resolver(m)

  it('equilibra: las reacciones verticales igualan la carga aplicada', () => {
    // La carga es normal al faldón, así que su componente vertical por metro
    // de dintel es w·cos(θ), y a lo largo del dintel suma w por la luz: la
    // proyección en planta.
    const total = Math.abs(w) * luz
    const suma = r.reacciones[0].fy + r.reacciones[4].fy
    expect(suma).toBeCloseTo(total, -2)
  })

  it('equilibra: las reacciones horizontales se cancelan', () => {
    expect(r.reacciones[0].fx + r.reacciones[4].fx).toBeCloseTo(0, -1)
  })

  it('sale simétrico', () => {
    expect(r.reacciones[0].fy).toBeCloseTo(r.reacciones[4].fy, -2)
    expect(r.barras[1].mMax).toBeCloseTo(r.barras[2].mMax, -2)
    expect(r.corrimientos[1].dx).toBeCloseTo(-r.corrimientos[3].dx, 3)
  })

  it('da momento en la base, porque las columnas están empotradas', () => {
    expect(Math.abs(r.reacciones[0].momento)).toBeGreaterThan(0)
  })

  it('el momento de la columna en el alero cierra con el del dintel', () => {
    // Equilibrio del nudo: lo que entra por la columna sale por el dintel.
    const columna = Math.abs(r.barras[0].estaciones.at(-1)!.m)
    const dintel = Math.abs(r.barras[1].estaciones[0].m)
    expect(columna).toBeCloseTo(dintel, -2)
  })
})

describe('estructura inestable', () => {
  it('avisa en lugar de devolver números sin sentido', () => {
    const m: Modelo = {
      nudos: [{ x: 0, y: 0, apoyo: { x: true, y: true } }, { x: 1000, y: 0 }],
      barras: [{ a: 0, b: 1, area: A, inercia: I, e: E, rol: 'suelta', articulada: true }],
      distribuidas: [],
      nodales: [{ nudo: 1, fy: -1000 }],
    }
    expect(() => resolver(m)).toThrow(/no es estable|mecanismo/)
  })
})
