import { describe, expect, it } from 'vitest'
import { inicioDe, puedeVer, puedeVerProyecto, vistasDe } from './permisos'
import { normalizarSectores } from './produccion'

const personal = (...sectores: string[]) => ({ rol: 'comercial' as const, sectores })

describe('vistasDe', () => {
  it('el admin ve todo, tenga o no sectores', () => {
    expect(vistasDe({ rol: 'admin', sectores: [] })).toEqual(['proyectos', 'ventas', 'calculo', 'produccion'])
  })

  it('el cliente no ve nada del panel interno', () => {
    expect(vistasDe({ rol: 'cliente', sectores: ['comercial'] })).toEqual([])
  })

  it('comercial ve precios y todo lo demás', () => {
    expect(vistasDe(personal('comercial'))).toEqual(['proyectos', 'ventas', 'calculo', 'produccion'])
  })

  it('oficina técnica ve proyectos, cálculo y producción, pero no precios', () => {
    const ot = personal('oficina_tecnica')
    expect(vistasDe(ot)).toEqual(['proyectos', 'calculo', 'produccion'])
    expect(puedeVer(ot, 'ventas')).toBe(false)
  })

  it.each(['abastecimiento', 'taller', 'logistica'])('%s sólo ve producción', (sector) => {
    expect(vistasDe(personal(sector))).toEqual(['produccion'])
  })

  it('quien está en varios sectores ve la suma', () => {
    expect(vistasDe(personal('taller', 'oficina_tecnica'))).toEqual(['proyectos', 'calculo', 'produccion'])
  })

  it('sin sector no ve nada, y un sector desconocido no suma', () => {
    expect(vistasDe(personal())).toEqual([])
    expect(vistasDe(personal('gerencia'))).toEqual([])
    expect(vistasDe({ rol: 'comercial', sectores: null })).toEqual([])
  })
})

describe('puedeVerProyecto', () => {
  it('taller entra a la ficha de la obra por producción', () => {
    expect(puedeVerProyecto(personal('taller'))).toBe(true)
  })
  it('sin sector no', () => {
    expect(puedeVerProyecto(personal())).toBe(false)
  })
})

describe('inicioDe', () => {
  it('cada uno entra a su pantalla', () => {
    expect(inicioDe({ rol: 'cliente', sectores: [] })).toBe('/mi-proyecto')
    expect(inicioDe({ rol: 'admin', sectores: [] })).toBe('/proyectos')
    expect(inicioDe(personal('comercial'))).toBe('/proyectos')
    expect(inicioDe(personal('oficina_tecnica'))).toBe('/proyectos')
    expect(inicioDe(personal('taller'))).toBe('/produccion')
    expect(inicioDe(personal())).toBe('/sin-sector')
  })
})

describe('normalizarSectores', () => {
  it('acepta el sector comercial junto con los del circuito', () => {
    expect(normalizarSectores(['comercial', 'taller', 'comercial', 'otro'])).toEqual(['comercial', 'taller'])
  })
})
