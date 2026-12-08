// El diccionario entre el cotizador y Odoo.
//
// PARA QUÉ EXISTE ESTE ARCHIVO. Los dos sistemas hablan del mismo negocio con
// palabras distintas. Lo que acá es un "despiece" allá es una "lista de
// materiales"; lo que acá es una "orden de producción" allá es una
// `mrp.production`; lo que acá es un "perfil W690x125" allá es un producto con
// un código del maestro. Sin un diccionario escrito en un solo lugar, cada
// punto de contacto inventa su propia traducción, las traducciones se
// contradicen, y seis meses después nadie puede decir si el stock que muestra
// una pantalla es el de Odoo o el que quedó guardado de la última vez.
//
// Y HAY ALGO MÁS IMPORTANTE QUE LA TRADUCCIÓN: QUIÉN MANDA. Para cada dato
// hay un sistema que es el dueño y otro que lo mira. El stock lo manda Odoo,
// siempre, aunque nuestra pantalla lo muestre. El cálculo estructural lo
// manda el cotizador, siempre, aunque Odoo guarde la lista de materiales que
// salió de él. Un dato con dos dueños no es un dato: son dos datos que van a
// diferir, y el día que difieren nadie sabe cuál creer.
//
// Por eso el mapa está declarado como dato y no escrito en comentarios: se
// puede recorrer, se puede imprimir y se puede verificar contra la instancia
// real de Odoo (ver scripts/odoo-probar.ts).

/** Quién es el dueño de un dato: el que lo decide, no el que lo muestra. */
export type Dueno =
  /** Odoo manda. El cotizador lo lee y nunca lo guarda por su cuenta. */
  | 'odoo'
  /** El cotizador manda. Odoo lo recibe y lo registra. */
  | 'plataforma'
  /** Cada uno manda sobre una parte. Siempre hay que decir cuál. */
  | 'repartido'

export interface Correspondencia {
  /** Cómo se llama acá. */
  nuestro: string
  /** El modelo de Odoo, o null si Odoo no tiene nada equivalente. */
  modelo: string | null
  dueno: Dueno
  /** Qué hace falta saber para no equivocarse con este. */
  nota: string
}

/**
 * El mapa completo, en orden del proceso: de la consulta del cliente a la
 * entrega en obra.
 */
export const MAPA: Correspondencia[] = [
  {
    nuestro: 'Cliente',
    modelo: 'res.partner',
    dueno: 'odoo',
    nota: 'Odoo es el padrón: es donde está el CUIT con el que se factura. '
      + 'El cotizador crea el contacto la primera vez y después lo lee.',
  },
  {
    nuestro: 'Proyecto / consulta',
    modelo: 'crm.lead',
    dueno: 'plataforma',
    nota: 'Nace en el cotizador público. Se refleja en Odoo para que el '
      + 'embudo comercial esté completo, pero el proyecto vive acá.',
  },
  {
    nuestro: 'Presupuesto Base 0',
    modelo: 'sale.order + sale.order.line',
    dueno: 'plataforma',
    nota: 'Los ratios, los márgenes y el costeo son del cotizador. A Odoo va '
      + 'el resultado, no la fórmula.',
  },
  {
    nuestro: 'Contrato de obra',
    modelo: 'sale.order (confirmada)',
    dueno: 'plataforma',
    nota: 'El PDF con el formato R-01 lo emite el cotizador. Confirmar el '
      + 'pedido en Odoo es lo que habilita producción y facturación.',
  },
  {
    nuestro: 'Tramos de pago',
    modelo: 'account.move (uno por hito)',
    dueno: 'repartido',
    nota: 'El cotizador define los porcentajes y los hitos; Odoo emite cada '
      + 'factura cuando el hito se cumple. Hoy los tramos son texto en un '
      + 'contrato: en Odoo son comprobantes.',
  },
  {
    nuestro: 'Catálogo de perfiles y secciones',
    modelo: 'product.template / product.product',
    dueno: 'odoo',
    nota: 'El maestro es de Odoo porque es lo que se compra y lo que se '
      + 'valoriza. El cotizador aporta los valores estáticos de cada sección, '
      + 'que Odoo no tiene ni necesita.',
  },
  {
    nuestro: 'Cálculo estructural y memoria',
    modelo: null,
    dueno: 'plataforma',
    nota: 'Odoo no tiene dónde guardar esto, y está bien que no lo tenga. '
      + 'La memoria firmada se adjunta al pedido como documento.',
  },
  {
    nuestro: 'Despiece calculado',
    modelo: 'mrp.bom + mrp.bom.line',
    dueno: 'plataforma',
    nota: 'Lo genera el cálculo. Odoo lo guarda como lista de materiales y a '
      + 'partir de ahí mueve stock y dispara compras.',
  },
  {
    nuestro: 'Orden de producción',
    modelo: 'mrp.production',
    dueno: 'odoo',
    nota: 'Odoo consume materiales y registra avance. El circuito por '
      + 'sectores del cotizador la refleja, no la duplica.',
  },
  {
    nuestro: 'Verificación de stock',
    modelo: 'stock.quant (free_qty)',
    dueno: 'odoo',
    nota: 'Deja de tipearse a mano. Y se mira la cantidad LIBRE, no la '
      + 'existencia: el acero ya reservado para otra obra está en el depósito '
      + 'pero no se puede usar.',
  },
  {
    nuestro: 'Pedido de faltantes',
    modelo: 'purchase.order',
    dueno: 'odoo',
    nota: 'Con proveedor, precio e impuestos. El PDF que hoy genera el '
      + 'cotizador pasa a ser el de Odoo.',
  },
  {
    nuestro: 'Ingreso de materiales',
    modelo: 'stock.picking (entrante)',
    dueno: 'odoo',
    nota: 'Validar la recepción en Odoo es lo que mueve el stock. Anotarlo '
      + 'sólo en el cotizador deja el depósito desactualizado.',
  },
  {
    nuestro: 'Partes de fabricación',
    modelo: 'mrp.workorder',
    dueno: 'repartido',
    nota: 'Odoo lleva tiempos y centros de trabajo; el cotizador lleva las '
      + 'partes de la nave, que son unidades de despacho y no de taller.',
  },
  {
    nuestro: 'Despacho a obra',
    modelo: 'stock.picking (saliente)',
    dueno: 'odoo',
    nota: 'El remito es el documento de Odoo. El control de llegada a obra '
      + '—quién recibió y cómo— se queda en el cotizador: Odoo no lo pide.',
  },
  {
    nuestro: 'Bitácora del circuito',
    modelo: 'mail.message',
    dueno: 'plataforma',
    nota: 'La trazabilidad por sector es más fina que el historial de Odoo y '
      + 'se queda acá.',
  },
  {
    nuestro: 'Obras de referencia',
    modelo: null,
    dueno: 'plataforma',
    nota: 'Sirven para contrastar lo calculado contra lo que la empresa ya '
      + 'construyó. No tiene equivalente en un ERP.',
  },
]

/** El mapa agrupado por dueño, que es como conviene leerlo. */
export function porDueno(): Record<Dueno, Correspondencia[]> {
  return {
    odoo: MAPA.filter((m) => m.dueno === 'odoo'),
    plataforma: MAPA.filter((m) => m.dueno === 'plataforma'),
    repartido: MAPA.filter((m) => m.dueno === 'repartido'),
  }
}

/** Los modelos de Odoo que la integración necesita poder tocar. */
export function modelosUsados(): string[] {
  const modelos = new Set<string>()
  for (const m of MAPA) {
    if (!m.modelo) continue
    for (const parte of m.modelo.split(/[+/]/)) {
      const limpio = parte.trim().replace(/\s*\(.*\)$/, '')
      if (limpio) modelos.add(limpio)
    }
  }
  return [...modelos].sort()
}

/* ─── Referencias externas: que una escritura no se duplique ──── */

/**
 * El identificador externo con el que Odoo reconoce un registro nuestro.
 *
 * POR QUÉ HACE FALTA. Crear en Odoo no es idempotente: dos llamadas crean dos
 * registros. Si se corta la red justo después de que Odoo creó la orden de
 * compra pero antes de que nos llegue la respuesta, el reintento crea una
 * segunda. Con una referencia externa se pregunta primero "¿ya existe el
 * registro de ESTE proyecto?" y la duplicación se vuelve imposible.
 *
 * Odoo los guarda en `ir.model.data` y los muestra en la interfaz con el modo
 * desarrollador activo, así que además queda visible de dónde salió cada
 * registro: `cotizador.proyecto_a1b2...` dice solo que lo creó el cotizador.
 */
export const MODULO_REFERENCIA = 'cotizador'

export type TipoReferencia =
  | 'proyecto' | 'cliente' | 'contrato' | 'despiece'
  | 'orden_produccion' | 'orden_compra' | 'despacho' | 'calculo'

export function referenciaExterna(tipo: TipoReferencia, id: string): string {
  const bajado = id.trim().toLowerCase()
  // Tiene que quedar algo que distinga a este registro de otro. Un id de puros
  // separadores pasa el filtro de "no está vacío" pero se convierte en una
  // fila de guiones bajos, y entonces dos registros distintos comparten
  // referencia: el segundo pisa al primero sin que nadie se entere.
  if (!/[a-z0-9]/.test(bajado)) {
    throw new Error(`Referencia externa sin id utilizable para ${tipo}: "${id}"`)
  }
  // Odoo acepta letras, números y guiones bajos. Los UUID traen guiones
  // medios y hay que cambiarlos.
  return `${MODULO_REFERENCIA}.${tipo}_${bajado.replace(/[^a-z0-9]/g, '_')}`
}

/** Separa una referencia externa en el módulo y el nombre que usa Odoo. */
export function partirReferencia(referencia: string): { modulo: string; nombre: string } {
  const i = referencia.indexOf('.')
  if (i < 0) return { modulo: MODULO_REFERENCIA, nombre: referencia }
  return { modulo: referencia.slice(0, i), nombre: referencia.slice(i + 1) }
}

/* ─── Los perfiles y el maestro de artículos ──────────────────── */

/**
 * Normaliza el nombre de un perfil para poder compararlo con el maestro.
 *
 * El mismo perfil se escribe de maneras distintas según quién lo cargó:
 * "Perfil C 160x60x20 x 3.2 mm", "PERFIL C 160X60X20X3.2", "C160x60x20x3,2".
 * Comparar los textos crudos no encuentra nada. Acá se bajan a una forma
 * común: sin mayúsculas, sin acentos, sin espacios y con la coma decimal
 * pasada a punto.
 *
 * NO ES UN IDENTIFICADOR. Es una llave de búsqueda para proponer una
 * correspondencia que después alguien confirma. Dar por buena una
 * coincidencia de texto entre dos maestros es como ese error del maestro
 * donde un perfil llevaba el peso de otro: parece el mismo y no lo es.
 */
export function normalizarPerfil(nombre: string): string {
  return (nombre ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    // La coma decimal de "3,2" se vuelve punto; la x de separación se queda.
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\bmm\b/g, '')
    .replace(/\bperfil\b/g, '')
    .replace(/[^a-z0-9.x]/g, '')
}
