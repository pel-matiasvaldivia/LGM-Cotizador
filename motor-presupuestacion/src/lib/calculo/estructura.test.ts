// Estos tests no fijan qué perfil tiene que salir: fijan cómo tiene que
// comportarse el motor cuando cambia un dato. Un test que exige "acá va un
// W410x60" se rompe el día que se corrige un coeficiente, y encima no dice
// nada sobre si el cálculo está bien. Un test que exige "si la luz crece, el
// acero crece" dice algo que tiene que ser verdad siempre.

import { describe, expect, it } from 'vitest'
import { sitioPorDefecto, type GeometriaNave } from './cargas'
import { calcular, opcionesPorDefecto, FAMILIAS_POR_TIPOLOGIA } from './estructura'

const NAVE: GeometriaNave = {
  luz: 30, largo: 61.6, alturaAlero: 8, pendientePct: 10, separacionPorticos: 6,
}

function correr(cambios: Partial<GeometriaNave> = {}, tipologia = 'ALMA_LLENA', extra = {}) {
  const o = {
    ...opcionesPorDefecto({ ...NAVE, ...cambios }, sitioPorDefecto('Mendoza', 'Las Heras'), tipologia),
    ...extra,
  }
  return calcular(o)
}

describe('el cálculo de una nave real', () => {
  const c = correr()

  it('verifica con el catálogo de los proveedores', () => {
    expect(c.verifica).toBe(true)
    // La única advertencia es la de la separación: 61,6 m no se divide en
    // vanos de 6 m, y los 11 pórticos quedan cada 6,16 m.
    expect(c.advertencias).toHaveLength(1)
    expect(c.advertencias[0]).toMatch(/quedan cada 6.16 m/)
  })

  it('calcula con la separación que resulta, no con la pedida', () => {
    // Antes calculaba las correas con 6,00 m de luz donde había 6,16, y las
    // mandaba a cortar de 6000 mm para vanos de 6160.
    expect(c.geometria.cantidadPorticos).toBe(11)
    expect(c.geometria.separacionPorticos).toBeCloseTo(6.16, 6)
    const correa = c.elementos.find((e) => e.rol === 'Correa de cubierta')!
    expect(correa.largoMm).toBe(6160)
    const diagonal = c.elementos.find((e) => e.rol === 'Diagonal de cruz de San Andrés')!
    expect(diagonal.largoMm).toBe(Math.round(Math.hypot(6.16, 8) * 1000))
  })

  it('una separación que divide el largo no genera advertencia', () => {
    const exacta = correr({ largo: 60 })
    expect(exacta.advertencias.some((a) => /no se divide/.test(a))).toBe(false)
    expect(exacta.geometria.separacionPorticos).toBe(6)
  })

  it('da un consumo de acero del orden del de una nave industrial', () => {
    // Una nave de 30 m de luz se resuelve entre 20 y 50 kg de acero por m².
    // Fuera de esa banda hay un error de un orden de magnitud en algún lado.
    expect(c.kgPorM2).toBeGreaterThan(15)
    expect(c.kgPorM2).toBeLessThan(60)
  })

  it('converge en pocas vueltas', () => {
    expect(c.iteraciones).toBeLessThanOrEqual(4)
  })

  it('dimensiona todo lo que lleva la nave', () => {
    const roles = c.elementos.map((e) => e.rol)
    expect(roles).toContain('Columna de pórtico')
    expect(roles).toContain('Dintel de pórtico')
    expect(roles).toContain('Correa de cubierta')
    expect(roles).toContain('Correa de cierre lateral')
    expect(roles).toContain('Diagonal de cruz de San Andrés')
  })

  it('cada elemento dice qué verificación lo determinó y con qué combinación', () => {
    for (const e of c.elementos) {
      expect(e.determinante, e.rol).toBeTruthy()
      expect(e.combinacion, e.rol).toBeTruthy()
      expect(e.verificaciones.length, e.rol).toBeGreaterThan(0)
      for (const v of e.verificaciones) {
        expect(v.articulo, `${e.rol} / ${v.concepto}`).toBeTruthy()
        expect(v.detalle.length, `${e.rol} / ${v.concepto}`).toBeGreaterThan(20)
      }
    }
  })

  it('deja por escrito todo lo que supuso', () => {
    expect(c.supuestos.length).toBeGreaterThanOrEqual(8)
    const texto = c.supuestos.join(' ')
    expect(texto).toMatch(/Separación de pórticos/)
    expect(texto).toMatch(/correas de cubierta/)
    expect(texto).toMatch(/articulada|empotrada/)
    expect(texto).toMatch(/uniones/)
    expect(texto).toMatch(/fundaciones/)
  })

  it('el despiece pesa lo mismo que la estructura dimensionada', () => {
    const delDespiece = c.despiece.reduce((s, l) => s + l.pesoTotalKg, 0)
    expect(delDespiece).toBeCloseTo(c.pesoEstructuraKg, 0)
  })

  it('cada línea del despiece dice de qué elemento del cálculo salió', () => {
    for (const l of c.despiece) {
      expect(l.origen).toBeTruthy()
      expect(l.cantidad).toBeGreaterThan(0)
      expect(l.largoMm).toBeGreaterThan(0)
      expect(l.pesoTotalKg).toBeGreaterThan(0)
      expect(l.subconjunto).toBeTruthy()
    }
  })

  it('la succión de viento es la que gobierna el pórtico de una nave liviana', () => {
    const portico = c.elementos.filter((e) => e.rol.includes('pórtico'))
    expect(portico.every((e) => /succi[óo]n/i.test(e.combinacion))).toBe(true)
  })
})

describe('cómo responde a la geometría', () => {
  it('más luz, más acero por metro cuadrado', () => {
    const chica = correr({ luz: 15 })
    const grande = correr({ luz: 35 })
    expect(grande.kgPorM2).toBeGreaterThan(chica.kgPorM2)
  })

  it('más alto, columnas más cargadas', () => {
    const baja = correr({ alturaAlero: 6 })
    const alta = correr({ alturaAlero: 12 })
    const col = (c: ReturnType<typeof correr>) =>
      c.elementos.find((e) => e.rol === 'Columna de pórtico')!
    expect(col(alta).seccion.kgM).toBeGreaterThanOrEqual(col(baja).seccion.kgM)
  })

  it('pórticos más separados, correas más pesadas', () => {
    const junto = correr({ separacionPorticos: 4 })
    const separado = correr({ separacionPorticos: 8 })
    const correa = (c: ReturnType<typeof correr>) =>
      c.elementos.find((e) => e.rol === 'Correa de cubierta')!
    expect(correa(separado).seccion.kgM).toBeGreaterThan(correa(junto).seccion.kgM)
  })

  it('una nave más larga lleva más pórticos y más kilos totales', () => {
    const corta = correr({ largo: 30 })
    const larga = correr({ largo: 90 })
    expect(larga.geometria.cantidadPorticos).toBeGreaterThan(corta.geometria.cantidadPorticos)
    expect(larga.pesoEstructuraKg).toBeGreaterThan(corta.pesoEstructuraKg)
  })

  it('el kg/m² casi no cambia al alargar la nave', () => {
    // Alargar una nave repite el mismo pórtico: el acero por metro cuadrado
    // tiene que quedar parecido. Si cambiara mucho, algo se está contando por
    // nave en lugar de por pórtico.
    const corta = correr({ largo: 36 })
    const larga = correr({ largo: 90 })
    expect(Math.abs(larga.kgPorM2 - corta.kgPorM2) / corta.kgPorM2).toBeLessThan(0.25)
  })
})

describe('cómo responde al sitio', () => {
  it('más viento, más acero', () => {
    const mendoza = correr()
    const o = opcionesPorDefecto(NAVE, sitioPorDefecto('Santa Cruz'), 'ALMA_LLENA')
    const patagonia = calcular(o)
    expect(patagonia.viento.qh).toBeGreaterThan(mendoza.viento.qh)
    expect(patagonia.pesoEstructuraKg).toBeGreaterThan(mendoza.pesoEstructuraKg)
  })

  it('una obra en cordillera con nieve pesa más que la misma en el llano', () => {
    const base = sitioPorDefecto('Mendoza')
    const llano = calcular(opcionesPorDefecto(NAVE, base, 'ALMA_LLENA'))
    const cordillera = calcular(opcionesPorDefecto(
      NAVE, { ...base, nieveTerreno: 2.0 }, 'ALMA_LLENA',
    ))
    expect(cordillera.cargas.nieve).toBeGreaterThan(0)
    expect(cordillera.pesoEstructuraKg).toBeGreaterThan(llano.pesoEstructuraKg)
  })

  it('un terreno más abrigado baja la presión de viento', () => {
    const base = sitioPorDefecto('Mendoza')
    const abierto = calcular(opcionesPorDefecto(NAVE, base, 'ALMA_LLENA'))
    const urbano = calcular(opcionesPorDefecto(NAVE, { ...base, exposicion: 'B' }, 'ALMA_LLENA'))
    expect(urbano.viento.qh).toBeLessThan(abierto.viento.qh)
  })

  it('una obra de categoría más exigente pesa más', () => {
    const base = sitioPorDefecto('Mendoza')
    const normal = calcular(opcionesPorDefecto(NAVE, base, 'ALMA_LLENA'))
    const critica = calcular(opcionesPorDefecto(
      NAVE, { ...base, categoriaConstruccion: 'III' }, 'ALMA_LLENA',
    ))
    expect(critica.viento.qh).toBeGreaterThan(normal.viento.qh)
  })
})

describe('las decisiones de proyecto', () => {
  it('empotrar las bases ahorra acero en el pórtico', () => {
    const articulada = correr({}, 'ALMA_LLENA', { baseEmpotrada: false })
    const empotrada = correr({}, 'ALMA_LLENA', { baseEmpotrada: true })
    expect(empotrada.pesoEstructuraKg).toBeLessThan(articulada.pesoEstructuraKg)
  })

  it('un panel sándwich pesa más y permite correas más separadas', () => {
    const chapa = calcular(opcionesPorDefecto(
      NAVE, sitioPorDefecto('Mendoza'), 'ALMA_LLENA', 'CHAPA_TRAPEZOIDAL',
    ))
    const panel = calcular(opcionesPorDefecto(
      NAVE, sitioPorDefecto('Mendoza'), 'ALMA_LLENA', 'PANEL_SANDWICH',
    ))
    expect(panel.cargas.permanenteCubierta).toBeGreaterThan(chapa.cargas.permanenteCubierta)
    expect(panel.opciones.separacionCorreasCubierta)
      .toBeGreaterThan(chapa.opciones.separacionCorreasCubierta)
  })

  it('más tensores de correa permiten una correa más liviana', () => {
    const sin = correr({}, 'ALMA_LLENA', { tensoresPorTramo: 0 })
    const con = correr({}, 'ALMA_LLENA', { tensoresPorTramo: 2 })
    const correa = (c: ReturnType<typeof correr>) =>
      c.elementos.find((e) => e.rol === 'Correa de cubierta')!
    expect(correa(con).seccion.kgM).toBeLessThanOrEqual(correa(sin).seccion.kgM)
  })

  it('bajar el factor de viento baja el acero, y por eso es un dato a confirmar', () => {
    const con16 = correr({}, 'ALMA_LLENA', { factorViento: 1.6 })
    const con13 = correr({}, 'ALMA_LLENA', { factorViento: 1.3 })
    expect(con13.pesoEstructuraKg).toBeLessThan(con16.pesoEstructuraKg)
    expect(con13.supuestos.join(' ')).toMatch(/1,3/)
  })

  it('un límite de desplazamiento más exigente pide más acero', () => {
    const flojo = correr({}, 'ALMA_LLENA', {
      baseEmpotrada: false, limites: { correaCubierta: 180, correaLateral: 120, dintel: 200, derivaColumna: 100 },
    })
    const exigente = correr({}, 'ALMA_LLENA', {
      baseEmpotrada: false, limites: { correaCubierta: 180, correaLateral: 120, dintel: 200, derivaColumna: 300 },
    })
    expect(exigente.pesoEstructuraKg).toBeGreaterThanOrEqual(flojo.pesoEstructuraKg)
  })
})

describe('las tipologías', () => {
  it('cada tipología elige entre sus propias familias de perfiles', () => {
    for (const [tip, familias] of Object.entries(FAMILIAS_POR_TIPOLOGIA)) {
      const o = opcionesPorDefecto(NAVE, sitioPorDefecto('Mendoza'), tip)
      expect(o.familiasPortico).toEqual(familias)
    }
  })

  it('la de alma llena empotra y la alveolar articula', () => {
    expect(opcionesPorDefecto(NAVE, sitioPorDefecto('Mendoza'), 'ALMA_LLENA').baseEmpotrada).toBe(true)
    expect(opcionesPorDefecto(NAVE, sitioPorDefecto('Mendoza'), 'ALVEOLAR').baseEmpotrada).toBe(false)
  })
})

describe('cuando el catálogo no alcanza', () => {
  it('lo dice en lugar de devolver un perfil que no verifica como si verificara', () => {
    // Una luz de 60 m con perfilería de correas no se resuelve con un pórtico
    // de alma llena simple, y el motor tiene que decirlo.
    const c = correr({ luz: 60 }, 'ALMA_LLENA', { familiasPortico: ['Perfil C'] })
    expect(c.verifica).toBe(false)
    expect(c.advertencias.length).toBeGreaterThan(0)
    expect(c.elementos.some((e) => !e.verifica)).toBe(true)
  })

  it('no repite la misma advertencia una vez por vuelta', () => {
    const c = correr({ luz: 50 }, 'ALMA_LLENA', { familiasPortico: ['Perfil C'], baseEmpotrada: false })
    expect(c.advertencias.length).toBe(new Set(c.advertencias).size)
  })

  it('avisa si le piden familias que no están en el catálogo', () => {
    expect(() => correr({}, 'ALMA_LLENA', { familiasPortico: ['Perfil inexistente'] }))
      .toThrow(/no hay secciones/i)
  })
})

describe('la comprobación técnica del ingeniero', () => {
  it('respeta el perfil que el ingeniero impone', () => {
    const c = correr({}, 'ALMA_LLENA', {
      forzados: { 'Columna de pórtico': 'IPB (HEB) 400' },
    })
    const col = c.elementos.find((e) => e.rol === 'Columna de pórtico')!
    expect(col.seccion.nombre).toBe('IPB (HEB) 400')
    expect(col.impuesto).toBe(true)
  })

  it('verifica el perfil impuesto igual que si lo hubiera elegido', () => {
    const c = correr({}, 'ALMA_LLENA', {
      forzados: { 'Columna de pórtico': 'IPB (HEB) 400' },
    })
    const col = c.elementos.find((e) => e.rol === 'Columna de pórtico')!
    expect(col.verificaciones.length).toBeGreaterThanOrEqual(4)
    expect(col.relacionMaxima).toBeGreaterThan(0)
    expect(col.determinante).toBeTruthy()
  })

  it('si el perfil impuesto no alcanza, lo dice en lugar de taparlo', () => {
    const c = correr({}, 'ALMA_LLENA', {
      forzados: { 'Columna de pórtico': 'IPN 100', 'Dintel de pórtico': 'IPN 100' },
    })
    const col = c.elementos.find((e) => e.rol === 'Columna de pórtico')!
    expect(col.seccion.nombre).toBe('IPN 100')
    expect(col.verifica).toBe(false)
    expect(col.relacionMaxima).toBeGreaterThan(1)
    expect(c.verifica).toBe(false)
  })

  it('también acepta imponer la correa', () => {
    const c = correr({}, 'ALMA_LLENA', {
      forzados: { 'Correa de cubierta': 'Perfil C 200x80x20 x 3.2 mm' },
    })
    const correa = c.elementos.find((e) => e.rol === 'Correa de cubierta')!
    expect(correa.seccion.nombre).toBe('Perfil C 200x80x20 x 3.2 mm')
    expect(correa.impuesto).toBe(true)
  })

  it('un perfil impuesto que no existe se avisa y no frena el cálculo', () => {
    const c = correr({}, 'ALMA_LLENA', {
      forzados: { 'Columna de pórtico': 'W999x999' },
    })
    expect(c.advertencias.join(' ')).toMatch(/W999x999.*no está en el catálogo/)
    expect(c.elementos.find((e) => e.rol === 'Columna de pórtico')!.impuesto).toBe(false)
    expect(c.elementos.length).toBeGreaterThan(0)
  })

  it('el despiece sale con el perfil impuesto, no con el que el motor prefería', () => {
    const libre = correr({}, 'ALMA_LLENA')
    const impuesto = correr({}, 'ALMA_LLENA', {
      forzados: { 'Columna de pórtico': 'IPB (HEB) 400' },
    })
    const linea = (c: ReturnType<typeof correr>) =>
      c.despiece.find((l) => l.descripcion.includes('Columna'))!
    expect(linea(impuesto).descripcion).toMatch(/IPB \(HEB\) 400/)
    expect(linea(impuesto).descripcion).not.toBe(linea(libre).descripcion)
  })
})

describe('trazabilidad del viento', () => {
  const c = correr()

  it('publica la presión dinámica y de dónde sale', () => {
    expect(c.viento.qh).toBeGreaterThan(0)
    expect(c.viento.detalle.join(' ')).toMatch(/0,613|0\.613/)
  })

  it('publica los Cp que usó y de qué figura salen', () => {
    expect(c.viento.cp.fuente).toMatch(/Figura 3/)
  })

  it('lista las combinaciones con el motivo de cada una', () => {
    expect(c.combinaciones.length).toBeGreaterThanOrEqual(6)
    for (const k of c.combinaciones) expect(k.porque.length).toBeGreaterThan(10)
  })
})
