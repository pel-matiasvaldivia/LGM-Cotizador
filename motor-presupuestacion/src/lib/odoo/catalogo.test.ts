import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Odoo } from './cliente'
import { conciliar, disponibilidadDe, type ProductoOdoo } from './catalogo'

function producto(p: Partial<ProductoOdoo> & { id: number }): ProductoOdoo {
  return {
    default_code: false, name: '', uom_id: [1, 'Unidades'],
    qty_available: 0, free_qty: 0, ...p,
  }
}

/* ─── Cruzar el despiece contra el maestro ────────────────────── */

describe('conciliar el despiece con el maestro de Odoo', () => {
  const maestro = [
    producto({ id: 1, default_code: '05173', name: 'PERFIL C 220X80X20X2.5' }),
    producto({ id: 2, default_code: 'W690X125', name: 'Perfil W 690x125' }),
    producto({ id: 3, default_code: '04163', name: 'PERFIL C 140X60X20X3,2' }),
    producto({ id: 4, default_code: 'CH-TRAP-05', name: 'Chapa trapezoidal 0,5 mm' }),
  ]

  it('encuentra por la referencia interna', () => {
    const r = conciliar(['W690x125'], maestro)
    expect(r.coincidencias).toHaveLength(1)
    expect(r.coincidencias[0].producto.id).toBe(2)
    expect(r.coincidencias[0].por).toBe('codigo')
  })

  it('encuentra por el nombre cuando el código no se parece', () => {
    const r = conciliar(['Perfil C 220x80x20 x 2.5 mm'], maestro)
    expect(r.coincidencias).toHaveLength(1)
    expect(r.coincidencias[0].producto.id).toBe(1)
    expect(r.coincidencias[0].por).toBe('nombre')
  })

  it('la coma decimal del maestro no impide encontrarlo', () => {
    const r = conciliar(['Perfil C 140x60x20 x 3.2 mm'], maestro)
    expect(r.coincidencias[0]?.producto.id).toBe(3)
  })

  it('informa lo que no está en lugar de inventarlo', () => {
    const r = conciliar(['IPB (HEB) 400'], maestro)
    expect(r.coincidencias).toHaveLength(0)
    expect(r.faltantes).toEqual(['IPB (HEB) 400'])
  })

  it('no mezcla dos perfiles parecidos', () => {
    const r = conciliar(['Perfil C 220x80x20 x 3.2 mm'], maestro)
    expect(r.coincidencias).toHaveLength(0)
    expect(r.faltantes).toHaveLength(1)
  })

  it('con dos candidatos no elige: lo deja para que lo decida una persona', () => {
    const duplicado = [
      ...maestro,
      producto({ id: 9, default_code: '05173-BIS', name: 'Perfil C 220x80x20 x 2.5 mm' }),
    ]
    const r = conciliar(['Perfil C 220x80x20 x 2.5 mm'], duplicado)
    expect(r.coincidencias).toHaveLength(0)
    expect(r.ambiguos).toHaveLength(1)
    expect(r.ambiguos[0].candidatos.map((c) => c.id).sort()).toEqual([1, 9])
  })

  it('un perfil repetido en el despiece se busca una sola vez', () => {
    const r = conciliar(['W690x125', 'W690x125', 'W690x125'], maestro)
    expect(r.coincidencias).toHaveLength(1)
  })

  it('un maestro vacío deja todo como faltante, no como error', () => {
    const r = conciliar(['W690x125', 'IPN 300'], [])
    expect(r.faltantes).toHaveLength(2)
    expect(r.coincidencias).toHaveLength(0)
  })

  it('un nombre vacío no coincide con cualquier cosa', () => {
    const r = conciliar([''], maestro)
    expect(r.coincidencias).toHaveLength(0)
    expect(r.faltantes).toEqual([''])
  })
})

/* ─── Stock ───────────────────────────────────────────────────── */

describe('disponibilidad contra Odoo', () => {
  let servidor: Server
  let url = ''

  const maestro = [
    producto({
      id: 2, default_code: 'W690X125', name: 'Perfil W 690x125',
      uom_id: [12, 'Metros'], qty_available: 300, free_qty: 120,
    }),
    producto({
      id: 3, default_code: '04163', name: 'PERFIL C 140X60X20X3,2',
      uom_id: [12, 'Metros'], qty_available: 50, free_qty: 50,
    }),
  ]

  beforeAll(async () => {
    servidor = createServer((req, res) => {
      let cuerpo = ''
      req.on('data', (c) => { cuerpo += c })
      req.on('end', () => {
        const { params, id } = JSON.parse(cuerpo)
        let result: unknown = []
        if (params.service === 'common' && params.method === 'authenticate') result = 7
        else if (params.args?.[4] === 'search_read') {
          const { offset = 0 } = params.args[6] ?? {}
          result = offset === 0 ? maestro : []
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
      })
    })
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  })

  afterAll(() => new Promise<void>((r) => { servidor.close(() => r()) }))

  const odoo = () => new Odoo({ url, db: 'logmetal', usuario: 'u', claveApi: 'k' })

  it('usa la cantidad LIBRE y no la existencia', async () => {
    // Hay 300 m en el depósito pero 180 están reservados para otra obra.
    // Decidir con los 300 es comprometer acero que ya está prometido.
    const r = await disponibilidadDe(odoo(), ['W690x125'])
    expect(r.disponibilidad).toHaveLength(1)
    expect(r.disponibilidad[0].existencia).toBe(300)
    expect(r.disponibilidad[0].disponible).toBe(120)
  })

  it('trae el código, el nombre y la unidad del maestro', async () => {
    const r = await disponibilidadDe(odoo(), ['W690x125'])
    expect(r.disponibilidad[0]).toMatchObject({
      nuestro: 'W690x125',
      productoId: 2,
      codigo: 'W690X125',
      unidad: 'Metros',
    })
  })

  it('distingue "no hay stock" de "no sé qué es esto"', async () => {
    const r = await disponibilidadDe(odoo(), ['W690x125', 'IPB (HEB) 400'])
    expect(r.disponibilidad.map((d) => d.nuestro)).toEqual(['W690x125'])
    expect(r.faltantes).toEqual(['IPB (HEB) 400'])
  })

  it('pide el maestro una sola vez para todo el despiece', async () => {
    let lecturas = 0
    const contador = createServer((req, res) => {
      let cuerpo = ''
      req.on('data', (c) => { cuerpo += c })
      req.on('end', () => {
        const { params, id } = JSON.parse(cuerpo)
        let result: unknown = []
        if (params.service === 'common') result = 7
        else if (params.args?.[4] === 'search_read') {
          lecturas++
          const { offset = 0 } = params.args[6] ?? {}
          result = offset === 0 ? maestro : []
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
      })
    })
    await new Promise<void>((r) => contador.listen(0, '127.0.0.1', r))
    const u = `http://127.0.0.1:${(contador.address() as AddressInfo).port}`

    await disponibilidadDe(
      new Odoo({ url: u, db: 'd', usuario: 'u', claveApi: 'k' }),
      ['W690x125', '04163', 'IPN 300', 'Perfil C 180x70x20 x 2 mm'],
    )
    expect(lecturas).toBe(1)
    await new Promise<void>((r) => { contador.close(() => r()) })
  })
})
