// Las secciones de acero con las que se dimensiona.
//
// Los valores estáticos salen de las tablas publicadas por Acindar y Ternium
// —área, momentos de inercia, módulos resistentes y radios de giro— y entran
// acá tal como están, extraídos y validados por
// scripts/catalogos/extraer-secciones.mjs. No hay ningún número estimado.
//
// Lo que sí se calcula acá son las tres propiedades que las tablas no
// publican y que el pandeo lateral torsional necesita: el módulo plástico Z,
// la constante de torsión J y la constante de alabeo Cw. Salen de la
// geometría de la sección con las fórmulas de pared delgada, que para un
// perfil doble T son exactas salvo el redondeo del encuentro entre ala y
// alma; despreciarlo da J y Z algo menores que los reales, o sea del lado
// seguro.
//
// UNIDADES. Hacia adentro todo es N y mm: las tensiones quedan en MPa, los
// momentos en N·mm. Las tablas vienen en cm y kgf, y la conversión se hace
// una sola vez, acá.

import catalogo from '../../../datos/catalogos/secciones-acero.json'

/** Módulo de elasticidad del acero, MPa. */
export const E = 200000
/** Módulo de elasticidad transversal del acero, MPa. */
export const G = 77200

/* ─── Aceros ──────────────────────────────────────────────────────
 *
 * Los grados que figuran en los catálogos de los proveedores. El F-24 es el
 * que Acindar declara para sus laminados; los conformados de Ternium se
 * fabrican en chapa ZAR, y el grado se elige al comprar, así que es un dato
 * que la oficina técnica tiene que confirmar y no algo que se pueda suponer.
 */
export interface Acero {
  nombre: string
  /** Tensión de fluencia, MPa. */
  fy: number
  /** Tensión de rotura, MPa. */
  fu: number
  norma: string
}

export const ACEROS: Record<string, Acero> = {
  'F-24': { nombre: 'F-24', fy: 235, fu: 370, norma: 'IRAM-IAS U500-503' },
  'F-26': { nombre: 'F-26', fy: 255, fu: 410, norma: 'IRAM-IAS U500-503' },
  'F-36': { nombre: 'F-36', fy: 355, fu: 510, norma: 'IRAM-IAS U500-503' },
  'ZAR-230': { nombre: 'ZAR-230', fy: 230, fu: 310, norma: 'IRAM-IAS U500-205' },
  'ZAR-280': { nombre: 'ZAR-280', fy: 280, fu: 360, norma: 'IRAM-IAS U500-205' },
  'ZAR-340': { nombre: 'ZAR-340', fy: 340, fu: 410, norma: 'IRAM-IAS U500-205' },
}

/** El acero que el catálogo declara para cada familia, como punto de partida. */
export function aceroPorDefecto(familia: string): Acero {
  if (/^Perfil [CU]$/.test(familia)) return ACEROS['ZAR-280']
  return ACEROS['F-24']
}

/* ─── La sección como la publica el catálogo ──────────────────── */

export interface SeccionCatalogo {
  familia: string
  nombre: string
  designacion: string
  proveedor: string
  alturaMm: number
  anchoAlaMm: number
  espesorAlmaMm?: number
  espesorAlaMm?: number
  espesorMm?: number
  pestanaMm?: number | null
  areaCm2: number
  kgM: number
  ixCm4: number
  iyCm4: number
  wxCm3: number
  wyCm3: number
  rxCm: number
  ryCm: number
  diametroMm?: number
}

export type TipoSeccion = 'doble_t' | 'canal_laminado' | 'canal_conformado' | 'tubo' | 'angulo' | 'barra'

export function tipoDe(familia: string): TipoSeccion {
  if (/^(IPN|IPE|IPB|IPBl|Perfil W)/.test(familia)) return 'doble_t'
  if (familia === 'UPN') return 'canal_laminado'
  if (/^Perfil [CU]$/.test(familia)) return 'canal_conformado'
  if (/^Tubo/.test(familia)) return 'tubo'
  if (/^[ÁA]ngulo/.test(familia)) return 'angulo'
  return 'barra'
}

/* ─── La sección como la usa el cálculo ───────────────────────── */

export interface Seccion {
  familia: string
  nombre: string
  designacion: string
  proveedor: string
  tipo: TipoSeccion
  /** Peso por metro, kg/m. */
  kgM: number
  /** Altura total, mm. */
  d: number
  /** Ancho del ala, mm. */
  bf: number
  /** Espesor del alma, mm. */
  tw: number
  /** Espesor del ala, mm. */
  tf: number
  /** Área bruta, mm². */
  a: number
  /** Momento de inercia respecto del eje fuerte, mm⁴. */
  ix: number
  /** Momento de inercia respecto del eje débil, mm⁴. */
  iy: number
  /** Módulo resistente elástico, eje fuerte, mm³. */
  sx: number
  /** Módulo resistente elástico, eje débil, mm³. */
  sy: number
  /** Módulo resistente plástico, eje fuerte, mm³. */
  zx: number
  /** Radio de giro, eje fuerte, mm. */
  rx: number
  /** Radio de giro, eje débil, mm. */
  ry: number
  /** Constante de torsión de Saint-Venant, mm⁴. */
  j: number
  /** Constante de alabeo, mm⁶. */
  cw: number
  /** Distancia entre los centros de las alas, mm. */
  h0: number
  /** Área del alma a efectos de corte, mm². */
  aw: number
}

/**
 * Las tres propiedades que las tablas no publican.
 *
 * Para el doble T las fórmulas de pared delgada son las de manual. Para el
 * canal —laminado o conformado— el alabeo depende de la posición del centro
 * de corte y la expresión completa es larga; se usa la aproximación de pared
 * delgada del canal, que es la que usan las tablas de la AISI, y el error
 * queda del lado de un Cw menor, o sea de una resistencia al pandeo lateral
 * menor que la real.
 */
function propiedadesTorsionales(
  tipo: TipoSeccion,
  d: number, bf: number, tw: number, tf: number,
  iy: number, pestana: number,
): { j: number; cw: number; zx: number; h0: number } {
  const h0 = d - tf

  if (tipo === 'doble_t') {
    return {
      j: (2 * bf * tf ** 3 + (d - 2 * tf) * tw ** 3) / 3,
      cw: (iy * h0 ** 2) / 4,
      zx: bf * tf * (d - tf) + (tw * (d - 2 * tf) ** 2) / 4,
      h0,
    }
  }

  if (tipo === 'tubo') {
    // Un tubo cerrado tiene rigidez torsional de sección cerrada y el alabeo
    // es despreciable: con Cw = 0 el pandeo lateral torsional queda regido
    // por el término de torsión, que es como se verifica un tubo.
    const a = d - tw
    const b = bf - tw
    return {
      j: (2 * tw * a ** 2 * b ** 2) / (a + b),
      cw: 0,
      zx: (bf * d ** 2) / 4 - ((bf - 2 * tw) * (d - 2 * tw) ** 2) / 4,
      h0: d - tw,
    }
  }

  if (tipo === 'angulo') {
    // Dos chapas de ancho b y espesor t: la torsión es la de pared delgada
    // abierta y el alabeo de un ángulo de alas iguales es despreciable.
    // El módulo plástico se completa en `convertir`, donde ya se conoce el
    // módulo elástico que publica la tabla.
    return { j: (2 * bf * tf ** 3) / 3, cw: 0, zx: 0, h0: bf }
  }

  if (tipo === 'barra') {
    const r = d / 2
    return { j: (Math.PI * r ** 4) / 2, cw: 0, zx: (4 / 3) * r ** 3, h0: d }
  }

  // Canal, laminado o conformado. La línea media desarrollada es el alma más
  // las dos alas más las dos pestañas, si las tiene.
  const t = tipo === 'canal_conformado' ? tw : (tw + tf) / 2
  const largoMedio = (d - t) + 2 * (bf - t / 2) + 2 * Math.max(0, pestana - t / 2)
  return {
    j: (largoMedio * t ** 3) / 3,
    cw: (iy * h0 ** 2) / 4,
    // Para el canal flexionado respecto del eje fuerte el módulo plástico se
    // aproxima como el del doble T de la misma altura con una sola alma.
    zx: bf * t * (d - t) + (t * (d - 2 * t) ** 2) / 4,
    h0,
  }
}

function convertir(c: SeccionCatalogo): Seccion {
  const tipo = tipoDe(c.familia)
  const d = c.alturaMm
  const bf = c.anchoAlaMm
  const tw = c.espesorAlmaMm ?? c.espesorMm ?? 0
  const tf = c.espesorAlaMm ?? c.espesorMm ?? 0
  const iy = c.iyCm4 * 1e4
  const { j, cw, zx, h0 } = propiedadesTorsionales(tipo, d, bf, tw, tf, iy, c.pestanaMm ?? 0)

  return {
    familia: c.familia,
    nombre: c.nombre,
    designacion: c.designacion,
    proveedor: c.proveedor,
    tipo,
    kgM: c.kgM,
    d, bf, tw, tf,
    a: c.areaCm2 * 100,
    ix: c.ixCm4 * 1e4,
    iy,
    sx: c.wxCm3 * 1e3,
    sy: c.wyCm3 * 1e3,
    // Para el ángulo, el factor de forma de una sección con el eje neutro
    // cerca del baricentro ronda 1,5; para las demás sale de la geometría.
    zx: zx || 1.5 * c.wxCm3 * 1e3,
    rx: c.rxCm * 10,
    ry: c.ryCm * 10,
    j, cw, h0,
    // El corte lo toma el alma. En el tubo trabajan las dos paredes
    // verticales; en la barra redonda, la mitad de la sección.
    aw: tipo === 'tubo' ? 2 * d * tw
      : tipo === 'barra' ? (c.areaCm2 * 100) / 2
      : tipo === 'angulo' ? d * tw
      : d * tw,
  }
}

/* ─── El catálogo cargado ─────────────────────────────────────── */

const TODAS: Seccion[] = (catalogo.secciones as SeccionCatalogo[]).map(convertir)

export function secciones(): Seccion[] {
  return TODAS
}

export function familias(): string[] {
  return [...new Set(TODAS.map((s) => s.familia))].sort()
}

/**
 * Las secciones de una o varias familias, de la más liviana a la más pesada.
 *
 * El orden es por peso y no por altura a propósito: dimensionar es buscar la
 * más liviana que verifica, y recorrer la lista en orden de peso hace que la
 * primera que pasa sea la respuesta.
 */
export function candidatas(familias: string[]): Seccion[] {
  const set = new Set(familias)
  return TODAS.filter((s) => set.has(s.familia)).sort((a, b) => a.kgM - b.kgM)
}

export function buscar(nombre: string): Seccion | undefined {
  const n = nombre.trim().toLowerCase()
  return TODAS.find((s) => s.nombre.toLowerCase() === n)
    ?? TODAS.find((s) => s.designacion.toLowerCase() === n)
    ?? TODAS.find((s) => s.nombre.toLowerCase().replace(/[\s,]/g, '') === n.replace(/[\s,]/g, ''))
}
