// El cliente se prueba contra un Odoo simulado que habla JSON-RPC.
//
// LO QUE ESTO PRUEBA Y LO QUE NO. Prueba el comportamiento del cliente: que
// autentique antes de la primera consulta, que reconozca el error que Odoo
// manda con código HTTP 200, que reintente una lectura y NO reintente una
// escritura, que pagine hasta el final. Eso es lo que se rompe en el código
// nuestro y es lo que acá queda cubierto.
//
// Lo que no puede probar es que el contrato sea el correcto: si Odoo esperara
// otra forma de petición, el simulado la aceptaría igual porque lo escribí yo.
// Eso lo prueba `npm run odoo-probar` contra la instancia real, y es el primer
// comando que hay que correr el día que el servidor esté levantado.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Odoo, OdooError } from './cliente'

interface Peticion {
  service: string
  method: string
  args: unknown[]
}

/** Lo que el simulado recibió, para poder afirmar sobre la petición. */
let recibidas: Peticion[] = []
/** Respuestas programadas por (servicio, método); si no hay, responde algo razonable. */
let programadas: Array<(p: Peticion) => unknown> = []
/** Para probar un corte de red de verdad, no un error de Odoo. */
let cortarLaProxima = false
let cortadas = 0
let servidor: Server
let url = ''

function responder(fn: (p: Peticion) => unknown) {
  programadas.push(fn)
}

beforeAll(async () => {
  servidor = createServer((req, res) => {
    let cuerpo = ''
    req.on('data', (c) => { cuerpo += c })
    req.on('end', () => {
      const { params, id } = JSON.parse(cuerpo)
      const p: Peticion = params
      recibidas.push(p)

      // Corte de conexión: el cliente ve un error de red, no una respuesta.
      if (cortarLaProxima && p.method === 'execute_kw') {
        cortarLaProxima = false
        cortadas++
        // Cerrar el socket sin responder: el cliente ve ECONNRESET.
        res.destroy()
        return
      }

      let salida: unknown
      try {
        const fn = programadas.shift()
        salida = fn ? fn(p) : porDefecto(p)
      } catch (e) {
        // Así responde Odoo cuando algo falla: código 200 y el error adentro.
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({
          jsonrpc: '2.0', id,
          error: {
            code: 200, message: 'Odoo Server Error',
            data: {
              name: (e as Error).name,
              message: (e as Error).message,
              debug: 'Traceback (most recent call last): ...',
            },
          },
        }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result: salida }))
    })
  })

  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r))
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>((r) => { servidor.close(() => r()) }))

function porDefecto(p: Peticion): unknown {
  if (p.service === 'common' && p.method === 'authenticate') return 7
  if (p.service === 'common' && p.method === 'version') return { server_version: '18.0' }
  if (p.method === 'execute_kw' && p.args[4] === 'search_read') return [{ id: 1 }]
  return []
}

function limpiar() {
  recibidas = []
  programadas = []
  cortarLaProxima = false
  cortadas = 0
}

function cliente(timeoutMs?: number) {
  limpiar()
  return new Odoo({ url, db: 'logmetal', usuario: 'integracion', claveApi: 'clave', timeoutMs })
}

/* ─── Configuración ───────────────────────────────────────────── */

describe('configuración', () => {
  it('avisa cuál falta en lugar de fallar después', () => {
    const base = { url, db: 'd', usuario: 'u', claveApi: 'k' }
    expect(() => new Odoo({ ...base, url: '' })).toThrow(/ODOO_URL/)
    expect(() => new Odoo({ ...base, db: '' })).toThrow(/ODOO_DB/)
    expect(() => new Odoo({ ...base, usuario: '' })).toThrow(/ODOO_USUARIO/)
    expect(() => new Odoo({ ...base, claveApi: '' })).toThrow(/ODOO_API_KEY/)
  })
})

/* ─── Autenticación ───────────────────────────────────────────── */

describe('autenticación', () => {
  it('autentica con la base, el usuario y la clave de API', async () => {
    const o = cliente()
    expect(await o.autenticar()).toBe(7)
    expect(recibidas[0].service).toBe('common')
    expect(recibidas[0].method).toBe('authenticate')
    expect(recibidas[0].args.slice(0, 3)).toEqual(['logmetal', 'integracion', 'clave'])
  })

  it('autentica una sola vez y reutiliza el usuario', async () => {
    const o = cliente()
    await o.llamar('res.partner', 'search_read')
    await o.llamar('res.partner', 'search_read')
    expect(recibidas.filter((p) => p.method === 'authenticate')).toHaveLength(1)
  })

  it('las credenciales malas dan un error claro, no un uid falso', async () => {
    const o = cliente()
    // Odoo devuelve `false`, no un error: la trampa está acá.
    responder(() => false)
    try {
      await o.autenticar()
      expect.unreachable('tenía que rechazar')
    } catch (e) {
      expect(e).toBeInstanceOf(OdooError)
      expect((e as OdooError).tipo).toBe('AccessDenied')
      expect((e as OdooError).message).toMatch(/rechazó las credenciales/)
    }
  })

  it('un fallo de autenticación no deja el cliente inservible', async () => {
    // Si se revoca la clave y se vuelve a cargar, la siguiente llamada tiene
    // que poder autenticar: el uid fallido no queda cacheado.
    const o = cliente()
    responder(() => false)
    await expect(o.autenticar()).rejects.toThrow()
    expect(await o.autenticar()).toBe(7)
  })

  it('el mensaje nombra la base y el usuario, que es lo que hay que revisar', async () => {
    const o = cliente()
    responder(() => false)
    const error = await o.autenticar().then(() => null, (e: Error) => e)
    expect(error).toBeTruthy()
    expect(error!.message).toContain('integracion')
    expect(error!.message).toContain('logmetal')
  })
})

/* ─── Errores ─────────────────────────────────────────────────── */

describe('errores de Odoo', () => {
  it('reconoce el error aunque venga con código HTTP 200', async () => {
    const o = cliente()
    responder(porDefecto) // autenticación
    responder(() => { const e = new Error('No tenés permiso'); e.name = 'odoo.exceptions.AccessError'; throw e })
    await expect(o.llamar('account.move', 'create')).rejects.toBeInstanceOf(OdooError)
  })

  it('conserva el tipo de excepción, que dice quién lo arregla', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => { const e = new Error('Sin permiso'); e.name = 'odoo.exceptions.AccessError'; throw e })
    try {
      await o.llamar('account.move', 'create')
      expect.unreachable('tenía que fallar')
    } catch (e) {
      expect(e).toBeInstanceOf(OdooError)
      expect((e as OdooError).esDePermisos).toBe(true)
      expect((e as OdooError).esDeValidacion).toBe(false)
      expect((e as OdooError).message).toBe('Sin permiso')
    }
  })

  it('distingue una regla de negocio de un problema de permisos', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => { const e = new Error('La cantidad no puede ser negativa'); e.name = 'odoo.exceptions.ValidationError'; throw e })
    try {
      await o.crear('stock.move', {})
      expect.unreachable('tenía que fallar')
    } catch (e) {
      expect((e as OdooError).esDeValidacion).toBe(true)
      expect((e as OdooError).esDePermisos).toBe(false)
    }
  })

  it('guarda el detalle para el log sin ponerlo en el mensaje', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => { const e = new Error('Algo falló'); e.name = 'ValueError'; throw e })
    try {
      await o.llamar('res.partner', 'write')
      expect.unreachable('tenía que fallar')
    } catch (e) {
      expect((e as OdooError).message).toBe('Algo falló')
      expect((e as OdooError).detalle).toMatch(/Traceback/)
    }
  })

  it('avisa si no se puede llegar al servidor', async () => {
    const o = new Odoo({
      url: 'http://127.0.0.1:1', db: 'd', usuario: 'u', claveApi: 'k', timeoutMs: 2000,
    })
    await expect(o.autenticar()).rejects.toMatchObject({ tipo: 'Red' })
  })
})

/* ─── Reintentos ──────────────────────────────────────────────── */

describe('reintentos', () => {
  it('reintenta una lectura cuando se corta la conexión', async () => {
    const o = cliente(3000)
    // El servidor corta la primera lectura sin responder —un corte real, no
    // un error de Odoo— y atiende la segunda.
    cortarLaProxima = true
    const filas = await o.buscarLeer<{ id: number }>('res.partner', [], ['id'])
    expect(filas).toEqual([{ id: 1 }])
    expect(cortadas).toBe(1)
  })

  it('NO reintenta una escritura: duplicaría la orden de compra', async () => {
    const o = cliente()
    responder(porDefecto)
    let llamadas = 0
    responder(() => { llamadas++; const e = new Error('se cortó'); e.name = 'Red'; throw e })
    responder(() => { llamadas++; return 99 })
    await expect(o.crear('purchase.order', { partner_id: 1 })).rejects.toThrow()
    expect(llamadas).toBe(1)
  })

  it('no reintenta un error de negocio: no mejora por insistir', async () => {
    const o = cliente()
    responder(porDefecto)
    let llamadas = 0
    responder(() => { llamadas++; const e = new Error('dato inválido'); e.name = 'odoo.exceptions.ValidationError'; throw e })
    await expect(o.buscarLeer('res.partner', [], ['id'])).rejects.toThrow()
    expect(llamadas).toBe(1)
  })
})

/* ─── Forma de las llamadas ───────────────────────────────────── */

describe('forma de las llamadas', () => {
  it('execute_kw lleva base, usuario, clave, modelo, método, args y kwargs', async () => {
    const o = cliente()
    await o.buscarLeer('product.product', [['type', '=', 'product']], ['id', 'name'], { limit: 5 })
    const p = recibidas.find((x) => x.method === 'execute_kw')!
    expect(p.service).toBe('object')
    expect(p.args[0]).toBe('logmetal')
    expect(p.args[1]).toBe(7)
    expect(p.args[2]).toBe('clave')
    expect(p.args[3]).toBe('product.product')
    expect(p.args[4]).toBe('search_read')
    expect(p.args[5]).toEqual([[['type', '=', 'product']]])
    expect(p.args[6]).toEqual({ fields: ['id', 'name'], limit: 5 })
  })

  it('contar usa search_count', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => 42)
    expect(await o.contar('product.product', [])).toBe(42)
    expect(recibidas.at(-1)!.args[4]).toBe('search_count')
  })

  it('escribir manda los ids y los valores', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => true)
    await o.escribir('res.partner', [3, 4], { name: 'X' })
    expect(recibidas.at(-1)!.args[5]).toEqual([[3, 4], { name: 'X' }])
  })

  it('la URL tolera una barra final de más', async () => {
    const o = new Odoo({ url: `${url}/`, db: 'logmetal', usuario: 'u', claveApi: 'k' })
    limpiar()
    await expect(o.version()).resolves.toMatchObject({ server_version: '18.0' })
  })
})

/* ─── Paginado ────────────────────────────────────────────────── */

describe('traer todo de a tandas', () => {
  it('sigue pidiendo hasta que una página viene incompleta', async () => {
    const o = cliente()
    responder(porDefecto)
    const total = 2500
    responder((p) => {
      const { limit, offset } = p.args[6] as { limit: number; offset: number }
      return Array.from({ length: Math.max(0, Math.min(limit, total - offset)) },
        (_, i) => ({ id: offset + i + 1 }))
    })
    // El mismo manejador para todas las páginas.
    for (let i = 0; i < 5; i++) {
      responder((p) => {
        const { limit, offset } = p.args[6] as { limit: number; offset: number }
        return Array.from({ length: Math.max(0, Math.min(limit, total - offset)) },
          (_, k) => ({ id: offset + k + 1 }))
      })
    }

    const filas = await o.buscarTodo<{ id: number }>('product.product', [], ['id'])
    expect(filas).toHaveLength(total)
    expect(filas[0].id).toBe(1)
    expect(filas.at(-1)!.id).toBe(total)
  })

  it('una sola página alcanza cuando hay poco', async () => {
    const o = cliente()
    responder(porDefecto)
    responder(() => [{ id: 1 }, { id: 2 }])
    const filas = await o.buscarTodo('product.product', [], ['id'])
    expect(filas).toHaveLength(2)
    expect(recibidas.filter((p) => p.method === 'execute_kw')).toHaveLength(1)
  })
})
