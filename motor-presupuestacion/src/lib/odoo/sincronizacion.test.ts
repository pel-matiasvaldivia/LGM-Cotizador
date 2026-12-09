// La sincronización se prueba contra un Odoo simulado en memoria.
//
// LO QUE ESTO PRUEBA. Lo que se rompe en el código nuestro y es caro cuando se
// rompe: que una segunda corrida no duplique el contrato, que un registro
// huérfano —el que queda cuando se corta la red entre el alta y su referencia
// externa— se adopte en lugar de duplicarse, que un importe en dólares no
// entre como pesos, que un renglón del despiece que no está en el maestro
// quede declarado afuera en lugar de desaparecer, y que no se escriba un CUIT
// que no cierra.
//
// LO QUE NO PRUEBA. Que el contrato con Odoo sea el correcto: el simulado está
// escrito con las mismas suposiciones que el código, así que si Odoo esperara
// otro nombre de campo, acá pasaría igual. Eso lo prueba una corrida contra la
// instancia real (ver el README de esta carpeta).

import { beforeEach, describe, expect, it } from 'vitest'
import type {
  Contrato, DatosTecnicosRow, MaterialOrden, OrdenProduccion, Proyecto, Tenant,
} from '@/db/schema'
import { OdooError, type ClienteOdoo } from './cliente'
import { olvidarCamposCacheados } from './escritura'
import { sincronizarEnOdoo, type Resultado, type Venta } from './sincronizacion'

/* ─── El Odoo simulado ────────────────────────────────────────── */

/** Los campos que tiene cada modelo, como los devolvería `fields_get`. */
const CAMPOS: Record<string, string[]> = {
  'res.partner': ['id', 'name', 'vat', 'street', 'city', 'phone', 'email', 'ref',
    'company_type', 'comment', 'customer_rank', 'l10n_latam_identification_type_id'],
  'crm.lead': ['id', 'name', 'partner_id', 'type', 'email_from', 'phone', 'description', 'street'],
  'product.template': ['id', 'name', 'default_code', 'type', 'is_storable', 'sale_ok',
    'purchase_ok', 'description_sale', 'categ_id'],
  'product.product': ['id', 'product_tmpl_id', 'default_code', 'name', 'uom_id',
    'qty_available', 'free_qty', 'type'],
  'product.category': ['id', 'name'],
  'sale.order': ['id', 'partner_id', 'client_order_ref', 'origin', 'date_order', 'note',
    'opportunity_id', 'pricelist_id', 'commitment_date', 'order_line', 'state'],
  'product.pricelist': ['id', 'name', 'currency_id'],
  'res.company': ['id', 'currency_id'],
  'l10n_latam.identification.type': ['id', 'name', 'l10n_ar_afip_code'],
  'mrp.bom': ['id', 'product_tmpl_id', 'product_qty', 'type', 'code', 'bom_line_ids'],
  'mrp.production': ['id', 'product_id', 'product_qty', 'bom_id', 'origin',
    'date_start', 'move_raw_ids', 'state'],
  'ir.model.data': ['id', 'module', 'name', 'model', 'res_id', 'noupdate'],
}

type Fila = Record<string, unknown> & { id: number }

class OdooFalso implements ClienteOdoo {
  tablas = new Map<string, Fila[]>()
  siguienteId = 1
  llamadas: Array<{ modelo: string; metodo: string; args: unknown[] }> = []
  /** Si la orden de fabricación baja componentes al crearse (depende de la versión). */
  bajaComponentes = true
  /** Campos que esta "versión" de Odoo no tiene. */
  sinCampos = new Set<string>()

  tabla(modelo: string): Fila[] {
    let t = this.tablas.get(modelo)
    if (!t) { t = []; this.tablas.set(modelo, t) }
    return t
  }

  async crear(modelo: string, valores: Record<string, unknown>): Promise<number> {
    this.llamadas.push({ modelo, metodo: 'create', args: [valores] })
    const id = this.siguienteId++
    const fila: Fila = { ...valores, id }
    this.tabla(modelo).push(fila)

    // Odoo crea la variante sola al crear la plantilla de un producto.
    if (modelo === 'product.template') {
      this.tabla('product.product').push({
        id: this.siguienteId++,
        product_tmpl_id: id,
        default_code: valores.default_code,
        name: valores.name,
        uom_id: [1, 'Units'],
        qty_available: 0,
        free_qty: 0,
        type: valores.type,
      })
    }
    if (modelo === 'sale.order') fila.state = 'draft'
    if (modelo === 'mrp.production') {
      const bom = this.tabla('mrp.bom').find((b) => b.id === valores.bom_id)
      const renglones = (bom?.bom_line_ids as unknown[] | undefined) ?? []
      fila.move_raw_ids = this.bajaComponentes ? renglones.map(() => this.siguienteId++) : []
      fila.state = 'draft'
    }
    return id
  }

  async escribir(modelo: string, ids: number[], valores: Record<string, unknown>): Promise<boolean> {
    this.llamadas.push({ modelo, metodo: 'write', args: [ids, valores] })
    for (const fila of this.tabla(modelo)) {
      if (ids.includes(fila.id)) Object.assign(fila, valores)
    }
    return true
  }

  async buscarLeer<T>(modelo: string, dominio: unknown[], campos: string[],
    opciones: { limit?: number } = {}): Promise<T[]> {
    this.llamadas.push({ modelo, metodo: 'search_read', args: [dominio] })
    let filas = this.tabla(modelo).filter((f) => dominio.every((c) => cumple(f, c)))
    if (opciones.limit) filas = filas.slice(0, opciones.limit)
    return filas.map((f) => {
      const salida: Record<string, unknown> = { id: f.id }
      for (const c of campos) salida[c] = f[c] ?? false
      return salida as T
    })
  }

  async buscarTodo<T>(modelo: string, dominio: unknown[], campos: string[]): Promise<T[]> {
    return this.buscarLeer<T>(modelo, dominio, campos)
  }

  async llamar<T>(modelo: string, metodo: string, args: unknown[] = [],
    kwargs: Record<string, unknown> = {}): Promise<T> {
    if (metodo === 'search_read') {
      const campos = (kwargs.fields as string[]) ?? []
      return this.buscarLeer<unknown>(modelo, args[0] as unknown[], campos) as Promise<T>
    }
    this.llamadas.push({ modelo, metodo, args })
    if (metodo === 'fields_get') {
      const campos = (CAMPOS[modelo] ?? []).filter((c) => !this.sinCampos.has(`${modelo}.${c}`))
      // Así falla Odoo cuando el modelo no existe porque falta el módulo.
      if (campos.length === 0) {
        throw new OdooError(`Object ${modelo} doesn't exist`, 'KeyError')
      }
      return Object.fromEntries(campos.map((c) => [c, { type: 'char' }])) as T
    }
    if (metodo === 'action_confirm') {
      const ids = args[0] as number[]
      for (const f of this.tabla(modelo)) if (ids.includes(f.id)) f.state = 'sale'
      return true as T
    }
    if (metodo === 'action_set_won' || metodo === 'message_post') return true as T
    throw new Error(`el simulado no sabe responder ${modelo}.${metodo}`)
  }

  /** Cuántos registros hay de un modelo: es la afirmación contra la duplicación. */
  cuantos(modelo: string): number {
    return this.tabla(modelo).length
  }

  uno(modelo: string): Fila {
    const t = this.tabla(modelo)
    expect(t.length, `se esperaba un solo ${modelo}`).toBe(1)
    return t[0]
  }
}

/** Soporte mínimo de dominios de Odoo: lo que esta integración usa. */
function cumple(fila: Fila, condicion: unknown): boolean {
  const [campo, op, valor] = condicion as [string, string, unknown]
  const actual = fila[campo]
  switch (op) {
    case '=': return actual === valor
    case 'in': return Array.isArray(valor) && valor.includes(actual)
    case '=like':
      return typeof actual === 'string'
        && new RegExp(`^${String(valor).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`).test(actual)
    case '=ilike':
      return typeof actual === 'string'
        && new RegExp(`^${String(valor).replace(/%/g, '.*')}$`, 'i').test(actual)
    default: throw new Error(`el simulado no sabe el operador ${op}`)
  }
}

/* ─── Los datos del cotizador ─────────────────────────────────── */

function tenant(): Tenant {
  return { id: 't1', slug: 'logmetal', nombre: 'LOG METAL' } as Tenant
}

function proyecto(patch: Partial<Proyecto> = {}): Proyecto {
  return {
    id: 'p-1111', tenantId: 't1', codigo: 'PROY-2026-8020',
    cliente: 'Matías Casabene', razonSocial: 'Casabene S.A.', contacto: 'Matías Casabene',
    dni: '20-12345678-6', telefono: '2634000000', email: 'compras@casabene.com.ar',
    ubicacion: 'Bowen, Mendoza', domicilioFiscal: 'San Martín 1200, Mendoza',
    canalOrigen: 'manual', estado: 'produccion', observaciones: null,
    codigoProyectoFlexxus: null, codigoClienteFlexxus: null, createdAt: new Date('2026-12-01'),
    ...patch,
  } as Proyecto
}

function datos(): DatosTecnicosRow {
  return {
    id: 'dt1', proyectoId: 'p-1111', ancho: 20, largo: 50, superficie: 1000,
    alturaLibre: 8, tipologia: 'ALMA_LLENA', tipoCubierta: 'Chapa',
    incluyeFabricacion: true, incluyeMontaje: true, incluyeCubierta: true,
  } as DatosTecnicosRow
}

function contrato(patch: Partial<Contrato> = {}): Contrato {
  return {
    id: 'c-2222', tenantId: 't1', proyectoId: 'p-1111', numero: 'CT-2026-8020',
    plazoEntregaDias: 120, fechaInicio: '2027-01-15', anticipoPct: 30, formaPago: 'Efectivo',
    tramos: [
      { pct: 30, hito: 'A la firma', forma: 'Efectivo' },
      { pct: 70, hito: 'A la finalización', forma: 'Efectivo' },
    ],
    plazoPermisosDias: 90, lugarFirma: 'Mendoza', lugarEntrega: 'Bowen',
    garantiaMeses: 12, observaciones: '',
    montoSinIvaUsd: 184_000, ivaUsd: 38_640, montoTotalUsd: 222_640, tipoCambio: 1450,
    snapshot: {
      items: [
        { rubro: 'Estructura metálica', precioVentaUsd: 120_000 },
        { rubro: 'Cubierta', precioVentaUsd: 40_000 },
        { rubro: 'Montaje', precioVentaUsd: 24_000 },
      ],
    },
    firmadoAt: null, firmadoPor: '', firmadoEmail: '', firmaMetodo: null, firmaReferencia: '',
    emitidoPor: null, createdAt: new Date('2026-12-05'),
    ...patch,
  } as Contrato
}

function orden(): OrdenProduccion {
  return {
    id: 'o-3333', tenantId: 't1', proyectoId: 'p-1111', contratoId: 'c-2222',
    numero: 'OP-2026-8020', fechaEntregaComprometida: '2027-05-15', prioridad: 'normal',
    estado: 'abierta', notasTaller: '', snapshot: {}, etapa: 'materiales',
    etapaAt: new Date(), emitidaPor: null, createdAt: new Date('2026-12-08'),
  } as OrdenProduccion
}

function material(patch: Partial<MaterialOrden> = {}): MaterialOrden {
  return {
    id: 'm1', tenantId: 't1', ordenId: 'o-3333', proyectoId: 'p-1111',
    subconjunto: 'Pórticos', codigo: 'Perfil W 310x38.7',
    descripcion: 'Columna — largo 8,00 m', unidad: 'u',
    cantidadRequerida: 24, stockErp: null, cantidadDisponible: 0, cantidadRecibida: 0,
    estado: 'pendiente', origen: 'calculo', obraReferenciaId: null, factorEscala: null,
    calculoId: 'cal1', largoMm: 8000, pesoUnitarioKg: 309.6, nota: '', orden: 0,
    createdAt: new Date(),
    ...patch,
  } as MaterialOrden
}

function venta(patch: Partial<Venta> = {}): Venta {
  return {
    tenant: tenant(), proyecto: proyecto(), datos: datos(),
    contrato: undefined, orden: undefined, materiales: [],
    ...patch,
  }
}

/** Siembra el maestro de artículos del Odoo simulado. */
function sembrarMaestro(odoo: OdooFalso, articulos: Array<{ codigo: string; nombre: string; uom?: [number, string] }>) {
  for (const a of articulos) {
    odoo.tabla('product.product').push({
      id: odoo.siguienteId++,
      product_tmpl_id: odoo.siguienteId++,
      default_code: a.codigo,
      name: a.nombre,
      uom_id: a.uom ?? [1, 'Units'],
      qty_available: 0, free_qty: 0, type: 'consu',
    })
  }
}

/** La empresa de Odoo, con su moneda. */
function sembrarEmpresa(odoo: OdooFalso, moneda: string) {
  odoo.tabla('res.company').push({ id: odoo.siguienteId++, currency_id: [1, moneda] })
}

async function correr(odoo: OdooFalso, v: Venta): Promise<Resultado> {
  const escritos: Resultado['escritos'] = []
  const avisos: string[] = []
  await sincronizarEnOdoo(odoo, v, escritos, avisos)
  return { estado: avisos.length ? 'parcial' : 'ok', hito: 'manual', escritos, avisos, error: '' }
}

let odoo: OdooFalso

beforeEach(() => {
  odoo = new OdooFalso()
  // El caché de `fields_get` vive en el módulo: sin limpiarlo, un test que
  // simula una versión vieja de Odoo contaminaría al siguiente.
  olvidarCamposCacheados()
  sembrarEmpresa(odoo, 'ARS')
})

/* ─── El cliente ──────────────────────────────────────────────── */

describe('el cliente en el padrón', () => {
  it('entra con razón social, CUIT y domicilio fiscal', async () => {
    await correr(odoo, venta())
    const p = odoo.uno('res.partner')
    expect(p.name).toBe('Casabene S.A.')
    expect(p.vat).toBe('20123456786')
    expect(p.street).toBe('San Martín 1200, Mendoza')
    expect(p.company_type).toBe('company')
  })

  it('usa el domicilio de la obra si no hay fiscal, y lo avisa', async () => {
    const r = await correr(odoo, venta({ proyecto: proyecto({ domicilioFiscal: null }) }))
    expect(odoo.uno('res.partner').street).toBe('Bowen, Mendoza')
    expect(r.avisos.join(' ')).toMatch(/domicilio de la obra/)
  })

  it('NO escribe un CUIT que no cierra, y dice que hay que corregirlo', async () => {
    // Con la localización argentina, Odoo rechazaría la llamada entera y no
    // entraría ni el cliente. Es mejor un cliente sin CUIT y un aviso.
    const r = await correr(odoo, venta({ proyecto: proyecto({ dni: '20123456783' }) }))
    expect(odoo.uno('res.partner').vat).toBeUndefined()
    expect(r.avisos.join(' ')).toMatch(/verificador no cierra/)
  })

  it('le pone el tipo de identificación de ARCA cuando hay localización', async () => {
    odoo.tabla('l10n_latam.identification.type').push({
      id: 900, name: 'CUIT', l10n_ar_afip_code: '80',
    })
    await correr(odoo, venta())
    expect(odoo.uno('res.partner').l10n_latam_identification_type_id).toBe(900)
  })

  it('sin localización instalada el campo no se escribe y no falla', async () => {
    odoo.sinCampos.add('res.partner.l10n_latam_identification_type_id')
    await correr(odoo, venta())
    expect(odoo.uno('res.partner').vat).toBe('20123456786')
    expect(odoo.uno('res.partner').l10n_latam_identification_type_id).toBeUndefined()
  })

  it('una persona sin razón social entra como persona', async () => {
    const v = venta({ proyecto: proyecto({ razonSocial: null, dni: '28456789' }) })
    await correr(odoo, v)
    expect(odoo.uno('res.partner').company_type).toBe('person')
  })

  it('avisa cuando el cliente sólo se pudo identificar por el nombre', async () => {
    const r = await correr(odoo, venta({
      proyecto: proyecto({ dni: null, email: null }),
    }))
    expect(r.avisos.join(' ')).toMatch(/sólo por el nombre/)
  })
})

/* ─── Que no se duplique ──────────────────────────────────────── */

describe('idempotencia', () => {
  it('dos corridas no dejan dos clientes ni dos oportunidades', async () => {
    await correr(odoo, venta())
    await correr(odoo, venta())
    expect(odoo.cuantos('res.partner')).toBe(1)
    expect(odoo.cuantos('crm.lead')).toBe(1)
  })

  it('dos obras del mismo cliente comparten el contacto', async () => {
    // Si la referencia externa fuera del proyecto, el mismo cliente quedaría
    // como dos contactos con media cuenta corriente cada uno.
    await correr(odoo, venta())
    await correr(odoo, venta({
      proyecto: proyecto({ id: 'p-9999', codigo: 'PROY-2026-9999' }),
    }))
    expect(odoo.cuantos('res.partner')).toBe(1)
    expect(odoo.cuantos('crm.lead')).toBe(2)
  })

  it('ADOPTA el huérfano que dejó una corrida cortada, en lugar de duplicarlo', async () => {
    // Esto simula el peor momento posible: Odoo creó el contacto y la red se
    // cortó antes de que se escribiera su referencia externa.
    await correr(odoo, venta())
    odoo.tablas.set('ir.model.data', [])

    const r = await correr(odoo, venta())
    expect(odoo.cuantos('res.partner')).toBe(1)
    expect(r.escritos.find((e) => e.que === 'Cliente')?.accion).toBe('adoptado')
    // Y la referencia quedó escrita, así que la tercera corrida ya la encuentra.
    expect(odoo.tabla('ir.model.data').some((d) => d.model === 'res.partner')).toBe(true)
  })

  it('con dos registros que comparten la llave natural se niega a elegir', async () => {
    // Ya hay un duplicado en Odoo. Adoptar uno al azar lo consolidaría.
    odoo.tabla('res.partner').push(
      { id: 500, vat: '20123456786', name: 'Casabene S.A.' },
      { id: 501, vat: '20123456786', name: 'CASABENE SA' },
    )
    await expect(correr(odoo, venta())).rejects.toThrow(/unificarlos/)
  })

  it('un contrato sincronizado dos veces deja un solo pedido', async () => {
    const v = venta({ contrato: contrato() })
    await correr(odoo, v)
    await correr(odoo, v)
    expect(odoo.cuantos('sale.order')).toBe(1)
    expect(odoo.cuantos('product.template')).toBe(1)
  })
})

/* ─── El contrato ─────────────────────────────────────────────── */

describe('el contrato como pedido de venta', () => {
  it('lleva el total convertido cuando Odoo contabiliza en pesos', async () => {
    // ACÁ ESTÁ EL ERROR CARO: 184.000 escritos crudos en un pedido en pesos
    // dejan la obra vendida por el precio de una camioneta usada.
    const r = await correr(odoo, venta({ contrato: contrato() }))
    const linea = (odoo.uno('sale.order').order_line as unknown[])[0] as [number, number, Record<string, unknown>]
    expect(linea[2].price_unit).toBe(184_000 * 1450)
    expect(r.avisos.join(' ')).toMatch(/convertido a 1450 por dólar/)
  })

  it('con una lista de precios en dólares no convierte nada', async () => {
    odoo.tabla('product.pricelist').push({ id: 77, name: 'USD', currency_id: [2, 'USD'] })
    // El dominio del cotizador consulta por currency_id.name; el simulado
    // compara el campo plano, así que se lo deja en la forma que busca.
    odoo.tabla('product.pricelist')[0]['currency_id.name'] = 'USD'

    const r = await correr(odoo, venta({ contrato: contrato() }))
    const pedido = odoo.uno('sale.order')
    const linea = (pedido.order_line as unknown[])[0] as [number, number, Record<string, unknown>]
    expect(pedido.pricelist_id).toBe(77)
    expect(linea[2].price_unit).toBe(184_000)
    expect(r.avisos).toEqual([])
  })

  it('sin moneda ni tipo de cambio NO carga el pedido', async () => {
    // Un pedido en cero es peor que un pedido que falta: el que falta se reclama.
    const r = await correr(odoo, venta({ contrato: contrato({ tipoCambio: 0 }) }))
    expect(odoo.cuantos('sale.order')).toBe(0)
    expect(r.avisos.join(' ')).toMatch(/No se cargó el pedido de venta/)
    // El cliente sí entró: lo que se bloquea es el importe, no la venta entera.
    expect(odoo.cuantos('res.partner')).toBe(1)
  })

  it('el detalle del presupuesto va como notas, no como líneas con precio', async () => {
    // Si cada rubro fuera una línea con precio, sumarían el total y la línea de
    // la nave lo duplicaría.
    await correr(odoo, venta({ contrato: contrato() }))
    const lineas = (odoo.uno('sale.order').order_line as unknown[])
      .map((l) => (l as [number, number, Record<string, unknown>])[2])
    const conPrecio = lineas.filter((l) => l.price_unit !== undefined)
    expect(conPrecio).toHaveLength(1)
    expect(lineas.filter((l) => l.display_type === 'line_note')).toHaveLength(3)
    expect(lineas.some((l) => String(l.name).includes('Estructura metálica — 65.2 %'))).toBe(true)
  })

  it('los tramos de pago quedan escritos, pero no se emite ninguna factura', async () => {
    await correr(odoo, venta({ contrato: contrato() }))
    expect(String(odoo.uno('sale.order').note)).toMatch(/30 % — USD 66792.00 — A la firma/)
    expect(odoo.cuantos('account.move')).toBe(0)
  })

  it('el pedido queda en borrador mientras el contrato no esté firmado', async () => {
    await correr(odoo, venta({ contrato: contrato() }))
    expect(odoo.uno('sale.order').state).toBe('draft')
  })

  it('la firma es lo que confirma el pedido en Odoo', async () => {
    const firmado = contrato({ firmadoAt: new Date('2026-12-09'), firmadoPor: 'M. Casabene' })
    await correr(odoo, venta({ contrato: firmado }))
    expect(odoo.uno('sale.order').state).toBe('sale')
  })

  it('no le toca las líneas a un pedido ya confirmado, y lo dice', async () => {
    const firmado = contrato({ firmadoAt: new Date('2026-12-09') })
    const v = venta({ contrato: firmado })
    await correr(odoo, v)
    const r = await correr(odoo, v)
    expect(r.avisos.join(' ')).toMatch(/ya está confirmado en Odoo/)
  })

  it('un pedido cancelado en Odoo no se reactiva solo', async () => {
    const firmado = contrato({ firmadoAt: new Date('2026-12-09') })
    await correr(odoo, venta({ contrato: firmado }))
    odoo.uno('sale.order').state = 'cancel'

    const r = await correr(odoo, venta({ contrato: firmado }))
    expect(odoo.uno('sale.order').state).toBe('cancel')
    expect(r.avisos.join(' ')).toMatch(/está cancelado en Odoo/)
  })
})

/* ─── El artículo de la obra ──────────────────────────────────── */

describe('el artículo de la obra', () => {
  it('se crea uno por obra, con el código del proyecto', async () => {
    await correr(odoo, venta({ contrato: contrato() }))
    const art = odoo.uno('product.template')
    expect(art.default_code).toBe('PROY-2026-8020')
    expect(art.name).toBe('Nave PROY-2026-8020 20 × 50 m')
    expect(art.categ_id).toBe(odoo.uno('product.category').id)
  })

  it('en Odoo 18 y 19 el tipo es consu con is_storable', async () => {
    await correr(odoo, venta({ contrato: contrato() }))
    expect(odoo.uno('product.template').type).toBe('consu')
    expect(odoo.uno('product.template').is_storable).toBe(true)
  })

  it('en Odoo 17 el tipo es product y is_storable no se escribe', async () => {
    odoo.sinCampos.add('product.template.is_storable')
    await correr(odoo, venta({ contrato: contrato() }))
    expect(odoo.uno('product.template').type).toBe('product')
    expect(odoo.uno('product.template').is_storable).toBeUndefined()
  })
})

/* ─── La fabricación ──────────────────────────────────────────── */

describe('la orden de fabricación y sus elementos', () => {
  const columna = material()
  const correa = material({
    id: 'm2', codigo: 'Perfil C 180x70x20 x 2 mm', descripcion: 'Correa — largo 6,00 m',
    cantidadRequerida: 68, largoMm: 6000, pesoUnitarioKg: 32.4, orden: 1,
  })

  function conMaestro() {
    sembrarMaestro(odoo, [
      { codigo: 'W310X38.7', nombre: 'PERFIL W 310X38.7 KG/M' },
      { codigo: 'C180X70X20X2', nombre: 'PERFIL C GALVANIZADO 180 X 70 X 20 X 2' },
    ])
  }

  it('lleva la lista de materiales y la orden, con los renglones del despiece', async () => {
    conMaestro()
    const r = await correr(odoo, venta({
      contrato: contrato({ firmadoAt: new Date('2026-12-09') }),
      orden: orden(), materiales: [columna, correa],
    }))

    const bom = odoo.uno('mrp.bom')
    expect(bom.code).toBe('OP-2026-8020')
    expect(bom.bom_line_ids).toHaveLength(2)

    const mo = odoo.uno('mrp.production')
    expect(mo.origin).toBe('OP-2026-8020')
    expect(mo.bom_id).toBe(bom.id)
    expect(mo.date_start).toBe('2027-05-15 08:00:00')
    // En borrador: confirmarla reservaría stock, y eso lo decide producción.
    expect(mo.state).toBe('draft')
    // El único aviso es el del tipo de cambio: la empresa simulada lleva pesos.
    expect(r.avisos).toHaveLength(1)
    expect(r.avisos[0]).toMatch(/convertido a 1450 por dólar/)
  })

  it('convierte la cantidad cuando Odoo lleva el artículo en kilos', async () => {
    sembrarMaestro(odoo, [
      { codigo: 'W310X38.7', nombre: 'PERFIL W 310X38.7 KG/M', uom: [3, 'kg'] },
    ])
    await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna],
    }))
    const renglon = (odoo.uno('mrp.bom').bom_line_ids as unknown[])[0] as [number, number, Record<string, unknown>]
    // 24 piezas × 309,6 kg = 7.430,4 kg, no 24.
    expect(renglon[2].product_qty).toBe(7430.4)
    expect(renglon[2].product_uom_id).toBe(3)
  })

  it('el renglón que no está en el maestro queda declarado afuera', async () => {
    sembrarMaestro(odoo, [{ codigo: 'W310X38.7', nombre: 'PERFIL W 310X38.7 KG/M' }])
    const r = await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna, correa],
    }))
    expect(odoo.uno('mrp.bom').bom_line_ids).toHaveLength(1)
    expect(r.avisos.join(' ')).toMatch(/1 de 2 renglones del despiece no entraron/)
    expect(r.avisos.join(' ')).toMatch(/Perfil C 180x70x20 x 2 mm \(no está en el maestro\)/)
  })

  it('no da de alta artículos nuevos para tapar el faltante', async () => {
    sembrarMaestro(odoo, [{ codigo: 'W310X38.7', nombre: 'PERFIL W 310X38.7 KG/M' }])
    const antes = odoo.cuantos('product.product')
    await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna, correa],
    }))
    // El único producto nuevo es el de la obra, con su variante. Del acero, ninguno.
    expect(odoo.cuantos('product.product') - antes).toBe(1)
  })

  it('si no coincide ni un renglón no crea una lista vacía', async () => {
    const r = await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna, correa],
    }))
    expect(odoo.cuantos('mrp.bom')).toBe(0)
    expect(odoo.cuantos('mrp.production')).toBe(0)
    expect(r.avisos.join(' ')).toMatch(/no se creó la lista de materiales/)
  })

  it('deja la lista de faltantes en el historial de la orden de Odoo', async () => {
    sembrarMaestro(odoo, [{ codigo: 'W310X38.7', nombre: 'PERFIL W 310X38.7 KG/M' }])
    await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna, correa],
    }))
    const nota = odoo.llamadas.find((l) => l.metodo === 'message_post')
    expect(nota?.modelo).toBe('mrp.production')
  })

  it('avisa si la orden quedó sin componentes aunque la lista tenga renglones', async () => {
    // Odoo arma los movimientos con un campo calculado. Si en esta versión no
    // corre en el create, la orden llega al taller indistinguible de una que
    // no necesita nada.
    conMaestro()
    odoo.bajaComponentes = false
    const r = await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [columna, correa],
    }))
    expect(r.avisos.join(' ')).toMatch(/quedó sin componentes cargados/)
  })

  it('una orden sin despiece se avisa, no se inventa', async () => {
    const r = await correr(odoo, venta({
      contrato: contrato(), orden: orden(), materiales: [],
    }))
    expect(odoo.cuantos('mrp.production')).toBe(0)
    expect(r.avisos.join(' ')).toMatch(/no tiene despiece cargado/)
  })
})

/* ─── El proyecto recién nacido ───────────────────────────────── */

describe('un proyecto que recién nace', () => {
  it('manda el cliente y la oportunidad, y nada más', async () => {
    // Al crear el proyecto no existen todavía el contrato ni la orden. Es el
    // proceso, no una limitación: cada hito agrega lo suyo.
    const r = await correr(odoo, venta({ proyecto: proyecto({ estado: 'borrador' }) }))
    expect(odoo.cuantos('res.partner')).toBe(1)
    expect(odoo.cuantos('crm.lead')).toBe(1)
    expect(odoo.cuantos('sale.order')).toBe(0)
    expect(odoo.cuantos('mrp.production')).toBe(0)
    expect(r.escritos.map((e) => e.que)).toEqual(['Cliente', 'Proyecto (oportunidad)'])
  })

  it('la oportunidad lleva los datos técnicos para que se lean en Odoo', async () => {
    await correr(odoo, venta())
    const lead = odoo.uno('crm.lead')
    expect(lead.name).toBe('PROY-2026-8020 · Casabene S.A.')
    expect(String(lead.description)).toMatch(/luz 20 m, largo 50 m, altura libre 8 m/)
    expect(String(lead.description)).toMatch(/Tipología: ALMA_LLENA/)
    // La ubicación de la oportunidad es la de la OBRA, no la fiscal.
    expect(lead.street).toBe('Bowen, Mendoza')
  })

  it('sin el módulo CRM instalado el resto entra igual', async () => {
    odoo.tablas.set('crm.lead', [])
    for (const c of CAMPOS['crm.lead']) odoo.sinCampos.add(`crm.lead.${c}`)

    await correr(odoo, venta({ contrato: contrato() }))
    expect(odoo.cuantos('res.partner')).toBe(1)
    expect(odoo.cuantos('sale.order')).toBe(1)
  })
})
