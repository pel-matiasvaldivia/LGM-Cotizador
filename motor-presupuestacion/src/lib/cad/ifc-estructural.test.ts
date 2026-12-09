// El IFC se valida aparte con IfcOpenShell (esquema, reglas de las entidades
// y geometría de las 264 piezas); acá queda lo que se rompe en el código
// nuestro: que los GUID sean estables y estén bien codificados, que cada
// forma de sección salga con su entidad, y que las equivalencias con el
// catálogo de Tekla se apliquen.

import { describe, expect, it } from 'vitest'
import { sitioPorDefecto } from '@/lib/calculo/cargas'
import { calcular, opcionesPorDefecto } from '@/lib/calculo/estructura'
import { comprimirGuid, guidEstable, modeloToIFC, type MetaIfc } from './ifc-estructural'
import { modeloDesdeCalculo } from './modelo-estructural'

function hex(h: string): Uint8Array {
  return Uint8Array.from(h.match(/../g)!.map((b) => parseInt(b, 16)))
}

const META: MetaIfc = {
  proyectoId: '3f1c2a9e-0000-4000-8000-000000008020',
  codigo: 'PROY-2026-8020',
  cliente: "Peña & O'Brien S.A.",
  calculo: { version: 2, estado: 'verificado', verificadoNombre: 'Ing. Núñez', verificadoMatricula: 'M-1234' },
}

function modelo(tipologia = 'ALMA_LLENA', extra = {}) {
  return modeloDesdeCalculo(calcular({
    ...opcionesPorDefecto(
      { luz: 20, largo: 50, alturaAlero: 8, pendientePct: 10, separacionPorticos: 6.25 },
      sitioPorDefecto('Mendoza', 'Las Heras'), tipologia,
    ),
    ...extra,
  }))
}

const AHORA = new Date('2026-12-09T12:00:00Z')

describe('GUID de IFC', () => {
  it('codifica igual que IfcOpenShell', () => {
    // Vectores sacados de ifcopenshell.guid.compress, no de este código.
    expect(comprimirGuid(hex('00112233445566778899aabbccddeeff'))).toBe('004I8pH5LcTuYPghlCtUx$')
    expect(comprimirGuid(hex('00000000000000000000000000000000'))).toBe('0000000000000000000000')
    expect(comprimirGuid(hex('ffffffffffffffffffffffffffffffff'))).toBe('3$$$$$$$$$$$$$$$$$$$$$')
    expect(comprimirGuid(hex('3f2504e04f8941d39a0c0305e82c3301'))).toBe('0$9GJWJub1qveC0mNeB3C1')
  })

  it('el primer carácter nunca pasa de 3: si no, no es un GUID de IFC', () => {
    for (let i = 0; i < 200; i++) {
      expect('0123').toContain(guidEstable('p', `pieza-${i}`)[0])
    }
  })

  it('es el mismo para la misma pieza del mismo proyecto, y distinto para otra', () => {
    expect(guidEstable('proy-1', 'COL-3-A')).toBe(guidEstable('proy-1', 'COL-3-A'))
    expect(guidEstable('proy-1', 'COL-3-A')).not.toBe(guidEstable('proy-1', 'COL-3-B'))
    expect(guidEstable('proy-1', 'COL-3-A')).not.toBe(guidEstable('proy-2', 'COL-3-A'))
  })
})

describe('el IFC', () => {
  it('es STEP de IFC 2x3, en milímetros', () => {
    const { ifc } = modeloToIFC(modelo(), META, { ahora: AHORA })
    expect(ifc.startsWith('ISO-10303-21;')).toBe(true)
    expect(ifc.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true)
    expect(ifc).toContain("FILE_SCHEMA(('IFC2X3'))")
    expect(ifc).toContain('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)')
  })

  it('cada forma de sección sale con su entidad paramétrica, no como caja', () => {
    const alma = modeloToIFC(modelo('ALMA_LLENA'), META, { ahora: AHORA }).ifc
    expect(alma).toContain("IFCISHAPEPROFILEDEF(.AREA.,'W410x46.1',")
    expect(alma).toContain("IFCCSHAPEPROFILEDEF(.AREA.,'Perfil C 180x70x20 x 2 mm',")
    expect(alma).toContain("IFCLSHAPEPROFILEDEF(.AREA.,'L 76.2x76.2x6.4',")
    expect(alma).not.toContain('IFCRECTANGLEPROFILEDEF')
  })

  it('la C lleva la pestaña: sin ella es una U y es otro perfil', () => {
    const { ifc } = modeloToIFC(modelo(), META, { ahora: AHORA })
    // Altura 180, ala 70, espesor 2, pestaña 20.
    expect(ifc).toMatch(/IFCCSHAPEPROFILEDEF\(\.AREA\.,'Perfil C 180x70x20 x 2 mm',#\d+,180\.,70\.,2\.,20\.,\$,\$\)/)
  })

  it('la versión 2 del cálculo da los mismos GUID de pieza que la 1', () => {
    // Es lo que le permite a Tekla reconocer la columna del eje 3 como la
    // misma pieza con otro perfil, en lugar de una nave nueva.
    const guids = (ifc: string) => new Map(
      [...ifc.matchAll(/IFC(?:COLUMN|BEAM|MEMBER)\('([^']+)',#\d+,'[^']*','[^']*','[^']*',#\d+,#\d+,'([^']+)'\)/g)]
        .map((m) => [m[2], m[1]]),
    )
    const v1 = guids(modeloToIFC(modelo(), { ...META, calculo: { ...META.calculo, version: 1 } }, { ahora: AHORA }).ifc)
    const v2 = guids(modeloToIFC(
      modelo('ALMA_LLENA', { forzados: { 'Columna de pórtico': 'W530x66' } }), META, { ahora: AHORA },
    ).ifc)
    expect(v1.size).toBe(264)
    expect(v1.get('COL-3-A')).toBeDefined()
    expect(v2.get('COL-3-A')).toBe(v1.get('COL-3-A'))
    expect([...v2.keys()].every((k) => v2.get(k) === v1.get(k))).toBe(true)
  })

  it('con la misma entrada, el mismo archivo', () => {
    const a = modeloToIFC(modelo(), META, { ahora: AHORA }).ifc
    const b = modeloToIFC(modelo(), META, { ahora: AHORA }).ifc
    expect(a).toBe(b)
  })

  it('escapa comillas y acentos como manda STEP', () => {
    const { ifc } = modeloToIFC(modelo(), META, { ahora: AHORA })
    expect(ifc).toContain("O''Brien")
    expect(ifc).toContain('Pe\\X2\\00F1\\X0\\a')
    expect(ifc).not.toMatch(/[^\x00-\x7F]/)
  })

  it('cada pieza lleva su llave, su perfil y el cálculo del que sale', () => {
    const { ifc } = modeloToIFC(modelo(), META, { ahora: AHORA })
    expect(ifc).toContain("IFCPROPERTYSINGLEVALUE('Clave',$,IFCLABEL('COL-3-A'),$)")
    expect(ifc).toContain("IFCPROPERTYSINGLEVALUE('VersionCalculo',$,IFCLABEL('2'),$)")
    expect(ifc).toContain("IFCPROPERTYSINGLEVALUE('Matricula',$,IFCLABEL('M-1234'),$)")
    expect(ifc).toContain("IFCMATERIAL('F-24')")
  })
})

describe('equivalencias con el catálogo de Tekla', () => {
  it('sin tabla, viaja el nombre del cotizador y se informa', () => {
    const { resumen } = modeloToIFC(modelo(), META, { ahora: AHORA, equivalencias: {} })
    expect(resumen.sinEquivalencia).toContain('W410x46.1')
    expect(resumen.sinEquivalencia).toHaveLength(resumen.perfiles.length)
  })

  it('con tabla, el perfil sale con el nombre de Tekla y el nuestro queda en las propiedades', () => {
    const { ifc, resumen } = modeloToIFC(modelo(), META, {
      ahora: AHORA, equivalencias: { 'W410x46.1': 'W16X31' },
    })
    expect(ifc).toContain("IFCISHAPEPROFILEDEF(.AREA.,'W16X31',")
    expect(ifc).toContain("IFCPROPERTYSINGLEVALUE('PerfilCotizador',$,IFCLABEL('W410x46.1'),$)")
    expect(resumen.sinEquivalencia).not.toContain('W410x46.1')
  })

  it('el resumen cuenta las piezas de cada perfil', () => {
    const { resumen } = modeloToIFC(modelo(), META, { ahora: AHORA })
    expect(resumen.piezas).toBe(264)
    expect(resumen.perfiles.find((p) => p.nombre === 'W410x46.1')?.piezas).toBe(18)
  })
})
