// El modelo 3D de la nave, pieza por pieza, tal como la dimensionó el cálculo.
//
// DE DÓNDE SALE. Del cálculo estructural, no de los datos técnicos. Hasta acá
// el IFC y el plano del presupuesto salían de `buildGeometria`, que pone los
// pórticos cada 6 m y saca la pendiente de la tipología, mientras el cálculo
// usa su propia separación y su propia pendiente. Cuando no coincidían, Tekla
// recibía 9 pórticos donde el ingeniero había verificado 11. Este modelo sale
// del mismo resultado que firma el ingeniero, así que no puede contradecirlo.
//
// LA LLAVE DE CADA PIEZA ES LO QUE MÁS IMPORTA. La columna del eje 3 del lado
// A se llama `COL-3-A` en la versión 1 del cálculo y en la versión 7. De esa
// llave sale el identificador del IFC, y es lo que le permite a Tekla
// reconocer que la pieza es la misma con otro perfil, en lugar de ver una
// nave borrada y otra creada: sin eso no hay revisión posible, y lo que
// oficina técnica agregó en Tekla —placas, uniones— queda colgado de piezas
// que ya no existen.
//
// CONVENCIÓN DE EJES, la de Tekla: números a lo largo (un eje por pórtico,
// del 1 al n) y letras a lo ancho (A en y = 0, B en y = luz). Coordenadas en
// milímetros, que es la unidad de Tekla y la de los perfiles:
//   X → a lo largo de la nave
//   Y → a lo ancho (la luz)
//   Z → hacia arriba
//
// LO QUE NO ESTÁ, PORQUE EL CÁLCULO NO LO RESUELVE: uniones, placas de base,
// anclajes y fundaciones. Las barras van eje a eje; las uniones las arma
// oficina técnica en Tekla con sus componentes, y también hay que verificarlas.

import catalogo from '../../../datos/catalogos/secciones-acero.json'
import type { Calculo, ElementoDimensionado } from '@/lib/calculo/estructura'
import type { Seccion } from '@/lib/calculo/secciones'

export interface Vec { x: number; y: number; z: number }

/** Las formas de sección que sabe describir un IFC. */
export type Forma = 'I' | 'C' | 'U' | 'L' | 'tubo' | 'barra'

export interface Perfil {
  /** Como lo nombra el cotizador: "W310x38.7", "Perfil C 180x70x20 x 2 mm". */
  nombre: string
  familia: string
  forma: Forma
  alturaMm: number
  anchoMm: number
  espesorAlmaMm: number
  espesorAlaMm: number
  /** La pestaña del perfil C conformado. 0 si no tiene. */
  pestanaMm: number
  /** Sólo para barras redondas. */
  diametroMm: number
  kgM: number
}

export interface Pieza {
  /** Llave estable entre versiones del cálculo. Ver arriba. */
  clave: string
  /** El rol del cálculo: "Columna de pórtico", "Correa de cubierta"… */
  rol: string
  subconjunto: string
  perfil: Perfil
  acero: string
  /** Extremos del eje de la pieza, mm. */
  a: Vec
  b: Vec
  /**
   * Hacia dónde apunta la altura de la sección (unitario). Es lo que orienta
   * el perfil: una columna con el alma en el plano del pórtico flexiona por
   * su eje fuerte; girada 90°, por el débil, y es otro cálculo.
   */
  canto: Vec
  largoMm: number
  /** Para leerla una persona: "Pórtico 3, lado A". */
  ubicacion: string
}

export interface ModeloEstructural {
  piezas: Pieza[]
  /** Los ejes, para poder dibujar la grilla. mm. */
  ejesX: number[]
  luzMm: number
  largoMm: number
  alturaAleroMm: number
  alturaCumbreraMm: number
  pendientePct: number
  separacionPorticosMm: number
  /** Lo que el modelo supuso o encontró y oficina técnica tiene que mirar. */
  avisos: string[]
}

/* ─── Las secciones ───────────────────────────────────────────── */

interface FilaCatalogo { nombre: string; pestanaMm?: number | null; diametroMm?: number }
const POR_NOMBRE = new Map<string, FilaCatalogo>(
  ((catalogo as { secciones?: FilaCatalogo[] }).secciones ?? (catalogo as unknown as FilaCatalogo[]))
    .map((f) => [f.nombre, f]),
)

function formaDe(s: Seccion): Forma {
  switch (s.tipo) {
    case 'doble_t': return 'I'
    case 'canal_laminado': return 'U'
    case 'canal_conformado': return (POR_NOMBRE.get(s.nombre)?.pestanaMm ?? 0) > 0 ? 'C' : 'U'
    case 'tubo': return 'tubo'
    case 'angulo': return 'L'
    default: return 'barra'
  }
}

/** La sección del cálculo, con lo que el IFC necesita para dibujarla. */
export function perfilDe(s: Seccion): Perfil {
  const fila = POR_NOMBRE.get(s.nombre)
  return {
    nombre: s.nombre,
    familia: s.familia,
    forma: formaDe(s),
    alturaMm: s.d,
    anchoMm: s.bf,
    espesorAlmaMm: s.tw,
    espesorAlaMm: s.tf,
    pestanaMm: Number(fila?.pestanaMm) || 0,
    diametroMm: Number(fila?.diametroMm) || (s.tipo === 'barra' ? s.d : 0),
    kgM: s.kgM,
  }
}

/* ─── Vectores ────────────────────────────────────────────────── */

const suma = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const por = (v: Vec, k: number): Vec => ({ x: v.x * k, y: v.y * k, z: v.z * k })
const largo = (a: Vec, b: Vec): number => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
/** Un décimo de milímetro: más precisión no la tiene nadie en el taller. */
const r = (v: number): number => Math.round(v * 10) / 10
const redondear = (v: Vec): Vec => ({ x: r(v.x), y: r(v.y), z: r(v.z) })

/* ─── El modelo ───────────────────────────────────────────────── */

const ROLES = {
  columna: 'Columna de pórtico',
  dintel: 'Dintel de pórtico',
  correaCubierta: 'Correa de cubierta',
  correaLateral: 'Correa de cierre lateral',
  diagonal: 'Diagonal de cruz de San Andrés',
} as const

const SUBCONJUNTO: Record<string, string> = {
  [ROLES.columna]: 'ESTRUCTURA PRINCIPAL',
  [ROLES.dintel]: 'ESTRUCTURA PRINCIPAL',
  [ROLES.correaCubierta]: 'CORREAS DE CUBIERTA',
  [ROLES.correaLateral]: 'CORREAS Y CIERRE LATERAL',
  [ROLES.diagonal]: 'ARRIOSTRAMIENTO',
}

const LADOS = ['A', 'B'] as const

export function modeloDesdeCalculo(calc: Calculo): ModeloEstructural {
  const g = calc.geometria
  const avisos: string[] = []
  const piezas: Pieza[] = []

  const elemento = (rol: string): ElementoDimensionado | undefined =>
    calc.elementos.find((e) => e.rol === rol)

  const columna = elemento(ROLES.columna)
  const dintel = elemento(ROLES.dintel)
  if (!columna || !dintel) {
    throw new Error('El cálculo no tiene columnas o dinteles: no se puede armar el modelo')
  }

  const nPorticos = g.cantidadPorticos
  const nVanos = nPorticos - 1
  const luz = g.luz * 1000
  const L = g.largo * 1000
  const h = g.alturaAlero * 1000
  const hc = g.alturaCumbrera * 1000
  // La separación se toma de lo que entra en el largo, no del número guardado.
  // Un cálculo anterior a la corrección de la separación guardó la pedida; si
  // se dibujara con ella, el último pórtico quedaría antes del final de la nave.
  const sep = L / nVanos
  const ejesX = Array.from({ length: nPorticos }, (_, i) => r(i * sep))

  if (Math.abs(sep - g.separacionPorticos * 1000) > 1) {
    avisos.push(
      `Este cálculo supuso pórticos cada ${g.separacionPorticos.toFixed(2)} m, pero los `
      + `${nPorticos} pórticos de una nave de ${g.largo} m quedan cada ${(sep / 1000).toFixed(2)} m. `
      + 'Es un cálculo anterior a la corrección de la separación: las correas se dimensionaron '
      + 'para una luz menor que la real. Hay que volver a correrlo antes de mandarlo al taller.',
    )
  }

  // Las direcciones de la cubierta, en el plano del pórtico.
  const theta = Math.atan2(hc - h, luz / 2)
  const subeDesdeA: Vec = { x: 0, y: Math.cos(theta), z: Math.sin(theta) }
  const subeDesdeB: Vec = { x: 0, y: -Math.cos(theta), z: Math.sin(theta) }
  const normalA: Vec = { x: 0, y: -Math.sin(theta), z: Math.cos(theta) }
  const normalB: Vec = { x: 0, y: Math.sin(theta), z: Math.cos(theta) }
  const afuera: Record<'A' | 'B', Vec> = { A: { x: 0, y: -1, z: 0 }, B: { x: 0, y: 1, z: 0 } }

  const agregar = (p: Omit<Pieza, 'largoMm' | 'subconjunto'>) => {
    const a = redondear(p.a)
    const b = redondear(p.b)
    piezas.push({ ...p, a, b, largoMm: Math.round(largo(a, b)), subconjunto: SUBCONJUNTO[p.rol] ?? 'ESTRUCTURA' })
  }

  /* ── Pórticos: dos columnas y dos dinteles por eje ── */

  const pColumna = perfilDe(columna.seccion)
  const pDintel = perfilDe(dintel.seccion)

  ejesX.forEach((x, i) => {
    const eje = i + 1
    const cumbrera: Vec = { x, y: luz / 2, z: hc }
    for (const lado of LADOS) {
      const y = lado === 'A' ? 0 : luz
      // La altura de la sección de la columna va en el plano del pórtico, que
      // es donde flexiona: a lo ancho de la nave.
      agregar({
        clave: `COL-${eje}-${lado}`, rol: ROLES.columna, perfil: pColumna,
        acero: columna.acero.nombre,
        a: { x, y, z: 0 }, b: { x, y, z: h }, canto: { x: 0, y: 1, z: 0 },
        ubicacion: `Pórtico ${eje}, columna lado ${lado}`,
      })
      agregar({
        clave: `DIN-${eje}-${lado}`, rol: ROLES.dintel, perfil: pDintel,
        acero: dintel.acero.nombre,
        a: { x, y, z: h }, b: cumbrera, canto: lado === 'A' ? normalA : normalB,
        ubicacion: `Pórtico ${eje}, dintel lado ${lado}`,
      })
    }
  })

  /* ── Correas de cubierta ── */

  const cc = elemento(ROLES.correaCubierta)
  if (cc) {
    const porFaldon = cuantasPorLinea(cc, 2 * nVanos, avisos)
    const pCorrea = perfilDe(cc.seccion)
    const faldon = Math.hypot(luz / 2, hc - h)
    // Apoyadas sobre el dintel: el eje de la correa queda a media altura de
    // las dos secciones por encima del eje del dintel. Sobre el eje, Tekla
    // las vería metidas adentro del dintel.
    const apoyo = pDintel.alturaMm / 2 + pCorrea.alturaMm / 2

    for (let v = 0; v < nVanos; v++) {
      for (const lado of LADOS) {
        const origen: Vec = { x: 0, y: lado === 'A' ? 0 : luz, z: h }
        const sube = lado === 'A' ? subeDesdeA : subeDesdeB
        const normal = lado === 'A' ? normalA : normalB
        for (let k = 0; k < porFaldon; k++) {
          const s = porFaldon === 1 ? 0 : (k * faldon) / (porFaldon - 1)
          const base = suma(suma(origen, por(sube, s)), por(normal, apoyo))
          agregar({
            clave: `CC-${v + 1}-${lado}-${k + 1}`, rol: ROLES.correaCubierta, perfil: pCorrea,
            acero: cc.acero.nombre,
            a: { ...base, x: ejesX[v] }, b: { ...base, x: ejesX[v + 1] },
            canto: normal,
            ubicacion: `Vano ${v + 1}-${v + 2}, faldón ${lado}, correa ${k + 1} desde el alero`,
          })
        }
      }
    }
  }

  /* ── Correas de cierre lateral ── */

  const cl = elemento(ROLES.correaLateral)
  if (cl) {
    const porPano = cuantasPorLinea(cl, 2 * nVanos, avisos)
    const pCorrea = perfilDe(cl.seccion)
    if (porPano > 1) {
      avisos.push(
        `El cálculo reparte ${porPano} correas laterales por paño desde el piso hasta el alero, `
        + `así que la primera queda a nivel 0: son ${2 * nVanos} correas a ras del suelo. Si el `
        + 'cierre arranca sobre un zócalo de hormigón, sobran, y su peso está en el presupuesto.',
      )
    }
    // Por fuera de las columnas: es donde se atornilla el cerramiento.
    const apoyo = pColumna.alturaMm / 2 + pCorrea.alturaMm / 2

    for (let v = 0; v < nVanos; v++) {
      for (const lado of LADOS) {
        const y = (lado === 'A' ? 0 : luz) + afuera[lado].y * apoyo
        for (let k = 0; k < porPano; k++) {
          const z = porPano === 1 ? h : (k * h) / (porPano - 1)
          agregar({
            clave: `CL-${v + 1}-${lado}-${k + 1}`, rol: ROLES.correaLateral, perfil: pCorrea,
            acero: cl.acero.nombre,
            a: { x: ejesX[v], y, z }, b: { x: ejesX[v + 1], y, z },
            // Trabaja contra el viento, que es horizontal: la altura de la
            // sección va perpendicular a la pared.
            canto: afuera[lado],
            ubicacion: `Vano ${v + 1}-${v + 2}, lateral ${lado}, correa ${k + 1} desde abajo`,
          })
        }
      }
    }
  }

  /* ── Arriostramiento ── */

  const ar = elemento(ROLES.diagonal)
  if (ar) {
    // Dos diagonales por paño y dos planos: el cálculo da cuántos paños, no
    // cuáles. Se ubican desde los extremos hacia adentro, que es donde llega
    // la fuerza del frontón.
    const panos = Math.max(1, Math.round(ar.cantidad / 4))
    if (panos * 4 !== ar.cantidad) {
      avisos.push(`El cálculo cuenta ${ar.cantidad} diagonales, que no son paños completos de a cuatro.`)
    }
    const elegidos = vanosDesdeLosExtremos(nVanos, panos)
    avisos.push(
      `El cálculo pide ${panos} paño${panos === 1 ? '' : 's'} arriostrado${panos === 1 ? '' : 's'} `
      + `por lateral pero no dice cuáles: se ubicaron en ${elegidos.map((v) => `${v + 1}-${v + 2}`).join(', ')}. `
      + 'Oficina técnica puede moverlos; la cantidad es la que verifica.',
    )
    const pDiag = perfilDe(ar.seccion)

    for (const v of elegidos) {
      for (const lado of LADOS) {
        const y = lado === 'A' ? 0 : luz
        const x0 = ejesX[v]
        const x1 = ejesX[v + 1]
        agregar({
          clave: `AR-${v + 1}-${lado}-1`, rol: ROLES.diagonal, perfil: pDiag, acero: ar.acero.nombre,
          a: { x: x0, y, z: 0 }, b: { x: x1, y, z: h }, canto: afuera[lado],
          ubicacion: `Vano ${v + 1}-${v + 2}, lateral ${lado}, diagonal que sube hacia el eje ${v + 2}`,
        })
        agregar({
          clave: `AR-${v + 1}-${lado}-2`, rol: ROLES.diagonal, perfil: pDiag, acero: ar.acero.nombre,
          a: { x: x1, y, z: 0 }, b: { x: x0, y, z: h }, canto: afuera[lado],
          ubicacion: `Vano ${v + 1}-${v + 2}, lateral ${lado}, diagonal que sube hacia el eje ${v + 1}`,
        })
      }
    }
  }

  /* ── Que el modelo diga lo mismo que el cálculo ── */

  for (const e of calc.elementos) {
    const enModelo = piezas.filter((p) => p.rol === e.rol)
    if (enModelo.length !== e.cantidad) {
      avisos.push(
        `${e.rol}: el modelo tiene ${enModelo.length} piezas y el cálculo cuenta ${e.cantidad}.`,
      )
    }
    // El largo de corte tiene que coincidir con el del despiece: es el mismo
    // acero, dicho dos veces.
    const distintas = enModelo.filter((p) => Math.abs(p.largoMm - e.largoMm) > 2)
    if (distintas.length) {
      avisos.push(
        `${e.rol}: ${distintas.length} piezas miden distinto que el despiece `
        + `(${distintas[0].largoMm} mm contra ${e.largoMm} mm).`,
      )
    }
  }

  /* ── Lo que una nave necesita y este cálculo no tiene ── */

  const tipologia = (calc.opciones.tipologia || '').toUpperCase()
  if (tipologia === 'ALVEOLAR' || tipologia === 'RETICULADA') {
    avisos.push(
      `La tipología es ${tipologia.toLowerCase()}, pero el cálculo resuelve el pórtico con una `
      + `barra equivalente (${pColumna.nombre} en columna, ${pDintel.nombre} en dintel): así entra `
      + 'en el modelo. La viga '
      + (tipologia === 'ALVEOLAR'
        ? 'alveolar —el perfil cortado y vuelto a soldar, más alto y con aberturas— '
        : 'reticulada —cordones, montantes y diagonales— ')
      + 'hay que modelarla en Tekla con su geometría real, y verificarla como tal.',
    )
  }

  avisos.push(
    'No hay arriostramiento en el plano de la cubierta. El cálculo lleva el viento del '
    + 'frontón a las cruces de los laterales, y el camino que recorre por el techo hasta '
    + 'llegar a ellas lo tiene que definir oficina técnica.',
    'Los frontones no tienen columnas ni correas: el cálculo cubre los dos laterales largos.',
    'Las barras van eje a eje. Uniones, placas de base y anclajes no están: se arman en '
    + 'Tekla y se verifican aparte.',
  )

  return {
    piezas,
    ejesX,
    luzMm: r(luz),
    largoMm: r(L),
    alturaAleroMm: r(h),
    alturaCumbreraMm: r(hc),
    pendientePct: g.pendientePct,
    separacionPorticosMm: r(sep),
    avisos,
  }
}

/**
 * Cuántas correas hay por línea (por faldón o por paño), deducido de lo que
 * contó el cálculo y no de volver a aplicar su fórmula: si alguna vez cambia
 * cómo las cuenta, el modelo sigue diciendo lo mismo que el despiece.
 */
function cuantasPorLinea(e: ElementoDimensionado, lineas: number, avisos: string[]): number {
  const n = e.cantidad / lineas
  if (!Number.isInteger(n)) {
    avisos.push(
      `${e.rol}: el cálculo cuenta ${e.cantidad}, que no se reparten en partes iguales entre `
      + `${lineas} tramos. Se modelaron ${Math.round(n)} por tramo.`,
    )
  }
  return Math.max(1, Math.round(n))
}

/** [0, último, 1, penúltimo, …] hasta completar `cuantos`, ordenados. */
export function vanosDesdeLosExtremos(nVanos: number, cuantos: number): number[] {
  const orden: number[] = []
  for (let i = 0; orden.length < nVanos; i++) {
    for (const v of [i, nVanos - 1 - i]) {
      if (v >= 0 && v < nVanos && !orden.includes(v)) orden.push(v)
    }
  }
  return orden.slice(0, Math.min(cuantos, nVanos)).sort((a, b) => a - b)
}

/* ─── Qué cambió entre dos versiones ──────────────────────────── */

export interface Cambio {
  clave: string
  ubicacion: string
  tipo: 'agregada' | 'quitada' | 'perfil' | 'acero' | 'posicion'
  antes: string
  despues: string
}

/**
 * Las diferencias pieza por pieza entre dos modelos de la misma obra.
 *
 * Es lo que oficina técnica revisa cuando el cálculo cambia: no "la versión 3
 * reemplaza a la 2", sino "las columnas de los ejes 1 a 9 pasaron de W310x38.7
 * a W360x44 y se agregó una correa por faldón". Compara por la llave de cada
 * pieza, que es lo único que se mantiene entre versiones.
 */
export function diferencias(antes: ModeloEstructural, despues: ModeloEstructural): Cambio[] {
  const viejo = new Map(antes.piezas.map((p) => [p.clave, p]))
  const nuevo = new Map(despues.piezas.map((p) => [p.clave, p]))
  const cambios: Cambio[] = []

  for (const [clave, p] of nuevo) {
    const q = viejo.get(clave)
    if (!q) {
      cambios.push({ clave, ubicacion: p.ubicacion, tipo: 'agregada', antes: '', despues: p.perfil.nombre })
      continue
    }
    if (q.perfil.nombre !== p.perfil.nombre) {
      cambios.push({ clave, ubicacion: p.ubicacion, tipo: 'perfil', antes: q.perfil.nombre, despues: p.perfil.nombre })
    }
    if (q.acero !== p.acero) {
      cambios.push({ clave, ubicacion: p.ubicacion, tipo: 'acero', antes: q.acero, despues: p.acero })
    }
    // Un milímetro de tolerancia: lo que se mueve menos no cambia ningún plano.
    const movida = Math.max(largo(q.a, p.a), largo(q.b, p.b))
    if (movida > 1) {
      cambios.push({
        clave, ubicacion: p.ubicacion, tipo: 'posicion',
        antes: `${q.largoMm} mm`, despues: `${p.largoMm} mm, corrida ${Math.round(movida)} mm`,
      })
    }
  }
  for (const [clave, q] of viejo) {
    if (!nuevo.has(clave)) {
      cambios.push({ clave, ubicacion: q.ubicacion, tipo: 'quitada', antes: q.perfil.nombre, despues: '' })
    }
  }
  return cambios
}
