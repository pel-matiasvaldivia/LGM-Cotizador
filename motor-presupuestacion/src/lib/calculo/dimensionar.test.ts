import { describe, expect, it } from 'vitest'
import {
  buscar, candidatas, ACEROS, E, G, type Seccion,
} from './secciones'
import {
  calcularCb, clasificar, compresion, corte, elegirSeccion, flecha, flexion,
  interaccion, traccion, verificarBarra,
} from './dimensionar'

const F24 = ACEROS['F-24']

function sec(nombre: string): Seccion {
  const s = buscar(nombre)
  if (!s) throw new Error(`no está en el catálogo: ${nombre}`)
  return s
}

describe('el catálogo de secciones', () => {
  it('tiene los perfiles que se usan en naves', () => {
    expect(sec('W410x60').d).toBe(407)
    expect(sec('IPN 300').kgM).toBe(54.2)
    expect(sec('Perfil C 160x60x20 x 3.2 mm').kgM).toBe(7.44)
  })

  it('las propiedades vienen de la tabla, no estimadas', () => {
    const w = sec('W410x60')
    // W 410x180x60: S = 7.610 mm², Ix = 21.570 cm⁴, Wx = 1.060 cm³
    expect(w.a).toBeCloseTo(7610, 0)
    expect(w.ix).toBeCloseTo(21570e4, -4)
    expect(w.sx).toBeCloseTo(1060e3, -2)
  })

  it('el módulo plástico sale mayor que el elástico, pero no mucho', () => {
    for (const n of ['W410x60', 'IPN 300', 'IPB (HEB) 200']) {
      const s = sec(n)
      expect(s.zx).toBeGreaterThan(s.sx)
      expect(s.zx / s.sx).toBeLessThan(1.3)
    }
  })

  it('el radio de giro cierra con el área y la inercia', () => {
    for (const s of candidatas(['Perfil W', 'IPN', 'IPE']).slice(0, 40)) {
      expect(s.rx).toBeCloseTo(Math.sqrt(s.ix / s.a), 0)
      expect(s.ry).toBeCloseTo(Math.sqrt(s.iy / s.a), 0)
    }
  })
})

describe('clasificación de la sección', () => {
  it('los laminados en F-24 son compactos', () => {
    for (const n of ['W410x60', 'IPN 300', 'IPB (HEB) 300', 'IPE 300']) {
      expect(clasificar(sec(n), F24).compacta, n).toBe(true)
    }
  })

  it('avisa que un conformado se verifica por el CIRSOC 303', () => {
    const c = clasificar(sec('Perfil C 160x60x20 x 3.2 mm'), ACEROS['ZAR-280'])
    expect(c.compacta).toBe(false)
    expect(c.avisos.join(' ')).toMatch(/303/)
  })
})

describe('tracción', () => {
  it('da φt·Fy·Ag', () => {
    const s = sec('IPN 200')
    const v = traccion(s, F24, 300e3)
    // 0,90 · 235 MPa · 3350 mm² = 708,5 kN
    expect(v.capacidad).toBeCloseTo((0.9 * 235 * s.a) / 1000, 1)
    expect(v.verifica).toBe(true)
  })

  it('no verifica si se pasa', () => {
    expect(traccion(sec('IPN 200'), F24, 900e3).verifica).toBe(false)
  })
})

describe('compresión', () => {
  it('una columna corta llega casi a la fluencia', () => {
    const s = sec('IPB (HEB) 200')
    const v = compresion(s, F24, 100e3, { lx: 500, ly: 500 })
    const plastico = (0.85 * 235 * s.a) / 1000
    expect(v.capacidad / plastico).toBeGreaterThan(0.95)
  })

  it('una columna esbelta cae por pandeo', () => {
    const s = sec('IPB (HEB) 200')
    const corta = compresion(s, F24, 1, { lx: 1000, ly: 1000 }).capacidad
    const larga = compresion(s, F24, 1, { lx: 8000, ly: 8000 }).capacidad
    expect(larga).toBeLessThan(corta * 0.6)
  })

  it('en el límite λc = 1,5 las dos ramas de la curva coinciden', () => {
    // λc = (kL/r)/π · raíz(Fy/E) = 1,5  →  kL/r = 1,5·π·raíz(E/Fy)
    const s = sec('IPB (HEB) 200')
    const klr = 1.5 * Math.PI * Math.sqrt(E / F24.fy)
    const l = klr * s.ry
    const v = compresion(s, F24, 1, { lx: l, ly: l })
    // Las dos expresiones en λc = 1,5: 0,658^2,25 = 0,3897 y 0,877/2,25 = 0,3898
    const fcr = (v.capacidad * 1000) / (0.85 * s.a)
    expect(fcr / F24.fy).toBeCloseTo(0.39, 2)
  })

  it('rechaza una barra con esbeltez por encima de 200', () => {
    const s = sec('Perfil C 80x40x15 x 1.6 mm')
    const v = compresion(s, ACEROS['ZAR-280'], 1, { lx: 6000, ly: 6000 })
    expect(v.verifica).toBe(false)
    expect(v.detalle).toMatch(/200/)
  })
})

describe('flexión', () => {
  it('con el ala atada llega al momento plástico', () => {
    const s = sec('W410x60')
    const r = flexion(s, F24, 1, { lb: 100 })
    expect(r.gobierna).toBe('plastificación')
    expect(r.mn).toBeCloseTo(F24.fy * s.zx, -6)
  })

  it('Lp sale de 1,76·ry·raíz(E/Fy)', () => {
    const s = sec('W410x60')
    const r = flexion(s, F24, 1, { lb: 100 })
    expect(r.lp).toBeCloseTo(1.76 * s.ry * Math.sqrt(E / F24.fy), 1)
  })

  it('Lr queda por encima de Lp y el momento cae en el medio', () => {
    const s = sec('W410x60')
    const r = flexion(s, F24, 1, { lb: 100 })
    expect(r.lr).toBeGreaterThan(r.lp * 2)

    const medio = flexion(s, F24, 1, { lb: (r.lp + r.lr) / 2 })
    expect(medio.gobierna).toBe('pandeo lateral inelástico')
    expect(medio.mn).toBeLessThan(r.mp)
    expect(medio.mn).toBeGreaterThan(0.5 * r.mp)
  })

  it('más allá de Lr el pandeo es elástico y decrece con la longitud', () => {
    const s = sec('W410x60')
    const { lr } = flexion(s, F24, 1, { lb: 100 })
    const a = flexion(s, F24, 1, { lb: lr * 1.5 })
    const b = flexion(s, F24, 1, { lb: lr * 3 })
    expect(a.gobierna).toBe('pandeo lateral elástico')
    expect(b.mn).toBeLessThan(a.mn)
  })

  it('en Lr el momento nominal vale Mr = (Fy − Fr)·Sx', () => {
    // Es la definición de Lr, y comprobarlo valida que la bisección que lo
    // busca converge al punto correcto.
    const s = sec('W410x60')
    const { lr } = flexion(s, F24, 1, { lb: 100 })
    const enLr = flexion(s, F24, 1, { lb: lr })
    const mr = (F24.fy - 69) * s.sx
    expect(enLr.mn).toBeCloseTo(mr, -6)
  })

  it('el momento crítico elástico coincide con la expresión X1/X2 del reglamento', () => {
    // El art. F1 da Mcr de dos formas algebraicamente iguales. Que las dos
    // den lo mismo confirma que J, Cw y la expresión están bien.
    const s = sec('W410x60')
    const lb = 12000
    const r = flexion(s, F24, 1, { lb })

    const x1 = (Math.PI / s.sx) * Math.sqrt((E * G * s.j * s.a) / 2)
    const x2 = 4 * (s.cw / s.iy) * (s.sx / (G * s.j)) ** 2
    const lambda = lb / s.ry
    const mcrX = s.sx * x1 * (Math.SQRT2 / lambda) * Math.sqrt(1 + (x1 ** 2 * x2) / (2 * lambda ** 2))

    expect(r.mn / mcrX).toBeCloseTo(1, 2)
  })

  it('un tubo no pandea lateralmente', () => {
    const t = sec('Tubo cuadrado 100x100 mm x 2 mm') ?? candidatas(['Tubo cuadrado estructural']).at(-1)!
    const corto = flexion(t, F24, 1, { lb: 100 })
    const largo = flexion(t, F24, 1, { lb: 20000 })
    expect(largo.mn).toBeCloseTo(corto.mn, -3)
  })
})

describe('Cb', () => {
  it('vale 1 con momento constante', () => {
    expect(calcularCb([100, 100, 100, 100, 100])).toBeCloseTo(1, 2)
  })

  it('crece cuando el momento varía a lo largo del tramo', () => {
    // Triangular, de cero a máximo: Cb = 12,5/(2,5+3·0,25+4·0,5+3·0,75) = 1,67
    const cb = calcularCb([0, 25, 50, 75, 100])
    expect(cb).toBeCloseTo(1.67, 1)
  })

  it('nunca pasa de 2,3', () => {
    expect(calcularCb([0, 0, 0, 0, 100])).toBeLessThanOrEqual(2.3)
  })

  it('nunca baja de 1', () => {
    expect(calcularCb([100, 100, 100, 100, 0])).toBeGreaterThanOrEqual(1)
  })
})

describe('corte', () => {
  it('da 0,6·Fy·Aw en un alma robusta', () => {
    const s = sec('IPB (HEB) 200')
    const v = corte(s, F24, 1)
    expect(v.capacidad).toBeCloseTo((0.9 * 0.6 * 235 * s.aw) / 1000, 1)
  })

  it('reduce la capacidad si el alma es esbelta', () => {
    const esbeltas = candidatas(['Perfil C']).filter((s) => (s.d - 2 * s.tf) / s.tw > 2.45 * Math.sqrt(E / 280))
    expect(esbeltas.length).toBeGreaterThan(0)
    const s = esbeltas[0]
    const v = corte(s, ACEROS['ZAR-280'], 1)
    expect(v.capacidad).toBeLessThan((0.9 * 0.6 * 280 * s.aw) / 1000)
    expect(v.detalle).toMatch(/esbelta/)
  })
})

describe('interacción', () => {
  it('usa la expresión de 8/9 cuando el axil pesa', () => {
    const v = interaccion(500, 1000, 100, 1000)
    // 0,5 + 8/9·0,1 = 0,589
    expect(v.demanda).toBeCloseTo(0.589, 2)
    expect(v.articulo).toMatch(/H1\.1 \(a\)/)
  })

  it('usa la otra expresión cuando el axil es chico', () => {
    const v = interaccion(100, 1000, 500, 1000)
    // 0,1/2 + 0,5 = 0,55
    expect(v.demanda).toBeCloseTo(0.55, 2)
    expect(v.articulo).toMatch(/H1\.1 \(b\)/)
  })

  it('no verifica cuando pasa de 1', () => {
    expect(interaccion(900, 1000, 400, 1000).verifica).toBe(false)
  })
})

describe('flechas', () => {
  it('compara contra la luz sobre el divisor', () => {
    const v = flecha('Flecha del dintel', 40, 10000, 200)
    expect(v.capacidad).toBe(50)
    expect(v.verifica).toBe(true)
    expect(flecha('Flecha del dintel', 60, 10000, 200).verifica).toBe(false)
  })
})

describe('elegir la sección', () => {
  it('devuelve la más liviana que verifica', () => {
    const lista = candidatas(['Perfil W'])
    const el = elegirSeccion(lista, F24, { n: -200e3, m: 180e6, v: 90e3 }, { lx: 7000, ly: 3000 })
    expect(el.encontro).toBe(true)
    expect(el.elegida.verifica).toBe(true)
    // Ninguna más liviana que la elegida puede verificar.
    const i = lista.indexOf(el.elegida.seccion)
    for (const s of lista.slice(0, i)) {
      expect(verificarBarra(s, F24, { n: -200e3, m: 180e6, v: 90e3 }, { lx: 7000, ly: 3000 }).verifica, s.nombre).toBe(false)
    }
  })

  it('con más momento elige un perfil más pesado', () => {
    const lista = candidatas(['Perfil W'])
    const p = { lx: 7000, ly: 3000 }
    const chico = elegirSeccion(lista, F24, { n: -100e3, m: 80e6, v: 40e3 }, p)
    const grande = elegirSeccion(lista, F24, { n: -100e3, m: 400e6, v: 150e3 }, p)
    expect(grande.elegida.seccion.kgM).toBeGreaterThan(chico.elegida.seccion.kgM)
  })

  it('arriostrar el ala permite un perfil más liviano', () => {
    const lista = candidatas(['Perfil W'])
    const sol = { n: -100e3, m: 300e6, v: 80e3 }
    const suelto = elegirSeccion(lista, F24, sol, { lx: 7000, ly: 7000 })
    const atado = elegirSeccion(lista, F24, sol, { lx: 7000, ly: 1500 })
    expect(atado.elegida.seccion.kgM).toBeLessThanOrEqual(suelto.elegida.seccion.kgM)
  })

  it('cuando ninguna alcanza, lo dice y devuelve la que menos lejos quedó', () => {
    const lista = candidatas(['Perfil C'])
    const el = elegirSeccion(lista, ACEROS['ZAR-280'], { n: -900e3, m: 900e6, v: 400e3 }, { lx: 6000, ly: 6000 })
    expect(el.encontro).toBe(false)
    expect(el.elegida.verifica).toBe(false)
    expect(el.elegida.relacionMaxima).toBeGreaterThan(1)
  })

  it('informa qué verificación es la que aprieta', () => {
    const el = elegirSeccion(candidatas(['Perfil W']), F24, { n: -50e3, m: 250e6, v: 60e3 }, { lx: 6000, ly: 6000 })
    expect(el.elegida.determinante).toBeTruthy()
    expect(el.elegida.verificaciones.length).toBeGreaterThanOrEqual(4)
  })
})
