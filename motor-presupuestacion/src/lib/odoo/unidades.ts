// Pasar una cantidad del despiece a la unidad en la que Odoo lleva ese artículo.
//
// POR QUÉ NO SE PUEDE MANDAR EL NÚMERO Y LISTO. El cálculo dice "24 columnas
// W310x38.7, largo 8,00 m". Odoo lleva ese perfil en kilos, porque así se lo
// compra y así se lo valoriza. Mandar 24 a un artículo que se mide en kilos no
// da ningún error: deja una lista de materiales que pide 24 kg de acero donde
// hacían falta 7.430, y el faltante aparece el día que el taller va a cortar.
//
// La conversión se puede hacer porque el despiece guarda el largo de cada
// pieza y su peso por metro. Lo que NO se puede es adivinar: si la unidad de
// Odoo no tiene relación con la nuestra y no hay con qué convertir, el renglón
// se deja afuera y se informa. Una lista de materiales incompleta y declarada
// es un problema de media hora; una completa con un número mal es un camión
// de acero equivocado.

/** Las familias de unidades que aparecen en un despiece de estructura. */
export type Familia = 'unidad' | 'peso' | 'longitud' | 'area' | 'desconocida'

const SINONIMOS: Array<{ familia: Familia; nombres: string[] }> = [
  { familia: 'unidad', nombres: ['u', 'un', 'uni', 'unid', 'unidad', 'unidades', 'units', 'unit', 'pza', 'pz', 'pieza', 'piezas', 'barra', 'barras', 'c/u', 'ea', 'each'] },
  { familia: 'peso', nombres: ['kg', 'kgs', 'kgr', 'kilo', 'kilos', 'kilogramo', 'kilogramos', 'tn', 't', 'ton', 'tonelada', 'toneladas'] },
  { familia: 'longitud', nombres: ['m', 'ml', 'mt', 'mts', 'metro', 'metros', 'metrolineal', 'metroslineales'] },
  { familia: 'area', nombres: ['m2', 'm²', 'metrocuadrado', 'metroscuadrados'] },
]

function normalizar(unidad: string): string {
  return (unidad ?? '').toLowerCase().trim()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[\s.()]/g, '')
}

/** A qué familia pertenece el nombre de una unidad, de cualquiera de los dos lados. */
export function familiaDe(unidad: string): Familia {
  const n = normalizar(unidad)
  if (!n) return 'desconocida'
  for (const { familia, nombres } of SINONIMOS) {
    if (nombres.includes(n)) return familia
  }
  // "m²" y "m2" ya están arriba; acá quedan los casos escritos raro.
  if (/^kg/.test(n)) return 'peso'
  if (/^m2|^mts2/.test(n)) return 'area'
  return 'desconocida'
}

/** Las toneladas son mil kilos: dentro de la familia peso todavía hay factor. */
function factorAKilos(unidad: string): number {
  const n = normalizar(unidad)
  return ['tn', 't', 'ton', 'tonelada', 'toneladas'].includes(n) ? 1000 : 1
}

export interface LineaAConvertir {
  cantidad: number
  unidad: string
  /** Largo de cada pieza, en milímetros. 0 si no se conoce. */
  largoMm: number
  /** Peso de cada pieza entera, en kilos. 0 si no se conoce. */
  pesoUnitarioKg: number
}

export type Conversion =
  | { ok: true; cantidad: number; nota: string }
  | { ok: false; motivo: string }

/**
 * La cantidad de la línea, expresada en la unidad con la que Odoo lleva el
 * artículo.
 *
 * Las conversiones que hace, y de dónde sale cada una:
 *
 * - **Misma familia**: el número pasa igual (salvo toneladas, que son mil kilos).
 * - **Piezas → kilos**: por el peso unitario que guardó el despiece. Es el
 *   caso frecuente, porque el acero se calcula en piezas y se compra en kilos.
 * - **Piezas → metros**: por el largo de cada pieza.
 * - **Metros → kilos** y **kilos → metros**: por el peso por metro, que sale
 *   de dividir el peso de la pieza por su largo.
 *
 * Lo que no hace nunca es inventar un factor. Si falta el peso o el largo
 * —porque el renglón no vino del cálculo— devuelve el motivo y el renglón
 * queda afuera de la lista de materiales, informado.
 */
export function convertirCantidad(linea: LineaAConvertir, unidadOdoo: string): Conversion {
  const nuestra = familiaDe(linea.unidad)
  const suya = familiaDe(unidadOdoo)

  if (suya === 'desconocida') {
    return {
      ok: false,
      motivo: `Odoo lleva el artículo en "${unidadOdoo}", que no sé a qué equivale`,
    }
  }
  if (nuestra === 'desconocida') {
    return {
      ok: false,
      motivo: `el despiece trae la unidad "${linea.unidad}", que no sé a qué equivale`,
    }
  }

  const cantidad = Number(linea.cantidad) || 0
  const pesoPieza = Number(linea.pesoUnitarioKg) || 0
  const largoM = (Number(linea.largoMm) || 0) / 1000

  if (nuestra === suya) {
    const factor = factorAKilos(linea.unidad) / factorAKilos(unidadOdoo)
    return { ok: true, cantidad: cantidad * factor, nota: '' }
  }

  if (nuestra === 'unidad' && suya === 'peso') {
    if (pesoPieza <= 0) return { ok: false, motivo: 'Odoo lo lleva en kilos y el renglón no trae peso' }
    const kg = cantidad * pesoPieza
    return {
      ok: true,
      cantidad: kg / factorAKilos(unidadOdoo),
      nota: `${cantidad} piezas × ${pesoPieza.toFixed(2)} kg`,
    }
  }

  if (nuestra === 'unidad' && suya === 'longitud') {
    if (largoM <= 0) return { ok: false, motivo: 'Odoo lo lleva en metros y el renglón no trae largo' }
    return {
      ok: true,
      cantidad: cantidad * largoM,
      nota: `${cantidad} piezas × ${largoM.toFixed(2)} m`,
    }
  }

  if (nuestra === 'longitud' && suya === 'peso') {
    if (pesoPieza <= 0 || largoM <= 0) {
      return { ok: false, motivo: 'Odoo lo lleva en kilos y no se puede saber el peso por metro' }
    }
    const porMetro = pesoPieza / largoM
    return {
      ok: true,
      cantidad: (cantidad * porMetro) / factorAKilos(unidadOdoo),
      nota: `${cantidad} m × ${porMetro.toFixed(2)} kg/m`,
    }
  }

  if (nuestra === 'peso' && suya === 'longitud') {
    if (pesoPieza <= 0 || largoM <= 0) {
      return { ok: false, motivo: 'Odoo lo lleva en metros y no se puede saber el peso por metro' }
    }
    const porMetro = pesoPieza / largoM
    const kg = cantidad * factorAKilos(linea.unidad)
    return { ok: true, cantidad: kg / porMetro, nota: `${kg} kg ÷ ${porMetro.toFixed(2)} kg/m` }
  }

  return {
    ok: false,
    motivo: `el despiece lo trae en "${linea.unidad}" y Odoo en "${unidadOdoo}", `
      + 'y no hay con qué convertir una en la otra',
  }
}
