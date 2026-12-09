// Escribir en Odoo sin duplicar nada, aunque se corte la red en el peor momento.
//
// EL PROBLEMA. `create` no es idempotente: dos llamadas crean dos registros.
// Y la sincronización se dispara en cada hito de la venta, se reintenta a mano
// cuando el ERP estuvo caído, y puede correr dos veces si alguien aprieta dos
// veces. Sin una defensa, el resultado son dos contratos para la misma obra y
// dos órdenes de fabricación que consumen el doble de acero.
//
// LA DEFENSA, EN DOS CAPAS. Odoo guarda referencias externas en
// `ir.model.data`: un nombre nuestro —`cotizador.contrato_a1b2...`— apuntando
// a un registro suyo. Antes de crear se pregunta si ya existe. Eso resuelve el
// caso normal.
//
// Pero deja una grieta, y es la que importa: entre el `create` del registro y
// el `create` de la referencia hay dos llamadas. Si se cae la red en el medio,
// Odoo queda con el registro y sin la referencia. La próxima corrida pregunta,
// no encuentra nada, y crea el segundo. El huérfano es justamente el caso que
// la referencia externa venía a evitar.
//
// Por eso la segunda capa: cada cosa que creamos lleva además una LLAVE
// NATURAL en un campo propio de Odoo —el número del contrato en
// `client_order_ref`, el código del proyecto en `default_code`—. Cuando la
// referencia no está, se busca por esa llave; si aparece un registro, se lo
// ADOPTA: se le escribe la referencia que le faltaba y se sigue. La corrida
// siguiente a un corte no duplica: repara.
//
// Es la razón de que la llave natural no sea opcional en este archivo. Un
// modelo sin llave natural se puede duplicar, y hacerlo obligatorio en el tipo
// es la única manera de que nadie agregue el próximo modelo sin pensarlo.

import { idDeReferencia } from './catalogo'
import type { ClienteOdoo } from './cliente'
import { partirReferencia } from './mapeo'

/** Qué pasó con un registro: sirve para explicar una corrida y para probarla. */
export type Accion = 'creado' | 'actualizado' | 'adoptado' | 'sin_cambios'

export interface Escrito {
  modelo: string
  id: number
  accion: Accion
}

export interface Pedido {
  modelo: string
  /** La referencia externa, armada con `referenciaExterna()`. */
  referencia: string
  /**
   * Con qué se reconoce el registro en Odoo si la referencia se perdió.
   * Tiene que dar como máximo un registro: es una llave, no un filtro.
   */
  llaveNatural: unknown[]
  /** Lo que se escribe al crear. */
  valores: Record<string, unknown>
  /**
   * Lo que se vuelve a escribir cuando el registro ya existía. Por defecto
   * nada: la mayoría de los registros se crean una vez y después los edita
   * gente en Odoo, y pisarlos en cada corrida borraría ese trabajo. Hay que
   * nombrar explícitamente los campos de los que el cotizador es dueño.
   */
  actualizables?: string[]
}

/**
 * Deja el registro en Odoo y devuelve su id, creándolo sólo si hace falta.
 *
 * Nunca escribe dos veces lo mismo, y cuando encuentra un registro huérfano
 * —creado por una corrida que se cortó— le pone la referencia que le faltaba
 * en lugar de crear otro.
 */
export async function asegurar(odoo: ClienteOdoo, pedido: Pedido): Promise<Escrito> {
  const { modelo, referencia, llaveNatural, valores, actualizables } = pedido

  if (llaveNatural.length === 0) {
    throw new Error(`asegurar(${modelo}) sin llave natural: no hay con qué reconocerlo si se corta`)
  }

  const existente = await idDeReferencia(odoo, referencia)
  if (existente !== null) {
    const accion = await actualizar(odoo, modelo, existente, valores, actualizables)
    return { modelo, id: existente, accion }
  }

  // Sin referencia: puede ser que nunca se creó, o que se creó y la referencia
  // no llegó a escribirse. Lo decide la llave natural.
  const huerfanos = await odoo.buscarLeer<{ id: number }>(modelo, llaveNatural, ['id'], { limit: 2 })
  if (huerfanos.length > 1) {
    // Dos registros con la misma llave natural: ya hay un duplicado, y elegir
    // uno al azar lo consolidaría. Lo resuelve una persona en Odoo.
    throw new Error(
      `En Odoo hay ${huerfanos.length} registros de ${modelo} con la misma llave `
      + `(${JSON.stringify(llaveNatural)}). Hay que unificarlos antes de sincronizar.`,
    )
  }
  if (huerfanos.length === 1) {
    await registrarReferencia(odoo, modelo, huerfanos[0].id, referencia)
    await actualizar(odoo, modelo, huerfanos[0].id, valores, actualizables)
    // Se informa 'adoptado' aunque además se hayan refrescado campos: lo que
    // hay que poder ver en la bitácora es que había un huérfano, porque eso
    // significa que una corrida anterior se cortó por la mitad.
    return { modelo, id: huerfanos[0].id, accion: 'adoptado' }
  }

  const id = await odoo.crear(modelo, valores)
  await registrarReferencia(odoo, modelo, id, referencia)
  return { modelo, id, accion: 'creado' }
}

async function actualizar(
  odoo: ClienteOdoo,
  modelo: string,
  id: number,
  valores: Record<string, unknown>,
  actualizables?: string[],
): Promise<Accion> {
  if (!actualizables?.length) return 'sin_cambios'

  const cambios: Record<string, unknown> = {}
  for (const campo of actualizables) {
    if (campo in valores) cambios[campo] = valores[campo]
  }
  if (Object.keys(cambios).length === 0) return 'sin_cambios'

  await odoo.escribir(modelo, [id], cambios)
  return 'actualizado'
}

/**
 * Le pone a un registro de Odoo la referencia externa con la que lo vamos a
 * reconocer de acá en adelante.
 *
 * `noupdate` en verdadero es lo que evita que una actualización de módulos de
 * Odoo —que reescribe los registros con referencia externa a su estado de
 * origen— pise un contrato o una orden nuestra. Los datos de una venta no son
 * datos de demostración.
 */
export async function registrarReferencia(
  odoo: ClienteOdoo, modelo: string, id: number, referencia: string,
): Promise<void> {
  const { modulo, nombre } = partirReferencia(referencia)
  await odoo.crear('ir.model.data', {
    module: modulo,
    name: nombre,
    model: modelo,
    res_id: id,
    noupdate: true,
  })
}

/* ─── Diferencias entre versiones de Odoo ─────────────────────── */

// Entre 17, 18 y 19 cambiaron de nombre campos que esta integración usa:
// `type='product'` se partió en `type='consu'` más `is_storable`, y
// `date_planned_start` de la orden de fabricación pasó a `date_start`. Escribir
// el nombre viejo en una versión nueva no da un error claro: da un error de
// campo inexistente, que parece un error de permisos.
//
// Entonces se pregunta. Una vez por modelo y por proceso: `fields_get` de un
// modelo es una respuesta grande y no cambia mientras el servidor esté
// levantado.

const camposPorModelo = new Map<string, Promise<Set<string>>>()

export function olvidarCamposCacheados(): void {
  camposPorModelo.clear()
}

export async function camposDe(odoo: ClienteOdoo, modelo: string): Promise<Set<string>> {
  let pendiente = camposPorModelo.get(modelo)
  if (!pendiente) {
    pendiente = odoo
      .llamar<Record<string, unknown>>(modelo, 'fields_get', [[], ['type']])
      .then((campos) => new Set(Object.keys(campos)))
    // Una respuesta se cachea; un fallo NO. Si `fields_get` falló porque Odoo
    // estaba reiniciando, dejar el rechazo en el caché haría fallar todas las
    // sincronizaciones de este proceso hasta que alguien reinicie el
    // cotizador: un problema de diez segundos convertido en permanente.
    pendiente.catch(() => camposPorModelo.delete(modelo))
    camposPorModelo.set(modelo, pendiente)
  }
  return pendiente
}

/** Verdadero si el modelo tiene ese campo en esta instalación de Odoo. */
export async function tieneCampo(
  odoo: ClienteOdoo, modelo: string, campo: string,
): Promise<boolean> {
  return (await camposDe(odoo, modelo)).has(campo)
}

/**
 * Deja en el diccionario sólo los campos que el modelo realmente tiene.
 *
 * Es lo que permite escribir un solo juego de valores para las tres versiones:
 * los campos que no existen se caen solos en lugar de hacer fallar la llamada
 * entera. Devuelve también los que descartó, porque un campo que desaparece en
 * silencio es un dato que el usuario cree que cargó.
 */
export async function soloCamposQueExisten(
  odoo: ClienteOdoo, modelo: string, valores: Record<string, unknown>,
): Promise<{ valores: Record<string, unknown>; descartados: string[] }> {
  const campos = await camposDe(odoo, modelo)
  const salida: Record<string, unknown> = {}
  const descartados: string[] = []
  for (const [k, v] of Object.entries(valores)) {
    if (campos.has(k)) salida[k] = v
    else descartados.push(k)
  }
  return { valores: salida, descartados }
}
