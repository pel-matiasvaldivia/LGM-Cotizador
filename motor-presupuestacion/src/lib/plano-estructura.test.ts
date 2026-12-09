import { describe, expect, it } from 'vitest'
import { encuadrar, metros, pendientePct, type Caja } from './plano-estructura'
import { buildGeometria } from './cad/geometry'

const CAJA: Caja = { ancho: 515, alto: 300, margen: 48 }

describe('el encuadre del plano', () => {
  it('no deforma: una nave el doble de ancha se dibuja el doble de ancha', () => {
    // Dos escalas distintas por eje harían entrar el dibujo igual de bien y
    // mentirían sobre la proporción, que es lo único que un esquema sin
    // acotar transmite.
    const a = encuadrar(20, 10, CAJA)
    const dibujado = (anchoM: number, altoM: number, e: ReturnType<typeof encuadrar>) =>
      [anchoM * e.k, altoM * e.k]
    const [w, h] = dibujado(20, 10, a)
    expect(w / h).toBeCloseTo(2, 6)
  })

  it('entra en la caja dejando el margen para las cotas', () => {
    for (const [w, h] of [[20, 9], [60, 12], [8, 14], [100, 6]]) {
      const e = encuadrar(w, h, CAJA)
      expect(w * e.k).toBeLessThanOrEqual(CAJA.ancho - CAJA.margen * 2 + 0.001)
      expect(h * e.k).toBeLessThanOrEqual(CAJA.alto - CAJA.margen * 2 + 0.001)
    }
  })

  it('aprovecha la caja: toca uno de los dos límites', () => {
    // Si no tocara ninguno, el dibujo saldría más chico de lo que podría y la
    // hoja quedaría vacía al pedo.
    for (const [w, h] of [[20, 9], [8, 14]]) {
      const e = encuadrar(w, h, CAJA)
      const tocaAncho = Math.abs(w * e.k - (CAJA.ancho - CAJA.margen * 2)) < 0.001
      const tocaAlto = Math.abs(h * e.k - (CAJA.alto - CAJA.margen * 2)) < 0.001
      expect(tocaAncho || tocaAlto).toBe(true)
    }
  })

  it('centra el dibujo', () => {
    const e = encuadrar(20, 9, CAJA)
    expect(e.ox * 2 + 20 * e.k).toBeCloseTo(CAJA.ancho, 6)
    expect(e.oy * 2 + 9 * e.k).toBeCloseTo(CAJA.alto, 6)
  })

  it('no explota con medidas absurdas', () => {
    for (const [w, h] of [[0, 0], [-5, 10], [Number.NaN, 8]]) {
      const e = encuadrar(w, h, CAJA)
      expect(Number.isFinite(e.k)).toBe(true)
    }
  })
})

describe('los números del plano', () => {
  it('usa coma decimal, que es como los lee el cliente', () => {
    expect(metros(20)).toBe('20,00 m')
    expect(metros(6.25)).toBe('6,25 m')
    expect(pendientePct(0.1)).toBe('10,0%')
    expect(pendientePct(0.08)).toBe('8,0%')
  })
})

describe('la geometría que alimenta el plano', () => {
  it('la cumbrera queda por encima del alero', () => {
    const g = buildGeometria({ ancho: 20, largo: 50, alturaLibre: 8, tipologia: 'ALMA_LLENA' })
    expect(g.cumbrera).toBeGreaterThan(g.altura)
    // 10% sobre media luz: 8 + 10 × 0,10 = 9
    expect(g.cumbrera).toBeCloseTo(9, 3)
  })

  it('los ejes de pórtico cubren todo el largo', () => {
    const g = buildGeometria({ ancho: 20, largo: 50, alturaLibre: 8 })
    expect(g.ejesX[0]).toBe(0)
    expect(g.ejesX[g.ejesX.length - 1]).toBeCloseTo(g.largo, 3)
    expect(g.ejesX.length).toBe(g.nBahias + 1)
  })
})
