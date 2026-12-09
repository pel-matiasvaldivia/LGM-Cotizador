// Llevar una venta completa del cotizador a Odoo.
//
// QUÉ ENTRA Y CUÁNDO. La pregunta que originó esto fue "cuando se crea un
// proyecto, que se inserte todo en Odoo: cliente, CUIT, domicilio, contrato,
// proyecto, orden de fabricación y sus elementos". Lo que hay que decir es que
// en el momento en que nace un proyecto, de esa lista existe la mitad: el
// cliente y el proyecto. El contrato se emite después de la reunión, la orden
// de fabricación recién cuando el contrato está firmado, y los elementos
// cuando el cálculo estructural quedó verificado. No es una limitación del
// ERP: es el proceso, y es el mismo proceso que ordenamos hace dos commits.
//
// Entonces esto no es "sincronizar al crear". Es UNA función que manda todo lo
// que exista en el momento en que se la llama, y se la llama en los cuatro
// hitos: alta del proyecto, emisión del contrato, firma y emisión de la orden.
// Cada corrida completa lo que la anterior no podía tener. Y como es
// idempotente, correrla a mano sobre un proyecto viejo lo pone al día entero
// en un solo viaje: es lo que hace el endpoint de reintento.
//
// LO QUE NO HACE, A PROPÓSITO:
//
// - **No emite facturas.** Los tramos de pago del contrato van como texto en
//   el pedido. Una factura es un comprobante fiscal con numeración propia: que
//   la emita un proceso automático cuando alguien aprieta "firmar contrato" es
//   la clase de cosa que se descubre en una inspección. Las emite una persona
//   en Odoo, contra el pedido confirmado que esto sí deja listo.
// - **No da de alta artículos del maestro.** Si el cálculo eligió un perfil
//   que la empresa no compra, el renglón queda afuera de la lista de
//   materiales y se informa. Un maestro que se llena solo desde otro sistema
//   termina con tres variantes del mismo perfil y el stock repartido entre las
//   tres (está explicado en catalogo.ts).
// - **No confirma la orden de fabricación.** Queda en borrador. Confirmarla
//   reserva stock, y quién arranca qué obra lo decide producción.

import { and, asc, desc, eq, ne } from 'drizzle-orm'
import { db } from '@/db'
import {
  contratos, datosTecnicos, materialesOrden, ordenesProduccion, proyectos,
  sincronizacionesOdoo, tenants,
  type Contrato, type DatosTecnicosRow, type MaterialOrden,
  type OrdenProduccion, type Proyecto, type Tenant,
} from '@/db/schema'
import { conciliar, maestroDeArticulos, type ProductoOdoo } from './catalogo'
import { odooDesdeEnv, OdooError, type ClienteOdoo } from './cliente'
import { asegurar, soloCamposQueExisten, tieneCampo, type Escrito } from './escritura'
import { identificar, llaveCliente } from './identidad'
import { referenciaExterna } from './mapeo'
import { convertirCantidad } from './unidades'

export type Hito = 'proyecto' | 'contrato' | 'firma' | 'orden' | 'manual'

export interface Resultado {
  estado: 'ok' | 'parcial' | 'error' | 'omitido'
  hito: Hito
  /** Cada registro que se tocó en Odoo, en orden. */
  escritos: Array<Escrito & { que: string }>
  /** Lo que una persona tiene que mirar. Un aviso no es un error. */
  avisos: string[]
  /** Por qué no entró nada. Vacío salvo en 'error' y 'omitido'. */
  error: string
}

/* ─── Qué se lee del cotizador ────────────────────────────────── */

export interface Venta {
  tenant: Tenant
  proyecto: Proyecto
  datos: DatosTecnicosRow | undefined
  contrato: Contrato | undefined
  orden: OrdenProduccion | undefined
  materiales: MaterialOrden[]
}

async function leerVenta(proyectoId: string): Promise<Venta | null> {
  const proyecto = await db.query.proyectos.findFirst({ where: eq(proyectos.id, proyectoId) })
  if (!proyecto) return null

  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, proyecto.tenantId) })
  if (!tenant) return null

  const [datos, contrato, orden] = await Promise.all([
    db.query.datosTecnicos.findFirst({ where: eq(datosTecnicos.proyectoId, proyectoId) }),
    db.query.contratos.findFirst({ where: eq(contratos.proyectoId, proyectoId) }),
    db.query.ordenesProduccion.findFirst({ where: eq(ordenesProduccion.proyectoId, proyectoId) }),
  ])

  const materiales = orden
    ? await db.query.materialesOrden.findMany({
        where: eq(materialesOrden.ordenId, orden.id),
        orderBy: asc(materialesOrden.orden),
      })
    : []

  return { tenant, proyecto, datos, contrato, orden, materiales }
}

/* ─── La puerta de entrada ────────────────────────────────────── */

/**
 * Manda a Odoo todo lo que exista de esta venta, y deja constancia del intento.
 *
 * NO LANZA. Se la llama desde el camino crítico de la operación comercial
 * —crear un proyecto, firmar un contrato— y una excepción ahí convertiría una
 * caída del ERP en una caída de ventas. Devuelve el resultado y lo guarda en
 * `sincronizaciones_odoo`, que es la lista de lo que quedó por mandar.
 */
export async function sincronizarProyecto(
  proyectoId: string, hito: Hito,
): Promise<Resultado> {
  const escritos: Resultado['escritos'] = []
  const avisos: string[] = []

  let venta: Venta | null = null
  try {
    venta = await leerVenta(proyectoId)
    if (!venta) {
      return { estado: 'error', hito, escritos, avisos, error: 'El proyecto no existe' }
    }

    const puerta = await permitido(venta.tenant)
    if (puerta) {
      const r: Resultado = { estado: 'omitido', hito, escritos, avisos, error: puerta }
      await anotar(venta, r)
      return r
    }

    const odoo = odooDesdeEnv()
    if (!odoo) {
      const r: Resultado = {
        estado: 'omitido', hito, escritos, avisos,
        error: 'Odoo no está configurado (faltan ODOO_URL, ODOO_DB, ODOO_USUARIO o ODOO_API_KEY)',
      }
      await anotar(venta, r)
      return r
    }

    await sincronizarEnOdoo(odoo, venta, escritos, avisos)

    const r: Resultado = {
      estado: avisos.length ? 'parcial' : 'ok',
      hito, escritos, avisos, error: '',
    }
    await anotar(venta, r)
    return r
  } catch (e) {
    const error = e instanceof OdooError
      ? `${e.message}${e.tipo ? ` (${e.tipo})` : ''}`
      : e instanceof Error ? e.message : String(e)
    const r: Resultado = { estado: 'error', hito, escritos, avisos, error }
    if (venta) await anotar(venta, r).catch(() => {})
    console.error('[odoo] no se pudo sincronizar el proyecto', proyectoId, error)
    return r
  }
}

/**
 * Lanza la sincronización sin esperarla, para los puntos donde el usuario está
 * mirando una pantalla.
 *
 * Crear un proyecto ya dispara mails; agregarle dos o tres viajes a un ERP que
 * puede estar lento le suma segundos a un formulario. El resultado queda en la
 * bitácora igual, y el endpoint de reintento está para lo que falle.
 */
export function sincronizarEnSegundoPlano(proyectoId: string, hito: Hito): void {
  void sincronizarProyecto(proyectoId, hito).catch((e) => {
    console.error('[odoo] sincronización en segundo plano', proyectoId, e)
  })
}

/**
 * Si este tenant puede escribir en la instancia de Odoo configurada.
 *
 * El cotizador es marca blanca: varias empresas en la misma instalación. Odoo
 * acá es el ERP de UNA de ellas, y las variables de entorno son una sola. Sin
 * este control, el día que entre el segundo tenant sus clientes y sus
 * contratos aparecerían en el padrón de la primera. `ODOO_TENANT` con el slug
 * es lo que lo evita; mientras haya un solo tenant activo no hace falta.
 */
async function permitido(tenant: Tenant): Promise<string> {
  const esperado = (process.env.ODOO_TENANT ?? '').trim()
  if (esperado) {
    return esperado === tenant.slug
      ? ''
      : `Odoo está configurado para el tenant "${esperado}" y este proyecto es de "${tenant.slug}"`
  }

  const otros = await db.query.tenants.findMany({
    where: and(eq(tenants.activo, true), ne(tenants.id, tenant.id)),
    columns: { slug: true },
  })
  if (otros.length > 0) {
    return 'Hay más de una empresa activa en el cotizador y una sola instancia de Odoo. '
      + 'Definí ODOO_TENANT con el slug de la empresa cuyo ERP es este, para que los '
      + `clientes de las otras (${otros.map((o) => o.slug).join(', ')}) no entren en su padrón.`
  }
  return ''
}

async function anotar(venta: Venta, r: Resultado): Promise<void> {
  await db.insert(sincronizacionesOdoo).values({
    tenantId: venta.tenant.id,
    proyectoId: venta.proyecto.id,
    hito: r.hito,
    estado: r.estado,
    detalle: { escritos: r.escritos, avisos: r.avisos },
    error: r.error.slice(0, 2000),
  })
}

/* ─── La corrida ──────────────────────────────────────────────── */

/**
 * El cuerpo de la corrida, sin la base de datos de por medio.
 *
 * Se exporta separado de `sincronizarProyecto` para poder probarlo: recibe la
 * venta ya leída y un cliente de Odoo cualquiera, así que la prueba le pasa un
 * doble en memoria y afirma sobre lo que se escribió, sin Postgres y sin ERP.
 */
export async function sincronizarEnOdoo(
  odoo: ClienteOdoo,
  venta: Venta,
  escritos: Resultado['escritos'],
  avisos: string[],
): Promise<void> {
  const clienteId = await asegurarCliente(odoo, venta, escritos, avisos)
  const oportunidadId = await asegurarOportunidad(odoo, venta, clienteId, escritos)

  if (!venta.contrato) return

  const moneda = await resolverMoneda(odoo, venta.contrato)
  if ('error' in moneda) {
    avisos.push(moneda.error)
    return
  }
  if (moneda.nota) avisos.push(moneda.nota)

  const productoId = await asegurarProductoDeLaObra(odoo, venta, escritos)
  const pedidoId = await asegurarContrato(
    odoo, venta, clienteId, oportunidadId, productoId, moneda, escritos, avisos,
  )

  if (venta.contrato.firmadoAt) {
    await confirmar(odoo, venta, pedidoId, oportunidadId, escritos, avisos)
  }

  if (venta.orden) {
    await asegurarFabricacion(odoo, venta, productoId, escritos, avisos)
  }
}

/* ─── El cliente ──────────────────────────────────────────────── */

/**
 * El contacto en el padrón de Odoo: razón social, CUIT y domicilio fiscal.
 *
 * La referencia externa se arma con la identidad del cliente y NO con el id
 * del proyecto. Acá el cliente no es una tabla —sus datos están copiados en
 * cada proyecto—, así que si la referencia fuera del proyecto, un cliente con
 * tres obras quedaría como tres contactos con un tercio de la cuenta corriente
 * cada uno.
 */
async function asegurarCliente(
  odoo: ClienteOdoo, venta: Venta, escritos: Resultado['escritos'], avisos: string[],
): Promise<number> {
  const p = venta.proyecto
  const llave = llaveCliente(p)
  if (!llave) {
    throw new Error('El proyecto no tiene con qué identificar al cliente: ni CUIT, ni email, ni nombre')
  }
  if (llave.debil) {
    avisos.push(
      `El cliente se identificó sólo por el nombre ("${p.razonSocial || p.cliente}") porque no `
      + 'tiene CUIT ni email. Si el mismo cliente vuelve con el nombre escrito distinto, va a '
      + 'entrar como un contacto nuevo en Odoo.',
    )
  }

  const id = identificar(p.dni)
  if (id.problema) avisos.push(id.problema)

  // El domicilio fiscal es con el que se factura; la ubicación es dónde va la
  // nave. Si no cargaron el fiscal se usa la obra, que es lo que hacía el
  // contrato, pero se avisa: en Odoo ese dato sale impreso en la factura.
  const domicilio = (p.domicilioFiscal || '').trim()
  if (!domicilio && p.ubicacion) {
    avisos.push(
      `El cliente quedó en Odoo con el domicilio de la obra ("${p.ubicacion}") porque el `
      + 'proyecto no tiene domicilio fiscal cargado. Es el domicilio con el que se va a '
      + 'facturar: conviene completarlo.',
    )
  }

  const valores: Record<string, unknown> = {
    name: p.razonSocial || p.cliente,
    // Persona jurídica si hay razón social o si el identificador es un CUIT;
    // en Odoo eso cambia qué campos pide y cómo se imprime en la factura.
    company_type: p.razonSocial || id.tipo === 'cuit' ? 'company' : 'person',
    street: (domicilio || p.ubicacion || '').slice(0, 250) || false,
    phone: (p.telefono || '').slice(0, 60) || false,
    email: (p.email || '').slice(0, 120) || false,
    customer_rank: 1,
    comment: p.contacto && p.contacto !== (p.razonSocial || p.cliente)
      ? `Contacto: ${p.contacto}`
      : false,
    ref: llave.clave,
  }

  if (id.tipo !== 'ninguno') {
    valores.vat = id.numero
    const tipoId = await tipoDeIdentificacion(odoo, id.tipo)
    if (tipoId) valores.l10n_latam_identification_type_id = tipoId
  }

  const { valores: limpios } = await soloCamposQueExisten(odoo, 'res.partner', valores)

  const escrito = await asegurar(odoo, {
    modelo: 'res.partner',
    referencia: referenciaExterna('cliente', llave.clave),
    // Si la referencia se perdió, al contacto se lo reconoce por su CUIT, que
    // es el padrón. Sin CUIT, por la referencia interna que le escribimos.
    llaveNatural: id.tipo === 'cuit'
      ? [['vat', '=', id.numero]]
      : [['ref', '=', llave.clave]],
    valores: limpios,
    // De estos campos el cotizador es el dueño: es donde el comercial los
    // corrige. El resto de la ficha del contacto —condición de IVA, cuenta
    // contable, listas de precio— lo maneja administración en Odoo y no se
    // pisa en cada corrida.
    actualizables: ['street', 'phone', 'email', 'vat', 'l10n_latam_identification_type_id'],
  })

  escritos.push({ ...escrito, que: 'Cliente' })
  return escrito.id
}

/**
 * El tipo de identificación de la localización argentina: CUIT o DNI.
 *
 * Sólo existe con `l10n_ar` instalado. Sin localización, Odoo guarda el número
 * en `vat` y alcanza; con localización, `vat` sin tipo queda incompleto y la
 * factura electrónica lo pide. Devuelve null cuando no hay localización, y eso
 * no es un error.
 */
async function tipoDeIdentificacion(
  odoo: ClienteOdoo, tipo: 'cuit' | 'dni',
): Promise<number | null> {
  if (!(await tieneCampo(odoo, 'res.partner', 'l10n_latam_identification_type_id'))) return null

  // El código de ARCA es más estable que el nombre, que está traducido.
  const codigo = tipo === 'cuit' ? '80' : '96'
  try {
    const porCodigo = await odoo.buscarLeer<{ id: number }>(
      'l10n_latam.identification.type', [['l10n_ar_afip_code', '=', codigo]], ['id'], { limit: 1 },
    )
    if (porCodigo.length) return porCodigo[0].id
  } catch {
    // `l10n_ar_afip_code` es de l10n_ar; con otra localización latam el campo
    // no está y la búsqueda falla. Se intenta por nombre.
  }
  const porNombre = await odoo.buscarLeer<{ id: number }>(
    'l10n_latam.identification.type',
    [['name', '=ilike', tipo.toUpperCase()]], ['id'], { limit: 1 },
  )
  return porNombre.length ? porNombre[0].id : null
}

/* ─── La oportunidad ──────────────────────────────────────────── */

/**
 * El proyecto como oportunidad en el embudo comercial de Odoo.
 *
 * Es lo único que se puede mandar cuando el proyecto recién nace: todavía no
 * hay contrato ni precio firme. Sirve para que el embudo esté completo y para
 * que el pedido de venta, cuando llegue, cuelgue de la consulta que lo originó.
 */
async function asegurarOportunidad(
  odoo: ClienteOdoo, venta: Venta, clienteId: number, escritos: Resultado['escritos'],
): Promise<number | null> {
  const p = venta.proyecto

  const valores: Record<string, unknown> = {
    name: `${p.codigo} · ${p.razonSocial || p.cliente}`,
    partner_id: clienteId,
    type: 'opportunity',
    email_from: (p.email || '').slice(0, 120) || false,
    phone: (p.telefono || '').slice(0, 60) || false,
    description: descripcionTecnica(venta),
    // La ubicación de la obra, que acá sí es la de la obra.
    street: (p.ubicacion || '').slice(0, 250) || false,
  }

  try {
    // La consulta de campos va DENTRO del try: cuando el módulo CRM no está
    // instalado, es justamente ella la que falla —el modelo no existe— y
    // dejarla afuera hacía que la falta de un módulo accesorio tirara abajo la
    // sincronización del contrato y de la orden.
    const { valores: limpios } = await soloCamposQueExisten(odoo, 'crm.lead', valores)

    const escrito = await asegurar(odoo, {
      modelo: 'crm.lead',
      referencia: referenciaExterna('proyecto', p.id),
      // El nombre arranca con el código del proyecto, que es único por tenant.
      llaveNatural: [['name', '=like', `${p.codigo} ·%`]],
      valores: limpios,
      actualizables: ['description', 'email_from', 'phone', 'street'],
    })
    escritos.push({ ...escrito, que: 'Proyecto (oportunidad)' })
    return escrito.id
  } catch (e) {
    // Sin el módulo CRM instalado el modelo no existe. No es motivo para que
    // el contrato y la orden no entren: el embudo es lo accesorio acá.
    if (e instanceof OdooError) {
      console.warn('[odoo] no se pudo reflejar el proyecto en el embudo:', e.message)
      return null
    }
    throw e
  }
}

/** Los datos técnicos de la nave, en texto, para que se lean dentro de Odoo. */
function descripcionTecnica(venta: Venta): string {
  const { proyecto: p, datos: d } = venta
  const lineas = [`Proyecto ${p.codigo} del cotizador.`]
  if (p.ubicacion) lineas.push(`Obra: ${p.ubicacion}`)
  if (d) {
    const medidas = [
      d.ancho ? `luz ${d.ancho} m` : '',
      d.largo ? `largo ${d.largo} m` : '',
      d.alturaLibre ? `altura libre ${d.alturaLibre} m` : '',
      d.superficie ? `${d.superficie} m²` : '',
    ].filter(Boolean)
    if (medidas.length) lineas.push(`Nave: ${medidas.join(', ')}`)
    if (d.tipologia) lineas.push(`Tipología: ${d.tipologia}`)
    if (d.tipoCubierta) lineas.push(`Cubierta: ${d.tipoCubierta}`)
    const alcance = [
      d.incluyeFabricacion ? 'fabricación' : '',
      d.incluyeMontaje ? 'montaje' : '',
      d.incluyeCubierta ? 'cubierta' : '',
      d.incluyeCerramientoLateral ? 'cerramiento lateral' : '',
      d.incluyePortones ? `portones${d.cantidadPortones ? ` (${d.cantidadPortones})` : ''}` : '',
      d.incluyePiso ? 'piso industrial' : '',
      d.incluyeElectrica ? 'instalación eléctrica' : '',
      d.incluyeSanitaria ? 'instalación sanitaria' : '',
    ].filter(Boolean)
    if (alcance.length) lineas.push(`Alcance: ${alcance.join(', ')}`)
  }
  if (p.observaciones) lineas.push(`Observaciones: ${p.observaciones}`)
  return lineas.join('\n')
}

/* ─── La moneda ───────────────────────────────────────────────── */

interface Moneda {
  /** Por cuánto hay que multiplicar nuestros dólares. */
  factor: number
  /** La lista de precios en dólares, si hay una. */
  pricelistId: number | null
  nota: string
}

/**
 * Cómo expresar en Odoo un importe que el cotizador lleva en dólares.
 *
 * ESTO NO ES UN DETALLE. El cotizador costea y contrata en dólares; una
 * instalación argentina de Odoo lleva la contabilidad en pesos. Escribir
 * 184.000 en el campo de importe de un pedido en pesos no da ningún error:
 * deja un contrato de ciento ochenta y cuatro mil pesos. Alguien lo factura y
 * la obra se vendió por el precio de una camioneta usada.
 *
 * Tres caminos, en orden de preferencia:
 *
 * 1. La empresa de Odoo ya lleva dólares: los importes van tal cual.
 * 2. Hay una lista de precios en dólares: se le pone al pedido y Odoo hace la
 *    conversión con SU tipo de cambio, que es el que usa la contabilidad.
 * 3. Ni una ni otra: se convierte con el tipo de cambio que quedó congelado en
 *    el contrato. Queda dicho en el pedido de qué cambio salió.
 *
 * Y si tampoco hay tipo de cambio en el contrato, no se escribe nada. Un
 * pedido en cero es peor que un pedido que falta: el que falta se reclama.
 */
async function resolverMoneda(
  odoo: ClienteOdoo, contrato: Contrato,
): Promise<Moneda | { error: string }> {
  // La empresa principal. Una instalación con varias empresas necesitaría
  // elegir, y hoy esto apunta a una sola instancia de una sola empresa.
  const empresas = await odoo.buscarLeer<{ currency_id: [number, string] | false }>(
    'res.company', [], ['currency_id'], { limit: 1, order: 'id' },
  )
  const moneda = empresas[0]?.currency_id
  const nombre = moneda ? moneda[1] : ''

  if (nombre === 'USD') return { factor: 1, pricelistId: null, nota: '' }

  const listas = await odoo.buscarLeer<{ id: number }>(
    'product.pricelist', [['currency_id.name', '=', 'USD']], ['id'], { limit: 1, order: 'id' },
  )
  if (listas.length) return { factor: 1, pricelistId: listas[0].id, nota: '' }

  const tc = Number(contrato.tipoCambio) || 0
  if (tc > 0) {
    return {
      factor: tc,
      pricelistId: null,
      nota: `Odoo lleva la contabilidad en ${nombre || 'otra moneda'} y no hay lista de precios `
        + `en dólares, así que el pedido se cargó convertido a ${tc} por dólar, que es el tipo de `
        + 'cambio congelado en el contrato. Si querés que Odoo use el suyo, creá una lista de '
        + 'precios en USD y la próxima sincronización la toma sola.',
    }
  }

  return {
    error: `El contrato está en dólares, Odoo lleva la contabilidad en ${nombre || 'otra moneda'} `
      + 'y no hay ni lista de precios en dólares ni tipo de cambio en el contrato. No se cargó el '
      + 'pedido de venta: cargar un importe sin saber en qué moneda queda es peor que no cargarlo.',
  }
}

/* ─── El producto de la obra ──────────────────────────────────── */

/**
 * El artículo que representa esta nave.
 *
 * POR QUÉ UNO POR OBRA Y NO UNO GENÉRICO. Odoo necesita un producto para
 * vender, para fabricar y para entregar. Una nave de 20 × 50 en Mendoza y otra
 * de 12 × 30 en San Juan no son el mismo artículo con otra cantidad: tienen
 * despieces distintos, costos distintos y plazos distintos. Con un producto
 * genérico habría que elegir a mano cuál de las veinte listas de materiales
 * aplica a cada orden, y el día que alguien elija mal el taller corta el acero
 * de otra obra.
 *
 * Son unas decenas de artículos por año, con el código del proyecto como
 * referencia interna, así que no se confunden con el maestro de acero.
 */
async function asegurarProductoDeLaObra(
  odoo: ClienteOdoo, venta: Venta, escritos: Resultado['escritos'],
): Promise<number> {
  const { proyecto: p, datos: d } = venta

  const medida = d?.ancho && d?.largo ? ` ${d.ancho} × ${d.largo} m` : ''
  const valores: Record<string, unknown> = {
    name: `Nave ${p.codigo}${medida}`,
    default_code: p.codigo,
    // En Odoo 18 y 19 `type='product'` se partió en dos: el tipo pasó a ser
    // 'consu' y lo que decide si lleva stock es `is_storable`. En 17 y antes
    // sigue siendo 'product'. Se escribe lo que la instalación entienda.
    type: (await tieneCampo(odoo, 'product.template', 'is_storable')) ? 'consu' : 'product',
    is_storable: true,
    sale_ok: true,
    purchase_ok: false,
    description_sale: descripcionTecnica(venta),
    categ_id: await categoriaDeObras(odoo),
  }

  const { valores: limpios } = await soloCamposQueExisten(odoo, 'product.template', valores)

  const escrito = await asegurar(odoo, {
    modelo: 'product.template',
    referencia: referenciaExterna('calculo', p.id),
    llaveNatural: [['default_code', '=', p.codigo]],
    valores: limpios,
    actualizables: ['name', 'description_sale'],
  })

  escritos.push({ ...escrito, que: 'Artículo de la obra' })
  return escrito.id
}

const NOMBRE_CATEGORIA = 'Obras cotizadas'

/** La categoría donde viven los artículos de obra, para no mezclarlos con el acero. */
async function categoriaDeObras(odoo: ClienteOdoo): Promise<number | false> {
  const existente = await odoo.buscarLeer<{ id: number }>(
    'product.category', [['name', '=', NOMBRE_CATEGORIA]], ['id'], { limit: 1 },
  )
  if (existente.length) return existente[0].id
  return odoo.crear('product.category', { name: NOMBRE_CATEGORIA })
}

/** El id de `product.product` de una plantilla: es con el que se fabrica. */
async function varianteDe(odoo: ClienteOdoo, plantillaId: number): Promise<number> {
  const variantes = await odoo.buscarLeer<{ id: number }>(
    'product.product', [['product_tmpl_id', '=', plantillaId]], ['id'], { limit: 1, order: 'id' },
  )
  if (!variantes.length) {
    throw new Error(`El artículo ${plantillaId} de Odoo no tiene variante: no se puede fabricar`)
  }
  return variantes[0].id
}

/* ─── El contrato ─────────────────────────────────────────────── */

/**
 * El contrato como pedido de venta.
 *
 * Una sola línea con el artículo de la obra y el total del contrato, más el
 * detalle del presupuesto como líneas de nota.
 *
 * POR QUÉ EL DETALLE VA COMO NOTA Y NO COMO LÍNEAS CON PRECIO. Dos razones.
 * Una es aritmética: si cada rubro fuera una línea con su precio, sumarían el
 * total, y la línea de la nave lo duplicaría; y sin la línea de la nave no hay
 * nada que fabricar ni que entregar. La otra es de diseño, y está escrita en
 * mapeo.ts: los ratios, los márgenes y el costeo son del cotizador, y a Odoo
 * va el resultado, no la fórmula. El cliente firmó un precio por una nave, no
 * veintidós precios por veintidós rubros.
 */
async function asegurarContrato(
  odoo: ClienteOdoo,
  venta: Venta,
  clienteId: number,
  oportunidadId: number | null,
  plantillaId: number,
  moneda: Moneda,
  escritos: Resultado['escritos'],
  avisos: string[],
): Promise<number> {
  const c = venta.contrato!
  const productoId = await varianteDe(odoo, plantillaId)

  const valores: Record<string, unknown> = {
    partner_id: clienteId,
    client_order_ref: c.numero,
    origin: venta.proyecto.codigo,
    date_order: fechaHoraOdoo(c.createdAt),
    note: notaDelContrato(venta, moneda),
  }
  if (oportunidadId) valores.opportunity_id = oportunidadId
  if (moneda.pricelistId) valores.pricelist_id = moneda.pricelistId
  if (c.fechaInicio) valores.commitment_date = `${c.fechaInicio} 08:00:00`

  const { valores: limpios } = await soloCamposQueExisten(odoo, 'sale.order', valores)

  const escrito = await asegurar(odoo, {
    modelo: 'sale.order',
    referencia: referenciaExterna('contrato', c.id),
    llaveNatural: [['client_order_ref', '=', c.numero]],
    valores: {
      ...limpios,
      order_line: lineasDelPedido(venta, productoId, moneda),
    },
    actualizables: ['note', 'client_order_ref', 'commitment_date'],
  })
  escritos.push({ ...escrito, que: 'Contrato (pedido de venta)' })

  // Las líneas se reescriben sólo mientras el pedido es un presupuesto. Un
  // pedido confirmado ya tiene entregas y puede tener facturas colgando: pisar
  // sus líneas desde acá dejaría la obra vendida y los movimientos huérfanos.
  if (escrito.accion !== 'creado') {
    const [actual] = await odoo.buscarLeer<{ state: string }>(
      'sale.order', [['id', '=', escrito.id]], ['state'], { limit: 1 },
    )
    if (actual && (actual.state === 'draft' || actual.state === 'sent')) {
      await odoo.escribir('sale.order', [escrito.id], {
        order_line: [[5], ...lineasDelPedido(venta, productoId, moneda)],
      })
    } else if (actual) {
      avisos.push(
        `El pedido de venta de ${c.numero} ya está confirmado en Odoo (estado "${actual.state}"), `
        + 'así que no se le tocaron las líneas. Si el contrato cambió, el ajuste se hace en Odoo.',
      )
    }
  }

  return escrito.id
}

/** El total y el detalle, en el formato de comandos que espera Odoo. */
function lineasDelPedido(
  venta: Venta, productoId: number, moneda: Moneda,
): unknown[] {
  const c = venta.contrato!
  const lineas: unknown[] = [[0, 0, {
    product_id: productoId,
    name: `Nave ${venta.proyecto.codigo} — contrato ${c.numero}`,
    product_uom_qty: 1,
    price_unit: redondear(Number(c.montoSinIvaUsd || 0) * moneda.factor),
  }]]

  const items = (c.snapshot as { items?: Array<Record<string, unknown>> })?.items ?? []
  if (items.length === 0) return lineas

  // Agrupado por rubro: el renglón a renglón del Base 0 son cientos de líneas
  // de costeo interno, que no es lo que se mira en un pedido de venta.
  const porRubro = new Map<string, number>()
  for (const i of items) {
    const rubro = String(i.rubro ?? 'Otros')
    porRubro.set(rubro, (porRubro.get(rubro) ?? 0) + (Number(i.precioVentaUsd) || 0))
  }

  lineas.push([0, 0, { display_type: 'line_section', name: 'Alcance presupuestado' }])
  for (const [rubro, usd] of porRubro) {
    const pct = Number(c.montoSinIvaUsd) ? (usd / Number(c.montoSinIvaUsd)) * 100 : 0
    lineas.push([0, 0, {
      display_type: 'line_note',
      name: `${rubro} — ${pct.toFixed(1)} % del contrato`,
    }])
  }
  return lineas
}

/** Lo que el contrato dice y el pedido de Odoo no tiene dónde guardar. */
function notaDelContrato(venta: Venta, moneda: Moneda): string {
  const c = venta.contrato!
  const l: string[] = [
    `Contrato de obra ${c.numero} — proyecto ${venta.proyecto.codigo}.`,
    `Plazo de entrega: ${c.plazoEntregaDias} días${c.fechaInicio ? ` desde ${c.fechaInicio}` : ''}.`,
  ]
  if (c.lugarEntrega) l.push(`Lugar de entrega: ${c.lugarEntrega}.`)
  if (c.garantiaMeses) l.push(`Garantía: ${c.garantiaMeses} meses.`)

  if (c.tramos?.length) {
    l.push('', 'Tramos de pago (las facturas las emite administración, contra cada hito):')
    for (const t of c.tramos) {
      const usd = (Number(c.montoTotalUsd) || 0) * (t.pct / 100)
      l.push(`  · ${t.pct} % — USD ${usd.toFixed(2)} — ${t.hito}${t.forma ? ` (${t.forma})` : ''}`)
    }
  }

  l.push(
    '',
    `Importe del contrato: USD ${Number(c.montoSinIvaUsd || 0).toFixed(2)} sin IVA, `
    + `USD ${Number(c.montoTotalUsd || 0).toFixed(2)} total.`,
  )
  if (moneda.factor !== 1) {
    l.push(`Cargado a ${moneda.factor} por dólar, el tipo de cambio congelado en el contrato.`)
  }
  if (c.firmadoAt) {
    l.push(`Firmado el ${c.firmadoAt.toISOString().slice(0, 10)} por ${c.firmadoPor || 'el cliente'}`
      + `${c.firmaMetodo === 'digital' ? ' (firma digital en el portal)' : ''}.`)
  }
  if (c.observaciones) l.push('', `Observaciones: ${c.observaciones}`)
  return l.join('\n')
}

/**
 * Confirma el pedido, que es lo que en Odoo habilita producción y facturación.
 *
 * Es el único cambio de estado que esta sincronización provoca, y lo provoca
 * porque el contrato está FIRMADO: la decisión comercial ya la tomó una
 * persona y confirmarlo en el ERP es registrarla, no tomarla.
 */
async function confirmar(
  odoo: ClienteOdoo,
  venta: Venta,
  pedidoId: number,
  oportunidadId: number | null,
  escritos: Resultado['escritos'],
  avisos: string[],
): Promise<void> {
  const [actual] = await odoo.buscarLeer<{ state: string }>(
    'sale.order', [['id', '=', pedidoId]], ['state'], { limit: 1 },
  )
  if (!actual || actual.state === 'sale' || actual.state === 'done') return
  if (actual.state === 'cancel') {
    avisos.push(
      `El pedido de venta de ${venta.contrato!.numero} está cancelado en Odoo y el contrato está `
      + 'firmado en el cotizador. No se reactivó solo: hay que ver cuál de los dos está mal.',
    )
    return
  }

  await odoo.llamar('sale.order', 'action_confirm', [[pedidoId]])
  escritos.push({ modelo: 'sale.order', id: pedidoId, accion: 'actualizado', que: 'Contrato confirmado' })

  if (oportunidadId) {
    // Ganar la oportunidad es cosmético para el embudo: si el módulo no lo
    // permite, no pasa nada que importe.
    try {
      await odoo.llamar('crm.lead', 'action_set_won', [[oportunidadId]])
    } catch (e) {
      console.warn('[odoo] no se pudo marcar la oportunidad como ganada:', e)
    }
  }
}

/* ─── La fabricación ──────────────────────────────────────────── */

/**
 * La lista de materiales y la orden de fabricación.
 *
 * Los renglones salen del despiece de la orden del cotizador, que a su vez
 * salió del cálculo verificado. Se cruzan contra el maestro de Odoo, porque es
 * el único lugar donde existen los artículos: la lista de materiales no puede
 * tener texto, tiene que apuntar a productos reales.
 */
async function asegurarFabricacion(
  odoo: ClienteOdoo,
  venta: Venta,
  plantillaId: number,
  escritos: Resultado['escritos'],
  avisos: string[],
): Promise<void> {
  const orden = venta.orden!
  if (venta.materiales.length === 0) {
    avisos.push(
      `La orden ${orden.numero} no tiene despiece cargado, así que en Odoo quedó sin lista de `
      + 'materiales. Entra sola cuando el cálculo estructural esté verificado.',
    )
    return
  }

  const { lineas, sinCorrespondencia } = await renglonesDeLaLista(odoo, venta.materiales)

  if (sinCorrespondencia.length) {
    avisos.push(
      `${sinCorrespondencia.length} de ${venta.materiales.length} renglones del despiece no `
      + 'entraron en la lista de materiales de Odoo porque no se encontró el artículo en el '
      + `maestro: ${sinCorrespondencia.slice(0, 6).map((s) => s.que).join('; ')}`
      + `${sinCorrespondencia.length > 6 ? `; y ${sinCorrespondencia.length - 6} más` : ''}. `
      + 'La lista completa quedó en el historial de la orden, en Odoo. '
      + 'No se dieron de alta artículos nuevos: eso lo decide quien compra.',
    )
  }

  if (lineas.length === 0) {
    avisos.push(
      `Ningún renglón del despiece de ${orden.numero} se pudo corresponder con el maestro de `
      + 'Odoo, así que no se creó la lista de materiales: una lista vacía haría que la orden de '
      + 'fabricación pareciera no necesitar nada.',
    )
    return
  }

  const bom = await asegurar(odoo, {
    modelo: 'mrp.bom',
    referencia: referenciaExterna('despiece', orden.id),
    llaveNatural: [['code', '=', orden.numero]],
    valores: {
      product_tmpl_id: plantillaId,
      product_qty: 1,
      type: 'normal',
      code: orden.numero,
      bom_line_ids: lineas.map((l) => [0, 0, l]),
    },
    actualizables: [],
  })
  escritos.push({ ...bom, que: 'Lista de materiales' })

  // Igual que las líneas del pedido: se reescriben mientras no haya empezado a
  // consumirse nada. Acá el límite es que la orden de fabricación siga en
  // borrador; después, cambiar la lista cambiaría lo que el taller ya reservó.
  if (bom.accion !== 'creado') {
    await odoo.escribir('mrp.bom', [bom.id], {
      bom_line_ids: [[5], ...lineas.map((l) => [0, 0, l])],
    })
  }

  const productoId = await varianteDe(odoo, plantillaId)
  const fecha = orden.fechaEntregaComprometida
    ? `${orden.fechaEntregaComprometida} 08:00:00`
    : fechaHoraOdoo(orden.createdAt)

  const valores: Record<string, unknown> = {
    product_id: productoId,
    product_qty: 1,
    bom_id: bom.id,
    origin: orden.numero,
    // El nombre cambió entre versiones: en 17 es `date_planned_start`, en 18 y
    // 19 es `date_start`. Se escriben los dos y sobrevive el que exista.
    date_start: fecha,
    date_planned_start: fecha,
  }
  const { valores: limpios } = await soloCamposQueExisten(odoo, 'mrp.production', valores)

  const mo = await asegurar(odoo, {
    modelo: 'mrp.production',
    referencia: referenciaExterna('orden_produccion', orden.id),
    llaveNatural: [['origin', '=', orden.numero]],
    valores: limpios,
    actualizables: [],
  })
  escritos.push({ ...mo, que: 'Orden de fabricación' })

  // VERIFICAR QUE LOS MATERIALES BAJARON. Odoo arma los movimientos de
  // componentes a partir de la lista de materiales con un campo calculado, y
  // los campos calculados corren en el `create`... en las versiones donde
  // corren. Si en esta no corre, queda una orden de fabricación sin
  // componentes, que es exactamente igual a una orden que no necesita nada.
  // Preguntar cuesta un viaje y evita que el taller reciba una orden vacía.
  const [confirmacion] = await odoo.buscarLeer<{ move_raw_ids: number[] }>(
    'mrp.production', [['id', '=', mo.id]], ['move_raw_ids'], { limit: 1 },
  )
  const bajaron = confirmacion?.move_raw_ids?.length ?? 0
  if (bajaron === 0) {
    avisos.push(
      `La orden de fabricación de ${orden.numero} se creó en Odoo con su lista de materiales de `
      + `${lineas.length} renglones, pero quedó sin componentes cargados. En Odoo hay que abrirla `
      + 'y volver a elegir la lista de materiales para que los baje.',
    )
  }

  if (mo.accion === 'creado' && sinCorrespondencia.length) {
    await registrarFaltantesEnOdoo(odoo, mo.id, sinCorrespondencia)
  }
}

interface SinCorrespondencia { que: string }

/**
 * Convierte el despiece en renglones de lista de materiales de Odoo.
 *
 * Dos cosas pasan acá, y las dos pueden dejar un renglón afuera:
 *
 * 1. **Encontrar el artículo.** El mismo perfil se escribe distinto en cada
 *    sistema, así que se compara por la llave normalizada (ver catalogo.ts).
 *    Lo que no aparece, o lo que aparece dos veces, no se adivina.
 * 2. **Convertir la cantidad.** Si Odoo lleva el artículo en kilos y el
 *    despiece lo trae en piezas, 24 no son 24 (ver unidades.ts).
 */
async function renglonesDeLaLista(
  odoo: ClienteOdoo, materiales: MaterialOrden[],
): Promise<{ lineas: Record<string, unknown>[]; sinCorrespondencia: SinCorrespondencia[] }> {
  const maestro = await maestroDeArticulos(odoo)
  const porId = new Map<number, ProductoOdoo>(maestro.map((p) => [p.id, p]))

  // Se cruza por el código del renglón, que para el despiece calculado es la
  // designación del perfil, y si no tiene, por la descripción.
  const claves = materiales.map((m) => m.codigo || m.descripcion)
  const { coincidencias, ambiguos } = conciliar(claves, maestro)
  const encontrado = new Map(coincidencias.map((c) => [c.nuestro, c.producto]))
  const esAmbiguo = new Set(ambiguos.map((a) => a.nuestro))

  const lineas: Record<string, unknown>[] = []
  const sinCorrespondencia: SinCorrespondencia[] = []

  for (const m of materiales) {
    const clave = m.codigo || m.descripcion
    const producto = encontrado.get(clave)
    if (!producto) {
      sinCorrespondencia.push({
        que: esAmbiguo.has(clave)
          ? `${clave} (hay más de un artículo que coincide: lo tiene que elegir una persona)`
          : `${clave} (no está en el maestro)`,
      })
      continue
    }

    const unidadOdoo = porId.get(producto.id)?.uom_id
    const conversion = convertirCantidad(
      {
        cantidad: Number(m.cantidadRequerida) || 0,
        unidad: m.unidad,
        largoMm: Number(m.largoMm) || 0,
        pesoUnitarioKg: Number(m.pesoUnitarioKg) || 0,
      },
      unidadOdoo ? unidadOdoo[1] : '',
    )
    if (!conversion.ok) {
      sinCorrespondencia.push({ que: `${clave} (${conversion.motivo})` })
      continue
    }

    lineas.push({
      product_id: producto.id,
      product_qty: redondear(conversion.cantidad),
      ...(unidadOdoo ? { product_uom_id: unidadOdoo[0] } : {}),
    })
  }

  return { lineas, sinCorrespondencia }
}

/**
 * Deja la lista de lo que no entró en el historial de la orden de Odoo.
 *
 * Un aviso que sólo vuelve en la respuesta de una API lo ve quien apretó el
 * botón, una vez. Al taller y a compras les llega la orden de fabricación y
 * nada más: si faltan nueve renglones, tienen que poder enterarse ahí.
 */
async function registrarFaltantesEnOdoo(
  odoo: ClienteOdoo, produccionId: number, faltantes: SinCorrespondencia[],
): Promise<void> {
  const cuerpo = '<p><b>Renglones del despiece que no entraron en la lista de materiales</b></p>'
    + '<p>El cotizador no encontró el artículo en el maestro, o no pudo convertir la cantidad a '
    + 'la unidad de Odoo. No se dieron de alta artículos nuevos a propósito.</p><ul>'
    + faltantes.map((f) => `<li>${escaparHtml(f.que)}</li>`).join('')
    + '</ul>'
  try {
    await odoo.llamar('mrp.production', 'message_post', [[produccionId]], {
      body: cuerpo,
      subject: 'Despiece: renglones sin artículo en el maestro',
    })
  } catch (e) {
    console.warn('[odoo] no se pudo dejar la nota de faltantes en la orden', produccionId, e)
  }
}

/* ─── Utilidades ──────────────────────────────────────────────── */

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Odoo guarda las fechas y horas en UTC con este formato exacto. */
function fechaHoraOdoo(fecha: Date | string | null): string {
  const d = fecha ? new Date(fecha) : new Date()
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

/** Dos decimales: más no significan nada ni en pesos ni en kilos de acero. */
function redondear(n: number): number {
  return Math.round(n * 100) / 100
}

/* ─── Para las pantallas ──────────────────────────────────────── */

/** La última sincronización de un proyecto, para poder mostrar si entró o no. */
export async function ultimaSincronizacion(proyectoId: string) {
  return db.query.sincronizacionesOdoo.findFirst({
    where: eq(sincronizacionesOdoo.proyectoId, proyectoId),
    orderBy: desc(sincronizacionesOdoo.createdAt),
  })
}
