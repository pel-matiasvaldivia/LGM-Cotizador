import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClienteOdoo } from './cliente'
import {
  asegurar, camposDe, olvidarCamposCacheados, soloCamposQueExisten,
} from './escritura'
import { referenciaExterna } from './mapeo'

/** Un Odoo mínimo: dos tablas y nada más, para hablar sólo de la escritura. */
function odooFalso(opciones: { existentes?: Array<Record<string, unknown>> } = {}) {
  const tablas = new Map<string, Array<Record<string, unknown>>>()
  tablas.set('res.partner', opciones.existentes ?? [])
  tablas.set('ir.model.data', [])
  let siguiente = 100

  const odoo: ClienteOdoo & { tablas: typeof tablas } = {
    tablas,
    async crear(modelo, valores) {
      const id = siguiente++
      const t = tablas.get(modelo) ?? []
      t.push({ ...valores, id })
      tablas.set(modelo, t)
      return id
    },
    async escribir(modelo, ids, valores) {
      for (const f of tablas.get(modelo) ?? []) {
        if (ids.includes(f.id as number)) Object.assign(f, valores)
      }
      return true
    },
    async buscarLeer(modelo, dominio, campos, opciones = {}) {
      const filas = (tablas.get(modelo) ?? []).filter((f) => dominio.every((c) => {
        const [campo, , valor] = c as [string, string, unknown]
        return f[campo] === valor
      }))
      const recortadas = opciones.limit ? filas.slice(0, opciones.limit) : filas
      return recortadas.map((f) => {
        const salida: Record<string, unknown> = { id: f.id }
        for (const c of campos) salida[c] = f[c]
        return salida
      }) as never
    },
    async buscarTodo(modelo, dominio, campos) {
      return this.buscarLeer(modelo, dominio, campos)
    },
    async llamar(modelo, metodo) {
      if (metodo === 'fields_get') {
        return { id: {}, name: {}, vat: {}, ref: {} } as never
      }
      throw new Error(`no simulado: ${modelo}.${metodo}`)
    },
  }
  return odoo
}

const pedido = (patch: Record<string, unknown> = {}) => ({
  modelo: 'res.partner',
  referencia: referenciaExterna('cliente', 'cuit_20123456786'),
  llaveNatural: [['vat', '=', '20123456786']] as unknown[],
  valores: { name: 'Casabene S.A.', vat: '20123456786' },
  ...patch,
})

beforeEach(() => olvidarCamposCacheados())

describe('asegurar', () => {
  it('crea el registro y le escribe la referencia externa', async () => {
    const odoo = odooFalso()
    const r = await asegurar(odoo, pedido())

    expect(r.accion).toBe('creado')
    expect(odoo.tablas.get('res.partner')).toHaveLength(1)
    expect(odoo.tablas.get('ir.model.data')?.[0]).toMatchObject({
      module: 'cotizador',
      name: 'cliente_cuit_20123456786',
      model: 'res.partner',
      res_id: r.id,
      // Para que una actualización de módulos de Odoo no pise datos de una venta.
      noupdate: true,
    })
  })

  it('la segunda vez no crea nada', async () => {
    const odoo = odooFalso()
    const primero = await asegurar(odoo, pedido())
    const segundo = await asegurar(odoo, pedido())

    expect(segundo.id).toBe(primero.id)
    expect(segundo.accion).toBe('sin_cambios')
    expect(odoo.tablas.get('res.partner')).toHaveLength(1)
  })

  it('sólo reescribe los campos declarados como nuestros', async () => {
    const odoo = odooFalso()
    const r = await asegurar(odoo, pedido())
    // Administración le puso la cuenta contable en Odoo.
    Object.assign(odoo.tablas.get('res.partner')![0], { cuenta: '1.1.2.03' })

    await asegurar(odoo, pedido({
      valores: { name: 'OTRO NOMBRE', vat: '20123456786' },
      actualizables: ['vat'],
    }))

    const fila = odoo.tablas.get('res.partner')![0]
    expect(fila.id).toBe(r.id)
    // El nombre no está en los actualizables: no se pisa.
    expect(fila.name).toBe('Casabene S.A.')
    expect(fila.cuenta).toBe('1.1.2.03')
  })

  it('adopta el huérfano de una corrida cortada en lugar de duplicarlo', async () => {
    // El escenario exacto: Odoo creó el contacto y la red se cortó antes de
    // que se escribiera su referencia externa.
    const odoo = odooFalso({ existentes: [{ id: 42, name: 'Casabene S.A.', vat: '20123456786' }] })

    const r = await asegurar(odoo, pedido())

    expect(r).toEqual({ modelo: 'res.partner', id: 42, accion: 'adoptado' })
    expect(odoo.tablas.get('res.partner')).toHaveLength(1)
    expect(odoo.tablas.get('ir.model.data')?.[0]).toMatchObject({ res_id: 42 })
  })

  it('con dos candidatos se niega a elegir', async () => {
    const odoo = odooFalso({
      existentes: [
        { id: 42, name: 'Casabene S.A.', vat: '20123456786' },
        { id: 43, name: 'CASABENE SA', vat: '20123456786' },
      ],
    })
    await expect(asegurar(odoo, pedido())).rejects.toThrow(/unificarlos antes de sincronizar/)
    expect(odoo.tablas.get('ir.model.data')).toHaveLength(0)
  })

  it('se niega a escribir un modelo sin llave natural', async () => {
    // Sin llave natural no hay manera de reparar un huérfano, y el tipo lo
    // exige para que nadie agregue el próximo modelo sin pensarlo.
    const odoo = odooFalso()
    await expect(asegurar(odoo, pedido({ llaveNatural: [] })))
      .rejects.toThrow(/sin llave natural/)
  })
})

describe('campos según la versión de Odoo', () => {
  it('descarta los campos que esta instalación no tiene, y los informa', async () => {
    const odoo = odooFalso()
    const r = await soloCamposQueExisten(odoo, 'res.partner', {
      name: 'x', vat: '1', is_storable: true, date_planned_start: 'y',
    })
    expect(Object.keys(r.valores).sort()).toEqual(['name', 'vat'])
    expect(r.descartados.sort()).toEqual(['date_planned_start', 'is_storable'])
  })

  it('pregunta una sola vez por modelo', async () => {
    const odoo = odooFalso()
    const espia = vi.spyOn(odoo, 'llamar')
    await camposDe(odoo, 'res.partner')
    await camposDe(odoo, 'res.partner')
    expect(espia).toHaveBeenCalledTimes(1)
  })

  it('un fallo NO se cachea: si no, un reinicio de Odoo rompe el proceso entero', async () => {
    const odoo = odooFalso()
    let primera = true
    odoo.llamar = async () => {
      if (primera) { primera = false; throw new Error('Odoo reiniciando') }
      return { id: {}, name: {} } as never
    }

    await expect(camposDe(odoo, 'res.partner')).rejects.toThrow('Odoo reiniciando')
    // Y la siguiente vuelve a preguntar en lugar de devolver el rechazo guardado.
    await expect(camposDe(odoo, 'res.partner')).resolves.toEqual(new Set(['id', 'name']))
  })
})
