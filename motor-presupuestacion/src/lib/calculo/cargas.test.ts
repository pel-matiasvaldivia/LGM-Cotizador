import { describe, expect, it } from 'vitest'
import {
  CP_PARED, EXPOSICIONES, G_RAFAGA, GCPI, IMPORTANCIA, KD_EDIFICIOS,
  combinaciones, cpCubierta, cpParedSotavento, derivar, gravitatorias, kz,
  nieveSobreCubierta, presionDinamica, sitioPorDefecto, viento,
  type GeometriaNave,
} from './cargas'

const NAVE: GeometriaNave = {
  luz: 30,
  largo: 61.6,
  alturaAlero: 8,
  pendientePct: 10,
  separacionPorticos: 6,
}

describe('geometría derivada', () => {
  const g = derivar(NAVE)

  it('calcula la pendiente en grados', () => {
    // 10% → atan(0,10) = 5,71°
    expect(g.theta).toBeCloseTo(5.71, 2)
  })

  it('calcula la altura de cumbrera', () => {
    // 8 m + 15 m · 0,10 = 9,50 m
    expect(g.alturaCumbrera).toBeCloseTo(9.5, 3)
  })

  it('para cubiertas de menos de 10° toma la altura del alero', () => {
    expect(g.alturaMedia).toBe(8)
  })

  it('para cubiertas más empinadas toma el promedio', () => {
    const empinada = derivar({ ...NAVE, pendientePct: 30 })
    expect(empinada.theta).toBeGreaterThan(10)
    expect(empinada.alturaMedia).toBeCloseTo((8 + 8 + 4.5) / 2, 3)
  })

  it('mide el faldón sobre la pendiente, no en planta', () => {
    expect(g.largoFaldon).toBeCloseTo(Math.hypot(15, 1.5), 4)
    expect(g.largoFaldon).toBeGreaterThan(15)
  })

  it('cuenta los pórticos', () => {
    // 61,6 m / 6 m ≈ 10 vanos → 11 pórticos
    expect(g.cantidadPorticos).toBe(11)
  })
})

describe('Kz', () => {
  it('vale 1,00 a 10 m en exposición C, que es la definición de la velocidad básica', () => {
    expect(kz(10, 'C')).toBeCloseTo(1.0, 2)
  })

  it('reproduce el valor tabulado de 0,72 a 10 m en exposición B', () => {
    expect(kz(10, 'B')).toBeCloseTo(0.72, 2)
  })

  it('crece con la altura', () => {
    expect(kz(20, 'C')).toBeGreaterThan(kz(10, 'C'))
    expect(kz(40, 'C')).toBeGreaterThan(kz(20, 'C'))
  })

  it('se mantiene constante por debajo de 4,60 m', () => {
    expect(kz(2, 'C')).toBeCloseTo(kz(4.6, 'C'), 6)
    expect(kz(0, 'C')).toBeCloseTo(kz(4.6, 'C'), 6)
  })

  it('un terreno más rugoso frena más el viento', () => {
    expect(kz(10, 'A')).toBeLessThan(kz(10, 'B'))
    expect(kz(10, 'B')).toBeLessThan(kz(10, 'C'))
    expect(kz(10, 'C')).toBeLessThan(kz(10, 'D'))
  })

  it('no pasa de la altura de gradiente', () => {
    const { zg } = EXPOSICIONES.C
    expect(kz(zg + 500, 'C')).toBeCloseTo(kz(zg, 'C'), 6)
  })
})

describe('presión dinámica', () => {
  it('da el orden de magnitud esperable para Mendoza', () => {
    const sitio = sitioPorDefecto('Mendoza')
    // qh = 0,613 · 1,00 · 1,0 · 0,85 · 39² · 1,00 = 792 N/m² = 0,79 kN/m²
    const q = presionDinamica(10, sitio)
    expect(q).toBeCloseTo(0.792, 2)
  })

  it('crece con el cuadrado de la velocidad', () => {
    const a = sitioPorDefecto('Mendoza')
    const b = { ...a, velocidadViento: a.velocidadViento * 2 }
    expect(presionDinamica(10, b) / presionDinamica(10, a)).toBeCloseTo(4, 2)
  })

  it('una obra de categoría III pesa más que una de categoría II', () => {
    const base = sitioPorDefecto('Mendoza')
    const critica = { ...base, categoriaConstruccion: 'III' as const }
    expect(presionDinamica(10, critica) / presionDinamica(10, base)).toBeCloseTo(IMPORTANCIA.III, 3)
  })

  it('usa los factores declarados y no otros', () => {
    const sitio = sitioPorDefecto('Mendoza')
    const esperado = 0.613 * kz(8, 'C') * 1.0 * KD_EDIFICIOS * 39 ** 2 * 1.0 / 1000
    expect(presionDinamica(8, sitio)).toBeCloseTo(esperado, 5)
  })
})

describe('Cp de paredes', () => {
  it('el barlovento empuja', () => {
    expect(CP_PARED.barlovento).toBeGreaterThan(0)
  })

  it('el sotavento succiona menos cuanto más larga es la nave en el sentido del viento', () => {
    expect(cpParedSotavento(1)).toBeCloseTo(-0.5, 3)
    expect(cpParedSotavento(2)).toBeCloseTo(-0.3, 3)
    expect(cpParedSotavento(4)).toBeCloseTo(-0.2, 3)
  })

  it('interpola entre los puntos tabulados', () => {
    expect(cpParedSotavento(1.5)).toBeCloseTo(-0.4, 3)
  })

  it('fuera del rango tabulado se queda en el extremo', () => {
    expect(cpParedSotavento(0.3)).toBeCloseTo(-0.5, 3)
    expect(cpParedSotavento(10)).toBeCloseTo(-0.2, 3)
  })
})

describe('Cp de cubierta', () => {
  it('una nave de poca pendiente usa los coeficientes por franjas', () => {
    const cp = cpCubierta(derivar(NAVE))
    expect(cp.fuente).toMatch(/franjas/)
    // Con h = 8 m y faldón de 15 m, las franjas −0,9 cubren los primeros 8 m
    // y −0,5 los 7 restantes: el promedio queda entre los dos.
    expect(cp.barloventoSuccion).toBeLessThan(-0.5)
    expect(cp.barloventoSuccion).toBeGreaterThan(-0.9)
  })

  it('toda la cubierta de poca pendiente queda en succión', () => {
    const cp = cpCubierta(derivar(NAVE))
    expect(cp.barloventoSuccion).toBeLessThan(0)
    expect(cp.sotavento).toBeLessThan(0)
  })

  it('una cubierta empinada usa la tabla de dos aguas', () => {
    const cp = cpCubierta(derivar({ ...NAVE, pendientePct: 40 }))
    expect(cp.fuente).toMatch(/dos aguas/)
  })

  it('al empinarse, el faldón de barlovento pasa de succionar a empujar', () => {
    const suave = cpCubierta(derivar({ ...NAVE, pendientePct: 20 }))
    const fuerte = cpCubierta(derivar({ ...NAVE, pendientePct: 70 }))
    expect(fuerte.barloventoPresion).toBeGreaterThan(suave.barloventoPresion)
  })

  it('el sotavento siempre succiona', () => {
    for (const p of [10, 20, 30, 50, 70]) {
      expect(cpCubierta(derivar({ ...NAVE, pendientePct: p })).sotavento).toBeLessThan(0)
    }
  })
})

describe('presiones de viento', () => {
  const g = derivar(NAVE)
  const sitio = sitioPorDefecto('Mendoza')
  const v = viento(g, sitio)

  it('la pared de barlovento recibe q·G·Cp', () => {
    expect(v.paredBarlovento).toBeCloseTo(v.qh * G_RAFAGA * CP_PARED.barlovento, 4)
  })

  it('la cubierta se levanta', () => {
    expect(v.cubiertaBarloventoSuccion).toBeLessThan(0)
    expect(v.cubiertaSotavento).toBeLessThan(0)
  })

  it('la succión de cubierta supera al peso propio de una cubierta de chapa', () => {
    // Es la razón por la que la combinación 0,9 D + W gobierna: la chapa pesa
    // 0,05 kN/m² y el viento la levanta con mucho más que eso.
    expect(Math.abs(v.cubiertaBarloventoSuccion)).toBeGreaterThan(0.3)
  })

  it('informa la presión interna de un edificio cerrado', () => {
    expect(v.presionInterna).toBeCloseTo(v.qh * GCPI.cerrado, 4)
  })

  it('deja por escrito de dónde sale cada coeficiente', () => {
    const texto = v.detalle.join(' ')
    expect(texto).toMatch(/Kz/)
    expect(texto).toMatch(/qh/)
    expect(texto).toMatch(/G = 0.85/)
    expect(texto).toMatch(/GCpi/)
    expect(v.cp.fuente).toBeTruthy()
  })
})

describe('nieve', () => {
  it('sin nieve en el terreno no hay nieve en la cubierta', () => {
    expect(nieveSobreCubierta(0, 20)).toBe(0)
  })

  it('hasta 30° la cubierta retiene toda la nieve', () => {
    expect(nieveSobreCubierta(1.0, 10)).toBeCloseTo(1.0, 3)
    expect(nieveSobreCubierta(1.0, 30)).toBeCloseTo(1.0, 3)
  })

  it('se reduce con la pendiente y se anula a 70°', () => {
    expect(nieveSobreCubierta(1.0, 50)).toBeCloseTo(0.5, 3)
    expect(nieveSobreCubierta(1.0, 70)).toBeCloseTo(0, 3)
  })
})

describe('cargas gravitatorias', () => {
  const g = derivar(NAVE)
  const sitio = sitioPorDefecto('Mendoza')
  const c = gravitatorias(g, sitio, {
    tipoCubierta: 'CHAPA_TRAPEZOIDAL',
    tipoCerramiento: 'CHAPA',
    pesoCorreas: 0.08,
    colgado: 0.10,
  })

  it('suma la chapa, las correas y lo que cuelga', () => {
    expect(c.permanenteCubierta).toBeCloseTo(0.05 + 0.08 + 0.10, 4)
  })

  it('el panel sándwich pesa más que la chapa', () => {
    const panel = gravitatorias(g, sitio, {
      tipoCubierta: 'PANEL_SANDWICH', tipoCerramiento: 'CHAPA', pesoCorreas: 0.08, colgado: 0.10,
    })
    expect(panel.permanenteCubierta).toBeGreaterThan(c.permanenteCubierta)
  })

  it('deja por escrito cada componente', () => {
    expect(c.detalle.length).toBeGreaterThanOrEqual(5)
    expect(c.detalle.join(' ')).toMatch(/CIRSOC 101/)
  })
})

describe('combinaciones', () => {
  const combos = combinaciones()

  it('incluye la que suele gobernar en naves livianas', () => {
    const c = combos.find((x) => x.d === 0.9 && x.w > 0)
    expect(c).toBeTruthy()
    expect(c!.estadoViento).toBe('succion')
    expect(c!.porque).toMatch(/succión/i)
  })

  it('el factor de viento es un parámetro, no una constante escondida', () => {
    const con13 = combinaciones(1.3)
    expect(con13.filter((c) => c.w > 0).every((c) => c.w === 1.3)).toBe(true)
    expect(con13.find((c) => c.w > 0)!.nombre).toMatch(/1,3/)
  })

  it('tiene las de gravedad sin viento', () => {
    expect(combos.some((c) => c.d === 1.4 && c.w === 0)).toBe(true)
    expect(combos.some((c) => c.lr === 1.6)).toBe(true)
  })

  it('cada combinación dice para qué sirve', () => {
    for (const c of combos) expect(c.porque.length).toBeGreaterThan(10)
  })
})
