import { describe, expect, it } from 'vitest'
import {
  MAPA, MODULO_REFERENCIA, modelosUsados, normalizarPerfil,
  partirReferencia, porDueno, referenciaExterna,
} from './mapeo'

describe('el mapa de objetos', () => {
  it('cubre el proceso completo, del cliente a la obra', () => {
    const conceptos = MAPA.map((m) => m.nuestro)
    for (const esperado of [
      'Cliente', 'Presupuesto Base 0', 'Contrato de obra', 'Despiece calculado',
      'Orden de producción', 'Verificación de stock', 'Pedido de faltantes',
      'Ingreso de materiales', 'Despacho a obra',
    ]) {
      expect(conceptos, esperado).toContain(esperado)
    }
  })

  it('cada entrada dice quién manda y por qué', () => {
    for (const m of MAPA) {
      expect(['odoo', 'plataforma', 'repartido'], m.nuestro).toContain(m.dueno)
      expect(m.nota.length, m.nuestro).toBeGreaterThan(30)
    }
  })

  it('lo que es registro lo manda Odoo', () => {
    const deOdoo = porDueno().odoo.map((m) => m.nuestro)
    expect(deOdoo).toContain('Verificación de stock')
    expect(deOdoo).toContain('Pedido de faltantes')
    expect(deOdoo).toContain('Ingreso de materiales')
    expect(deOdoo).toContain('Catálogo de perfiles y secciones')
  })

  it('lo que es ingeniería lo manda el cotizador', () => {
    const nuestro = porDueno().plataforma.map((m) => m.nuestro)
    expect(nuestro).toContain('Cálculo estructural y memoria')
    expect(nuestro).toContain('Despiece calculado')
    expect(nuestro).toContain('Presupuesto Base 0')
  })

  it('lo que Odoo no tiene queda marcado y es del cotizador', () => {
    for (const m of MAPA.filter((x) => x.modelo === null)) {
      expect(m.dueno, m.nuestro).toBe('plataforma')
    }
  })

  it('ningún concepto aparece dos veces', () => {
    const nombres = MAPA.map((m) => m.nuestro)
    expect(nombres).toHaveLength(new Set(nombres).size)
  })

  it('lista los modelos de Odoo que la integración necesita', () => {
    const modelos = modelosUsados()
    for (const esperado of [
      'res.partner', 'sale.order', 'product.product', 'mrp.bom',
      'mrp.production', 'purchase.order', 'account.move',
    ]) {
      expect(modelos, esperado).toContain(esperado)
    }
    // Sirve para pedirle permisos al administrador de Odoo: si acá aparece
    // basura, el pedido de permisos también la lleva.
    for (const m of modelos) expect(m, m).toMatch(/^[a-z_]+(\.[a-z_]+)+$/)
  })
})

describe('referencias externas', () => {
  it('arma una referencia con el módulo del cotizador', () => {
    const r = referenciaExterna('proyecto', 'a1b2c3d4-0000-4444-8888-ffffffffffff')
    expect(r).toBe(`${MODULO_REFERENCIA}.proyecto_a1b2c3d4_0000_4444_8888_ffffffffffff`)
  })

  it('cambia los guiones del UUID, que Odoo no acepta', () => {
    expect(referenciaExterna('contrato', 'ab-cd')).not.toMatch(/-/)
  })

  it('la misma entrada da siempre la misma referencia', () => {
    const id = '6efd3cef-4178-4998-8207-eab43f993a99'
    expect(referenciaExterna('orden_produccion', id))
      .toBe(referenciaExterna('orden_produccion', id))
  })

  it('tipos distintos del mismo id no colisionan', () => {
    const id = 'abc'
    expect(referenciaExterna('proyecto', id)).not.toBe(referenciaExterna('contrato', id))
  })

  it('no acepta un id vacío: sería una referencia que choca con otra', () => {
    expect(() => referenciaExterna('proyecto', '   ')).toThrow()
    expect(() => referenciaExterna('proyecto', '---')).toThrow()
  })

  it('se puede volver a partir en lo que Odoo guarda', () => {
    const r = referenciaExterna('despacho', 'xyz-1')
    expect(partirReferencia(r)).toEqual({ modulo: 'cotizador', nombre: 'despacho_xyz_1' })
  })

  it('sin punto, asume el módulo del cotizador', () => {
    expect(partirReferencia('proyecto_1')).toEqual({ modulo: 'cotizador', nombre: 'proyecto_1' })
  })
})

describe('normalizar el nombre de un perfil', () => {
  it('encuentra el mismo perfil escrito de maneras distintas', () => {
    const formas = [
      'Perfil C 160x60x20 x 3.2 mm',
      'PERFIL C 160X60X20X3.2',
      'perfil c 160x60x20x3,2 mm',
      '  C 160 x 60 x 20 x 3.2  ',
    ]
    const normalizadas = formas.map(normalizarPerfil)
    expect(new Set(normalizadas).size, normalizadas.join(' | ')).toBe(1)
  })

  it('la coma decimal argentina y el punto son lo mismo', () => {
    expect(normalizarPerfil('C 140x60x20x3,2')).toBe(normalizarPerfil('C 140x60x20x3.2'))
  })

  it('no confunde dos perfiles parecidos', () => {
    expect(normalizarPerfil('W690x125')).not.toBe(normalizarPerfil('W690x152'))
    expect(normalizarPerfil('C 140x60x20x3.2')).not.toBe(normalizarPerfil('C 160x60x20x3.2'))
    // El del maestro que llevaba el peso de otro: distinto espesor, distinto perfil.
    expect(normalizarPerfil('C 220x80x20x2.5')).not.toBe(normalizarPerfil('C 220x80x20x3.2'))
  })

  it('saca los acentos', () => {
    expect(normalizarPerfil('Ángulo 4 x 5/16')).toBe(normalizarPerfil('Angulo 4 x 5/16'))
  })

  it('un nombre vacío da una clave vacía, no una que coincida con todo', () => {
    expect(normalizarPerfil('')).toBe('')
    expect(normalizarPerfil('   ')).toBe('')
  })
})
