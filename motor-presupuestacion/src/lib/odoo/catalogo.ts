// Leer el maestro de artículos y el stock de Odoo.
//
// Es el primer tramo de la integración y el de menor riesgo: sólo lee. Lo que
// resuelve es concreto. Hoy, cuando el cálculo dice que la obra lleva 18
// columnas W690x125, abastecimiento abre el depósito, cuenta, y tipea a mano
// cuánto hay de cada renglón. Con esto, el cotizador le pregunta a Odoo y la
// pantalla llega con los números puestos.
//
// LA CANTIDAD QUE IMPORTA ES LA LIBRE, NO LA EXISTENCIA. Odoo lleva las dos:
// `qty_available` es lo que hay físicamente en el depósito, y `free_qty` es lo
// que hay menos lo ya reservado para otras órdenes. Para decidir si esta obra
// puede arrancar, la existencia miente: ese acero está en el estante, pero
// está prometido. Decidir con ella es el camino a dos obras que cuentan con
// las mismas doce barras.

import type { ClienteOdoo } from './cliente'
import { normalizarPerfil, partirReferencia } from './mapeo'

export interface ProductoOdoo {
  id: number
  /** La referencia interna del maestro. */
  default_code: string | false
  name: string
  /** Unidad de medida: [id, nombre]. */
  uom_id: [number, string] | false
  /** Existencia física. */
  qty_available: number
  /** Existencia menos lo reservado para otras órdenes. */
  free_qty: number
}

const CAMPOS: string[] = ['id', 'default_code', 'name', 'uom_id', 'qty_available', 'free_qty']

/**
 * Trae el maestro de artículos almacenables completo, una sola vez.
 *
 * POR QUÉ TODO DE UNA Y NO UNA CONSULTA POR PERFIL. Porque la comparación no
 * se puede hacer del lado de Odoo: el mismo perfil está escrito distinto en
 * cada sistema —"Perfil C 160x60x20 x 3.2 mm" contra "PERFIL C
 * 160X60X20X3.2"— y Odoo no sabe normalizar nuestros nombres. Una consulta
 * por renglón serían cincuenta viajes para un despiece chico, cada uno con su
 * latencia, y aún así no encontraría nada. Un maestro de acero son unos
 * pocos miles de artículos: entra en un viaje y la comparación se hace acá.
 */
export async function maestroDeArticulos(
  odoo: ClienteOdoo,
  opciones: { almacenId?: number } = {},
): Promise<ProductoOdoo[]> {
  // El depósito viaja en el `context`: es lo que hace que `qty_available` y
  // `free_qty` vengan de ese depósito y no de la suma de todos.
  const contexto = opciones.almacenId ? { warehouse: opciones.almacenId } : undefined

  // `consu` entra además de `product` porque hay empresas que cargan los
  // consumibles —electrodos, discos, tornillería— sin llevarles stock, y de
  // todos modos aparecen en el despiece.
  return odoo.buscarTodo<ProductoOdoo>(
    'product.product',
    [['type', 'in', ['product', 'consu']]],
    CAMPOS,
    1000,
    contexto,
  )
}

/* ─── Cruzar nuestros perfiles contra el maestro ──────────────── */

export interface Coincidencia {
  /** El perfil como lo nombra el cálculo. */
  nuestro: string
  producto: ProductoOdoo
  /** Por dónde se encontró: pesa al revisarlo. */
  por: 'codigo' | 'nombre'
}

export interface Conciliacion {
  coincidencias: Coincidencia[]
  /** Perfiles del cálculo que no están en el maestro de Odoo. */
  faltantes: string[]
  /** Perfiles con más de un candidato: los decide una persona. */
  ambiguos: Array<{ nuestro: string; candidatos: ProductoOdoo[] }>
}

/**
 * Busca en el maestro de Odoo los perfiles que el cálculo eligió.
 *
 * Primero por la referencia interna, que es la que usa el que compra; después
 * por el nombre normalizado. Lo que encuentra una sola coincidencia se
 * propone; lo que encuentra varias queda como ambiguo y lo resuelve una
 * persona; lo que no encuentra nada se informa.
 *
 * NO INVENTA NI CREA NADA. Es tentador que, cuando un perfil no está en el
 * maestro, el sistema lo dé de alta solo. No lo hace: un maestro de artículos
 * que se llena solo desde otro sistema termina con tres variantes del mismo
 * perfil, y cuando eso pasa el stock queda repartido entre las tres y ninguna
 * dice la verdad. Dar de alta un artículo es una decisión de quien compra.
 */
export function conciliar(nuestros: string[], maestro: ProductoOdoo[]): Conciliacion {
  const porCodigo = new Map<string, ProductoOdoo[]>()
  const porNombre = new Map<string, ProductoOdoo[]>()

  const agregar = (mapa: Map<string, ProductoOdoo[]>, clave: string, p: ProductoOdoo) => {
    if (!clave) return
    const lista = mapa.get(clave)
    if (lista) lista.push(p)
    else mapa.set(clave, [p])
  }

  for (const p of maestro) {
    if (p.default_code) agregar(porCodigo, normalizarPerfil(p.default_code), p)
    agregar(porNombre, normalizarPerfil(p.name), p)
  }

  const coincidencias: Coincidencia[] = []
  const faltantes: string[] = []
  const ambiguos: Conciliacion['ambiguos'] = []

  for (const nuestro of [...new Set(nuestros)]) {
    const clave = normalizarPerfil(nuestro)
    if (!clave) { faltantes.push(nuestro); continue }

    const porCod = porCodigo.get(clave) ?? []
    const porNom = porNombre.get(clave) ?? []
    const por: Coincidencia['por'] = porCod.length ? 'codigo' : 'nombre'
    const candidatos = porCod.length ? porCod : porNom

    if (candidatos.length === 1) coincidencias.push({ nuestro, producto: candidatos[0], por })
    else if (candidatos.length > 1) ambiguos.push({ nuestro, candidatos })
    else faltantes.push(nuestro)
  }

  return { coincidencias, faltantes, ambiguos }
}

/* ─── Stock ───────────────────────────────────────────────────── */

export interface Disponibilidad {
  nuestro: string
  productoId: number
  codigo: string
  nombre: string
  unidad: string
  /** Lo que hay físicamente. */
  existencia: number
  /** Lo que hay y no está prometido a otra orden: esto es lo que se usa. */
  disponible: number
}

/**
 * Cuánto hay disponible de cada perfil que el cálculo pidió.
 *
 * Un solo viaje a Odoo: trae el maestro con las cantidades y cruza acá.
 * Devuelve también lo que no encontró, porque un renglón sin correspondencia
 * no es un renglón con stock cero: es un renglón del que no se sabe nada, y
 * la diferencia cambia qué hay que hacer.
 */
export async function disponibilidadDe(
  odoo: ClienteOdoo,
  perfiles: string[],
  opciones: { almacenId?: number } = {},
): Promise<{ disponibilidad: Disponibilidad[]; faltantes: string[]; ambiguos: Conciliacion['ambiguos'] }> {
  const maestro = await maestroDeArticulos(odoo, opciones)
  const { coincidencias, faltantes, ambiguos } = conciliar(perfiles, maestro)

  return {
    disponibilidad: coincidencias.map(({ nuestro, producto }) => ({
      nuestro,
      productoId: producto.id,
      codigo: producto.default_code || '',
      nombre: producto.name,
      unidad: producto.uom_id ? producto.uom_id[1] : '',
      existencia: producto.qty_available ?? 0,
      disponible: producto.free_qty ?? 0,
    })),
    faltantes,
    ambiguos,
  }
}

/* ─── Referencias externas ────────────────────────────────────── */

/**
 * El id del registro de Odoo que corresponde a una referencia externa
 * nuestra, o null si todavía no existe.
 *
 * Es la consulta que convierte una escritura en idempotente: antes de crear,
 * se pregunta si ya está.
 */
export async function idDeReferencia(odoo: ClienteOdoo, referencia: string): Promise<number | null> {
  const { modulo, nombre } = partirReferencia(referencia)
  const filas = await odoo.buscarLeer<{ res_id: number }>(
    'ir.model.data',
    [['module', '=', modulo], ['name', '=', nombre]],
    ['res_id'],
    { limit: 1 },
  )
  return filas.length ? filas[0].res_id : null
}
