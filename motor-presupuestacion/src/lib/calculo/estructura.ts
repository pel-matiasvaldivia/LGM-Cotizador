// De la geometría cotizada a la estructura dimensionada y su despiece.
//
// Esto es lo que reemplaza al escalado de una obra de referencia. La
// referencia servía para pesar un despiece parecido al de una obra parecida;
// acá se calcula la estructura que esta nave necesita, con las cargas de su
// sitio y las verificaciones del reglamento, y el despiece sale de los
// perfiles que el cálculo eligió.
//
// EL ORDEN DE LAS COSAS
//
//   1. De la geometría salen el esquema y las separaciones: cada cuántos
//      metros va un pórtico, cada cuántos una correa.
//   2. De las correas sale su peso, que es carga permanente del pórtico. Y
//      del pórtico sale su propio peso, que también es carga. Así que el
//      cálculo es circular y se resuelve iterando: se arranca con un perfil
//      tanteado, se dimensiona, y si el perfil cambió se vuelve a calcular
//      con el nuevo. Converge en dos o tres vueltas porque el peso propio de
//      una nave liviana es una fracción chica de la carga total.
//   3. El pórtico se resuelve para cada combinación y se toma la envolvente:
//      cada barra se dimensiona para el peor esfuerzo que le toca en alguna
//      combinación, que no es necesariamente la misma para todas.
//   4. Las correas, los tensores y las cruces se dimensionan aparte, porque
//      no son parte del pórtico plano.
//
// LO QUE ESTO ES Y LO QUE NO ES. Es un predimensionado completo y trazable:
// elige perfiles, dice por qué, y deja a la vista cada número y el artículo
// del reglamento del que sale. No es el cálculo firmado de la obra. El que
// firma tiene que revisar las uniones, las fundaciones, el arriostramiento
// real de montaje y los coeficientes del sitio, y la plataforma está hecha
// para que esa revisión sea posible: todo lo que el motor supuso está
// expuesto y se puede cambiar.

import {
  combinaciones as armarCombinaciones, derivar, gravitatorias, viento,
  type Combinacion, type GeometriaDerivada, type GeometriaNave, type Sitio,
} from './cargas'
import {
  LIMITES_FLECHA, PHI, corte as verCorte, elegirSeccion, flecha as verFlecha,
  flexion, verificacionLibre, verificarBarra, type Pandeo, type Solicitacion,
  type Verificacion,
} from './dimensionar'
import {
  ACEROS, aceroPorDefecto, buscar, candidatas, type Acero, type Seccion, E,
} from './secciones'
import { resolver, type Barra, type Modelo, type Resultado } from './portico'

/* ─── Qué se le pide al motor ─────────────────────────────────── */

export interface OpcionesCalculo {
  geometria: GeometriaNave
  sitio: Sitio
  tipologia: string
  tipoCubierta: string
  tipoCerramiento: string
  /** Base de columna empotrada. Si no, articulada. */
  baseEmpotrada: boolean
  /** Separación de correas de cubierta, m. La fija la luz que salva la chapa. */
  separacionCorreasCubierta: number
  /** Separación de correas de cierre lateral, m. */
  separacionCorreasLateral: number
  /** Tensores de correa por tramo: 0 ninguno, 1 al medio, 2 a los tercios. */
  tensoresPorTramo: number
  /** Familias de perfiles entre las que elegir para el pórtico. */
  familiasPortico: string[]
  familiasCorrea: string[]
  aceroPortico: string
  aceroCorrea: string
  factorViento: number
  /** Cielorraso, luminarias y bandejas colgadas de la cubierta, kN/m². */
  colgado: number
  limites: Record<keyof typeof LIMITES_FLECHA, number>
  /**
   * Perfiles que el ingeniero impone, por rol del elemento.
   *
   * Es el paso de comprobación técnica: el motor propone, y si el que firma
   * decide otra cosa —porque unifica perfiles con otra obra, porque el
   * proveedor no tiene stock, porque conoce un detalle que el modelo no ve—
   * pone el perfil que corresponde y el motor lo verifica igual. La
   * diferencia con cambiar el número a mano en una planilla es que acá queda
   * calculado: si el perfil impuesto no verifica, se ve en la relación.
   */
  forzados?: Record<string, string>
}

/**
 * Las familias de perfiles que corresponden a cada tipología.
 *
 * Es la decisión de proyecto que la empresa ya tiene tomada: la alveolar se
 * resuelve con perfilería liviana y la de alma llena con laminados pesados.
 * El motor no la discute, la respeta.
 *
 * SÓLO LO QUE LA EMPRESA COMPRA. Acá estaban IPE, IPB (HEB) e IPBl (HEA), y
 * se sacaron al cruzar el catálogo contra el maestro de artículos real: de
 * esas tres familias, 54 secciones en total, el maestro no tiene NI UNA.
 *
 * Dejarlas era peor que no tenerlas. El motor elige la sección más liviana
 * que verifica, así que tarde o temprano elige un HEB —que para la misma
 * resistencia pesa menos que el W equivalente—, el despiece sale impecable y
 * en compras no se puede emitir la orden. Ahí alguien reemplaza a ojo por "lo
 * más parecido", que es exactamente la decisión que el cálculo acababa de
 * tomar con criterio, y el peso, el costo y la verificación dejan de
 * corresponderse con lo que se cotizó.
 *
 * No desaparecen: siguen en el catálogo y se piden por `familiasPortico`, que
 * viaja en la opción de cálculo y en la API. La diferencia es que ahora
 * usarlas es una decisión de alguien, con la compra en la cabeza, y no el
 * resultado por defecto de una tabla.
 *
 * Revisar esta lista cuando cambie lo que la empresa compra. El cruce lo
 * dice: scripts/odoo-cruzar-perfiles.mjs.
 */
export const FAMILIAS_POR_TIPOLOGIA: Record<string, string[]> = {
  ALVEOLAR: ['Perfil C', 'Perfil W'],
  // IPN queda, pero con una advertencia: el maestro tiene 2 de sus 18
  // medidas —el 280 y el 360—, así que el motor igual puede elegir una que
  // no se compra. Conviene decidirlo mirando qué se usa de verdad.
  ALMA_LLENA: ['Perfil W', 'IPN'],
  RETICULADA: ['Ángulo alas iguales', 'Perfil C', 'Tubo cuadrado estructural'],
}

export function opcionesPorDefecto(
  geometria: GeometriaNave, sitio: Sitio, tipologia: string,
  tipoCubierta = 'CHAPA_TRAPEZOIDAL', tipoCerramiento = 'CHAPA',
): OpcionesCalculo {
  const t = (tipologia || 'ALVEOLAR').toUpperCase()
  return {
    geometria,
    sitio,
    tipologia: t,
    tipoCubierta,
    tipoCerramiento,
    // La nave alta o con puente grúa necesita empotrar para controlar el
    // desplazamiento del alero; la liviana se articula y se ahorra fundación.
    baseEmpotrada: t === 'ALMA_LLENA',
    // La chapa trapezoidal de 0,5 mm salva hasta 1,50 m con la flecha
    // admisible; el panel sándwich llega más lejos.
    separacionCorreasCubierta: tipoCubierta === 'PANEL_SANDWICH' ? 2.0 : 1.5,
    separacionCorreasLateral: 1.75,
    tensoresPorTramo: 1,
    familiasPortico: FAMILIAS_POR_TIPOLOGIA[t] ?? FAMILIAS_POR_TIPOLOGIA.ALVEOLAR,
    familiasCorrea: ['Perfil C'],
    aceroPortico: 'F-24',
    aceroCorrea: 'ZAR-280',
    factorViento: 1.6,
    colgado: 0.10,
    limites: { ...LIMITES_FLECHA },
    forzados: {},
  }
}

/**
 * El perfil que el ingeniero impuso para un rol, si impuso alguno.
 *
 * Si el nombre no está en el catálogo se avisa y se sigue dimensionando: es
 * mejor entregar el cálculo con el perfil que el motor eligió y el aviso a la
 * vista, que no entregar nada por un nombre mal tipeado.
 */
function perfilForzado(
  o: OpcionesCalculo, rol: string, advertencias: string[],
): Seccion | null {
  const nombre = o.forzados?.[rol]
  if (!nombre) return null
  const s = buscar(nombre)
  if (!s) {
    advertencias.push(
      `Se pidió imponer el perfil "${nombre}" para ${rol.toLowerCase()}, `
      + 'pero no está en el catálogo de los proveedores. Se dimensionó con el perfil '
      + 'que eligió el motor.',
    )
    return null
  }
  return s
}

/* ─── Lo que el motor devuelve ────────────────────────────────── */

export interface ElementoDimensionado {
  rol: string
  /** Para qué sirve, en una línea. */
  funcion: string
  cantidad: number
  /** Largo de cada pieza, mm. */
  largoMm: number
  seccion: Seccion
  acero: Acero
  verificaciones: Verificacion[]
  relacionMaxima: number
  verifica: boolean
  determinante: string
  /** La combinación que gobernó. */
  combinacion: string
  /** Peso total del grupo, kg. */
  pesoKg: number
  /** Las que seguían en la lista, por si hay que cambiar a mano. */
  alternativas: { nombre: string; kgM: number; relacion: number }[]
  /** Verdadero si el perfil lo impuso el ingeniero y no lo eligió el motor. */
  impuesto: boolean
}

export interface LineaDespiece {
  subconjunto: string
  descripcion: string
  perfil: string
  unidad: string
  cantidad: number
  largoMm: number
  pesoUnitarioKg: number
  pesoTotalKg: number
  /** De qué elemento del cálculo sale. */
  origen: string
}

export interface Calculo {
  opciones: OpcionesCalculo
  geometria: GeometriaDerivada
  /** Las cargas, en kN/m². */
  cargas: ReturnType<typeof gravitatorias>
  viento: ReturnType<typeof viento>
  combinaciones: Combinacion[]
  elementos: ElementoDimensionado[]
  despiece: LineaDespiece[]
  pesoEstructuraKg: number
  /** Kilos de acero por metro cuadrado cubierto: el número que se compara. */
  kgPorM2: number
  iteraciones: number
  advertencias: string[]
  /** Todo lo que el motor supuso y que hay que confirmar. */
  supuestos: string[]
  verifica: boolean
}

/* ─── El modelo del pórtico ───────────────────────────────────── */

/** Índices de las barras del pórtico, en el orden en que se arman. */
const COL_IZQ = 0
const DIN_IZQ = 1
const DIN_DER = 2
const COL_DER = 3

/**
 * Arma el pórtico con los nudos orientados de modo que el eje local y de cada
 * barra sea la normal exterior de la superficie que cierra.
 *
 * Es lo que permite después cargar el viento con una sola regla —presión que
 * entra, carga en local negativo— en lugar de resolver el signo barra por
 * barra, que es donde se cometen los errores.
 */
function modeloPortico(
  g: GeometriaDerivada, columna: Seccion, dintel: Seccion, empotrada: boolean,
): Modelo {
  const luz = g.luz * 1000
  const h = g.alturaAlero * 1000
  const f = (g.alturaCumbrera - g.alturaAlero) * 1000
  const apoyo = empotrada ? { x: true, y: true, giro: true } : { x: true, y: true }

  const barra = (a: number, b: number, s: Seccion, rol: string): Barra => ({
    a, b, area: s.a, inercia: s.ix, e: E, rol,
  })

  return {
    nudos: [
      { x: 0, y: 0, apoyo },           // 0 base izquierda
      { x: 0, y: h },                  // 1 alero izquierdo
      { x: luz / 2, y: h + f },        // 2 cumbrera
      { x: luz, y: h },                // 3 alero derecho
      { x: luz, y: 0, apoyo },         // 4 base derecha
    ],
    barras: [
      barra(0, 1, columna, 'columna izquierda'),
      barra(1, 2, dintel, 'dintel izquierdo'),
      barra(2, 3, dintel, 'dintel derecho'),
      barra(3, 4, columna, 'columna derecha'),
    ],
    distribuidas: [],
    nodales: [],
  }
}

/**
 * Las cargas de una combinación sobre el pórtico.
 *
 * Cada barra recibe su carga en el eje local perpendicular. La regla es
 * única: una presión que entra a la nave es negativa en local, porque el eje
 * local y apunta hacia afuera.
 *
 * La gravedad no sigue esa regla —es vertical, no normal a la superficie— y
 * se descompone: su componente perpendicular flexiona la barra y la axial la
 * comprime.
 */
function cargar(
  m: Modelo, g: GeometriaDerivada, c: Combinacion,
  cargas: ReturnType<typeof gravitatorias>, v: ReturnType<typeof viento>,
  internaHaciaAfuera: boolean,
): Modelo {
  const sep = g.separacionPorticos
  const cosT = Math.cos((g.theta * Math.PI) / 180)
  const senT = Math.sin((g.theta * Math.PI) / 180)
  const distribuidas: Modelo['distribuidas'] = []

  // ── Gravedad sobre los dinteles ──
  // El peso de la cubierta es por m² de faldón; la sobrecarga y la nieve son
  // por m² de proyección horizontal, que es como las define el reglamento.
  const qPermanente = cargas.permanenteCubierta * sep
  const qSobre = (c.lr * cargas.sobrecargaCubierta + c.s * cargas.nieve) * sep * cosT
  const qVertical = c.d * qPermanente + qSobre // kN/m sobre el dintel

  for (const b of [DIN_IZQ, DIN_DER]) {
    // Una carga vertical hacia abajo tiene componente perpendicular
    // −q·cos(θ) (hacia adentro, o sea local negativo) y componente axial que
    // comprime el dintel contra la cumbrera.
    distribuidas.push({
      barra: b,
      perpendicular: -(qVertical * cosT),
      axial: b === DIN_IZQ ? -(qVertical * senT) : qVertical * senT,
    })
  }

  // ── Gravedad sobre las columnas: el cierre lateral ──
  const qLateral = c.d * cargas.permanenteLateral * sep
  for (const b of [COL_IZQ, COL_DER]) {
    // La columna izquierda va de abajo hacia arriba: una carga hacia abajo es
    // axial negativa. La derecha va de arriba hacia abajo: es positiva.
    distribuidas.push({ barra: b, axial: b === COL_IZQ ? -qLateral : qLateral })
  }

  // ── Viento ──
  if (c.w !== 0) {
    const signoInterna = internaHaciaAfuera ? 1 : -1
    // Presión neta que entra = externa que entra − interna que sale.
    const neta = (externaQueEntra: number) =>
      c.w * (externaQueEntra - signoInterna * v.presionInterna) * sep

    const cubierta = c.estadoViento === 'presion'
      ? { barlovento: v.cubiertaBarloventoPresion, sotavento: v.cubiertaSotavento }
      : { barlovento: v.cubiertaBarloventoSuccion, sotavento: v.cubiertaSotavento }

    distribuidas.push({ barra: COL_IZQ, perpendicular: -neta(v.paredBarlovento) })
    distribuidas.push({ barra: COL_DER, perpendicular: -neta(v.paredSotavento) })
    distribuidas.push({ barra: DIN_IZQ, perpendicular: -neta(cubierta.barlovento) })
    distribuidas.push({ barra: DIN_DER, perpendicular: -neta(cubierta.sotavento) })
  }

  // Las cargas están en kN/m y el modelo trabaja en N/mm, que es el mismo
  // número: 1 kN/m = 1 N/mm.
  return { ...m, distribuidas }
}

/* ─── Envolvente ──────────────────────────────────────────────── */

interface Envolvente {
  /** Por barra: el peor esfuerzo y de qué combinación salió. */
  porBarra: {
    m: number; v: number; nMin: number; nMax: number
    combinacion: string
    diagrama: number[]
  }[]
  /** Desplazamiento horizontal máximo del alero, mm. */
  derivaMm: number
  /** Flecha vertical máxima del dintel, mm. */
  flechaDintelMm: number
  combinacionDeriva: string
}

function envolver(corridas: { combinacion: string; r: Resultado }[]): Envolvente {
  const n = corridas[0].r.barras.length
  const porBarra = Array.from({ length: n }, () => ({
    m: 0, v: 0, nMin: 0, nMax: 0, combinacion: '', diagrama: [] as number[],
  }))
  let derivaMm = 0
  let combinacionDeriva = ''
  let flechaDintelMm = 0

  for (const { combinacion, r } of corridas) {
    r.barras.forEach((b, i) => {
      const e = porBarra[i]
      if (b.mMax > e.m) {
        e.m = b.mMax
        e.combinacion = combinacion
        e.diagrama = b.estaciones.map((s) => s.m)
      }
      e.v = Math.max(e.v, b.vMax)
      e.nMin = Math.min(e.nMin, b.nMin)
      e.nMax = Math.max(e.nMax, b.nMax)
    })
    const deriva = Math.max(Math.abs(r.corrimientos[1].dx), Math.abs(r.corrimientos[3].dx))
    if (deriva > derivaMm) { derivaMm = deriva; combinacionDeriva = combinacion }
    flechaDintelMm = Math.max(flechaDintelMm, Math.abs(r.corrimientos[2].dy))
  }

  return { porBarra, derivaMm, flechaDintelMm, combinacionDeriva }
}

/* ─── Correas ─────────────────────────────────────────────────── */

/**
 * Dimensiona una correa como viga simplemente apoyada entre pórticos.
 *
 * Tomarla simplemente apoyada es conservador: en obra las correas se solapan
 * sobre el pórtico y trabajan como continuas, con menos momento. Si después
 * se quiere aprovechar esa continuidad, el ahorro está disponible, pero
 * depende de que el solape se ejecute y eso no se puede suponer desde acá.
 *
 * LA FLEXIÓN EN DOS PLANOS. Una correa sobre un faldón inclinado recibe la
 * gravedad en dirección vertical, que respecto de sus ejes tiene una
 * componente fuerte y otra débil. La débil es la que rompe correas livianas,
 * y es la que controlan los tensores: con un tensor al medio del tramo, la
 * luz de flexión débil se parte en dos.
 */
function dimensionarCorrea(
  o: OpcionesCalculo, g: GeometriaDerivada, rol: string, funcion: string,
  qPermanente: number, qVariable: number, qViento: number,
  separacion: number, cantidad: number, largoMm: number, limiteFlecha: number,
  lateral: boolean, avisos: string[],
): ElementoDimensionado {
  const acero = ACEROS[o.aceroCorrea] ?? aceroPorDefecto('Perfil C')
  const luz = g.separacionPorticos * 1000
  const luzDebil = luz / (o.tensoresPorTramo + 1)
  const theta = lateral ? 0 : (g.theta * Math.PI) / 180

  // Las dos combinaciones que pueden gobernar una correa.
  const combos = [
    {
      nombre: '1,2 D + 1,6 Lr',
      q: 1.2 * qPermanente + 1.6 * qVariable,
      arriba: true,
    },
    {
      nombre: `0,9 D + ${o.factorViento.toFixed(1).replace('.', ',')} W`,
      q: 0.9 * qPermanente - o.factorViento * Math.abs(qViento),
      arriba: false,
    },
  ]

  const forzado = perfilForzado(o, rol, avisos)
  const lista = forzado ? [forzado] : candidatas(o.familiasCorrea)

  /** La peor de las dos combinaciones para una sección dada. */
  function evaluar(s: Seccion): { rel: number; vs: Verificacion[]; combo: string } {
    let peor: { rel: number; vs: Verificacion[]; combo: string } | null = null

    for (const c of combos) {
      const w = Math.abs(c.q) * separacion // kN/m sobre la correa
      // Componentes en los ejes de la correa.
      const wFuerte = w * Math.cos(theta)
      const wDebil = w * Math.sin(theta)

      // w viene en kN/m, que es lo mismo que N/mm, y la luz en mm: el
      // producto ya está en N·mm y no hay que convertir nada.
      const mFuerte = (wFuerte * luz ** 2) / 8
      const mDebil = (wDebil * luzDebil ** 2) / 8
      const corteMax = (wFuerte * luz) / 2

      // El ala comprimida de una correa de cubierta queda atada por la chapa
      // cuando la carga baja, y suelta cuando el viento la levanta: en ese
      // caso el ala libre es la de abajo y la longitud sin arriostrar es la
      // distancia entre tensores.
      const lb = c.arriba ? separacion * 1000 : luzDebil

      const fx = flexion(s, acero, mFuerte, { lb, cb: 1 })
      const vs: Verificacion[] = [fx.verificacion, verCorte(s, acero, corteMax)]

      // Flexión en dos planos. El art. H1 del reglamento suma las dos
      // relaciones: la correa tiene que tener capacidad sobrante en el eje
      // fuerte para lo que le consume el débil.
      if (mDebil > 0) {
        const relFuerte = mFuerte / (PHI.flexion * fx.mn)
        const relDebil = mDebil / (PHI.flexion * acero.fy * s.sy)
        vs.push(verificacionLibre(
          'Flexión en dos planos', 'CIRSOC 301, art. H1',
          relFuerte + relDebil, 1, '',
          `Mx/(φMnx) + My/(φMny) = ${relFuerte.toFixed(3)} + ${relDebil.toFixed(3)} `
          + `= ${(relFuerte + relDebil).toFixed(3)} ≤ 1,00. `
          + `La luz de flexión débil es ${(luzDebil / 1000).toFixed(2)} m `
          + `(${o.tensoresPorTramo} tensor${o.tensoresPorTramo === 1 ? '' : 'es'} por tramo).`,
        ))
      }

      // Flecha bajo la carga de servicio, sin mayorar.
      const wServicio = Math.abs(qPermanente + qVariable) * separacion * Math.cos(theta)
      const f = (5 * wServicio * luz ** 4) / (384 * E * s.ix)
      vs.push(verFlecha(`Flecha de ${rol.toLowerCase()}`, f, luz, limiteFlecha))

      const rel = Math.max(...vs.map((x) => x.relacion))
      if (!peor || rel > peor.rel) peor = { rel, vs, combo: c.nombre }
    }

    return peor!
  }

  for (const s of lista) {
    const peor = evaluar(s)
    if (peor.rel <= 1) {
      const pesoUnit = (s.kgM * largoMm) / 1000
      const resto = lista.slice(lista.indexOf(s) + 1, lista.indexOf(s) + 4)
      return {
        rol, funcion, cantidad, largoMm,
        seccion: s, acero,
        verificaciones: peor.vs,
        relacionMaxima: Number(peor.rel.toPrecision(4)),
        verifica: true,
        determinante: peor.vs.find((x) => x.relacion === peor.rel)?.concepto ?? '',
        combinacion: peor.combo,
        pesoKg: Number((pesoUnit * cantidad).toFixed(1)),
        alternativas: resto.map((x) => ({ nombre: x.nombre, kgM: x.kgM, relacion: 0 })),
        impuesto: !!forzado,
      }
    }
  }

  // No alcanza: se devuelve la más pesada —o la impuesta— con sus propias
  // verificaciones a la vista, porque hay que saber por cuánto no alcanza.
  const s = lista[lista.length - 1]
  const peor = evaluar(s)
  if (!forzado) {
    avisos.push(
      `Ninguna correa de ${o.familiasCorrea.join(', ')} verifica para `
      + `${rol.toLowerCase()} con ${g.separacionPorticos.toFixed(2)} m entre pórticos. `
      + 'Hay que acercar los pórticos, agregar tensores o usar otra familia de perfiles.',
    )
  }
  return {
    rol, funcion, cantidad, largoMm, seccion: s, acero,
    verificaciones: peor.vs,
    relacionMaxima: Number(peor.rel.toPrecision(4)),
    verifica: false,
    determinante: peor.vs.find((x) => x.relacion === peor.rel)?.concepto ?? '',
    combinacion: peor.combo,
    pesoKg: Number(((s.kgM * largoMm) / 1000 * cantidad).toFixed(1)),
    alternativas: [],
    impuesto: !!forzado,
  }
}

/* ─── El cálculo completo ─────────────────────────────────────── */

const MAX_ITERACIONES = 8

export function calcular(o: OpcionesCalculo): Calculo {
  const g = derivar(o.geometria)
  const acero = ACEROS[o.aceroPortico] ?? ACEROS['F-24']
  const advertencias: string[] = []

  if (Math.abs(g.separacionPorticos - g.separacionPedida) > 0.001) {
    advertencias.push(
      `Se pidieron pórticos cada ${g.separacionPedida.toFixed(2)} m, pero ${g.largo} m no se `
      + `divide en vanos de esa medida: ${g.cantidadPorticos} pórticos quedan cada `
      + `${g.separacionPorticos.toFixed(2)} m, y con esa separación se calculó todo.`,
    )
  }
  const combos = armarCombinaciones(o.factorViento)
  const listaPortico = candidatas(o.familiasPortico)

  if (listaPortico.length === 0) {
    throw new Error(`No hay secciones en el catálogo para las familias ${o.familiasPortico.join(', ')}`)
  }

  const nCorreasFaldon = Math.max(2, Math.ceil(g.largoFaldon / o.separacionCorreasCubierta) + 1)
  const sepCubiertaReal = g.largoFaldon / (nCorreasFaldon - 1)
  const nCorreasLateral = Math.max(2, Math.ceil(g.alturaAlero / o.separacionCorreasLateral) + 1)
  const sepLateralReal = g.alturaAlero / (nCorreasLateral - 1)

  // Punto de partida: una correa y un perfil tanteados. Después se corrigen.
  let pesoCorreas = 0.08 // kN/m²
  let columna = listaPortico[Math.floor(listaPortico.length / 2)]
  let dintel = columna
  let iteraciones = 0
  let cargas = gravitatorias(g, o.sitio, {
    tipoCubierta: o.tipoCubierta, tipoCerramiento: o.tipoCerramiento,
    pesoCorreas, colgado: o.colgado,
  })
  const v = viento(g, o.sitio)
  let env: Envolvente | null = null
  const forzadoCol = perfilForzado(o, 'Columna de pórtico', advertencias)
  const forzadoDin = perfilForzado(o, 'Dintel de pórtico', advertencias)

  // Piso de inercia que impone el desplazamiento del alero. Aplica a la
  // columna Y al dintel: en un pórtico de base articulada el alero se mueve
  // sobre todo por la flexión del dintel, y rigidizar sólo la columna casi no
  // lo corrige. Medido en un pórtico de 30 m, triplicar la inercia de la
  // columna baja el desplazamiento un 27%; hacerlo en las dos barras, un 65%.
  let pisoIx = 0
  let elegidaCol = columna
  let elegidaDin = dintel

  /* ── Correas, que dan el peso que el pórtico necesita saber ── */

  const qCubiertaPermanente = (cargas.permanenteCubierta)
  const correaCubierta = dimensionarCorrea(
    o, g, 'Correa de cubierta',
    'Transmite la carga de la cubierta a los pórticos',
    qCubiertaPermanente, cargas.sobrecargaCubierta + cargas.nieve,
    Math.abs(v.cubiertaBarloventoSuccion) + v.presionInterna,
    sepCubiertaReal,
    nCorreasFaldon * 2 * (g.cantidadPorticos - 1),
    Math.round(g.separacionPorticos * 1000),
    o.limites.correaCubierta, false, advertencias,
  )

  const correaLateral = dimensionarCorrea(
    o, g, 'Correa de cierre lateral',
    'Sostiene el cierre lateral contra el viento',
    cargas.permanenteLateral, 0,
    Math.abs(v.paredBarlovento) + v.presionInterna,
    sepLateralReal,
    nCorreasLateral * 2 * (g.cantidadPorticos - 1),
    Math.round(g.separacionPorticos * 1000),
    o.limites.correaLateral, true, advertencias,
  )

  // El peso real de las correas de cubierta, repartido en la superficie.
  pesoCorreas = (correaCubierta.seccion.kgM * 9.81 / 1000) / sepCubiertaReal
  cargas = gravitatorias(g, o.sitio, {
    tipoCubierta: o.tipoCubierta, tipoCerramiento: o.tipoCerramiento,
    pesoCorreas, colgado: o.colgado,
  })

  /* ── El pórtico, iterando ── */

  for (let it = 0; it < MAX_ITERACIONES; it++) {
    iteraciones = it + 1
    const base = modeloPortico(g, columna, dintel, o.baseEmpotrada)

    const corridas: { combinacion: string; r: Resultado }[] = []
    for (const c of combos) {
      // Con viento hay que probar las dos presiones internas, porque cuál
      // empeora depende de si la cubierta está en succión o en presión.
      const internas = c.w !== 0 ? [true, false] : [true]
      for (const haciaAfuera of internas) {
        const m = cargar(base, g, c, cargas, v, haciaAfuera)
        corridas.push({
          combinacion: c.w !== 0 ? `${c.nombre}, presión interna ${haciaAfuera ? 'saliente' : 'entrante'}` : c.nombre,
          r: resolver(m),
        })
      }
    }

    env = envolver(corridas)

    // Longitudes de pandeo. En el plano del pórtico la columna pandea en su
    // altura; fuera del plano la atan las correas de cierre. El dintel está
    // atado fuera del plano por las correas de cubierta.
    const pandeoColumna: Pandeo = {
      lx: g.alturaAlero * 1000 * (o.baseEmpotrada ? 1.2 : 2.0),
      ly: sepLateralReal * 1000,
      lb: sepLateralReal * 1000,
    }
    const pandeoDintel: Pandeo = {
      lx: g.largoFaldon * 1000,
      ly: sepCubiertaReal * 1000,
      lb: sepCubiertaReal * 1000,
    }

    const solCol: Solicitacion = {
      n: env.porBarra[COL_IZQ].nMin,
      m: env.porBarra[COL_IZQ].m,
      v: env.porBarra[COL_IZQ].v,
      diagrama: env.porBarra[COL_IZQ].diagrama,
    }
    const solDin: Solicitacion = {
      n: env.porBarra[DIN_IZQ].nMin,
      m: env.porBarra[DIN_IZQ].m,
      v: env.porBarra[DIN_IZQ].v,
      diagrama: env.porBarra[DIN_IZQ].diagrama,
    }

    // Las dos barras se eligen entre las que ya cumplen el piso de inercia
    // que impuso el desplazamiento en las vueltas anteriores. Ese piso sólo
    // sube, nunca baja, y es lo que hace que el lazo converja en lugar de
    // oscilar entre un perfil que resiste pero se mueve y uno que no se mueve
    // pero sobra de resistencia.
    const conPiso = pisoIx > 0 ? listaPortico.filter((x) => x.ix >= pisoIx) : listaPortico
    const lista = conPiso.length > 0 ? conPiso : listaPortico
    const elCol = elegirSeccion(lista, acero, solCol, pandeoColumna)
    const elDin = elegirSeccion(lista, acero, solDin, pandeoDintel)

    elegidaCol = forzadoCol ?? elCol.elegida.seccion
    elegidaDin = forzadoDin ?? elDin.elegida.seccion

    /* ── Rigidez: el desplazamiento del alero ──────────────────
     *
     * La resistencia la decide cada barra por separado, pero el
     * desplazamiento del alero lo decide el pórtico entero: depende de la
     * rigidez de la columna Y del dintel a la vez. Por eso no puede quedar
     * como una verificación de después, hecha sobre perfiles ya elegidos; si
     * queda afuera del lazo, el motor elige por resistencia y recién al
     * final descubre que la nave se mueve demasiado.
     *
     * El desplazamiento de un pórtico es casi inversamente proporcional a la
     * inercia, así que si se pasó por un factor, la inercia que hace falta es
     * la actual por ese mismo factor. Es una estimación, pero el lazo la
     * corrige: se vuelve a resolver con el perfil nuevo y se mide de nuevo.
     */
    const derivaAdmisible = (g.alturaAlero * 1000) / o.limites.derivaColumna
    if (env.derivaMm > derivaAdmisible) {
      const factor = env.derivaMm / derivaAdmisible
      const ixNecesaria = Math.min(columna.ix, dintel.ix) * factor
      const masRigida = listaPortico.find((x) => x.ix >= ixNecesaria)
      if (masRigida) {
        pisoIx = Math.max(pisoIx, ixNecesaria)
        if (!forzadoCol && masRigida.kgM > elegidaCol.kgM) elegidaCol = masRigida
        if (!forzadoDin && masRigida.kgM > elegidaDin.kgM) elegidaDin = masRigida
      } else {
        // El límite no se alcanza con nada del catálogo. Igual se entrega la
        // sección más rígida que hay: dejar una liviana sería devolver una
        // estructura peor que la mejor posible, y el que recibe el cálculo
        // necesita ver cuán lejos queda el límite con el máximo disponible.
        const laMasRigida = listaPortico.reduce((a, b) => (b.ix > a.ix ? b : a))
        pisoIx = Math.max(pisoIx, laMasRigida.ix)
        if (!forzadoCol && laMasRigida.kgM > elegidaCol.kgM) elegidaCol = laMasRigida
        if (!forzadoDin && laMasRigida.kgM > elegidaDin.kgM) elegidaDin = laMasRigida
        advertencias.push(
          `El desplazamiento del alero da ${env.derivaMm.toFixed(0)} mm contra un límite de `
          + `${derivaAdmisible.toFixed(0)} mm (H/${o.limites.derivaColumna}), y ninguna sección del `
          + `catálogo tiene la inercia necesaria. Se adoptó la más rígida disponible `
          + `(${laMasRigida.nombre}). `
          + (o.baseEmpotrada
            ? 'Para cumplir el límite hay que acortar la luz, agregar columnas intermedias '
              + 'o aceptar un desplazamiento mayor.'
            : 'Empotrando las bases el desplazamiento baja a una fracción del actual; '
              + 'si no, hay que acortar la luz o aceptar un límite mayor.'),
        )
      }
    }

    const estable = elegidaCol === columna && elegidaDin === dintel
    columna = elegidaCol
    dintel = elegidaDin

    if (estable) break
    if (it === MAX_ITERACIONES - 1) {
      advertencias.push(
        'El dimensionado del pórtico no se estabilizó en ' + MAX_ITERACIONES
        + ' vueltas: los perfiles oscilan entre dos tamaños contiguos. '
        + 'Se tomó el último, que es el mayor de los dos.',
      )
    }
  }

  if (!env) throw new Error('No se pudo resolver el pórtico')

  /* ── Las verificaciones finales, con los perfiles definitivos ── */

  const pandeoColumna: Pandeo = {
    lx: g.alturaAlero * 1000 * (o.baseEmpotrada ? 1.2 : 2.0),
    ly: sepLateralReal * 1000,
    lb: sepLateralReal * 1000,
  }
  const pandeoDintel: Pandeo = {
    lx: g.largoFaldon * 1000,
    ly: sepCubiertaReal * 1000,
    lb: sepCubiertaReal * 1000,
  }

  const vCol = verificarBarra(columna, acero, {
    n: env.porBarra[COL_IZQ].nMin, m: env.porBarra[COL_IZQ].m,
    v: env.porBarra[COL_IZQ].v, diagrama: env.porBarra[COL_IZQ].diagrama,
  }, pandeoColumna)
  vCol.verificaciones.push(verFlecha(
    'Desplazamiento del alero', env.derivaMm, g.alturaAlero * 1000, o.limites.derivaColumna,
  ))

  const vDin = verificarBarra(dintel, acero, {
    n: env.porBarra[DIN_IZQ].nMin, m: env.porBarra[DIN_IZQ].m,
    v: env.porBarra[DIN_IZQ].v, diagrama: env.porBarra[DIN_IZQ].diagrama,
  }, pandeoDintel)
  vDin.verificaciones.push(verFlecha(
    'Flecha en la cumbrera', env.flechaDintelMm, g.luz * 1000, o.limites.dintel,
  ))

  const relCol = Math.max(...vCol.verificaciones.map((x) => x.relacion))
  const relDin = Math.max(...vDin.verificaciones.map((x) => x.relacion))

  const largoColumna = Math.round(g.alturaAlero * 1000)
  const largoDintel = Math.round(g.largoFaldon * 1000)

  const elementos: ElementoDimensionado[] = [
    {
      rol: 'Columna de pórtico',
      funcion: `Lleva la carga de la nave a la fundación. Base ${o.baseEmpotrada ? 'empotrada' : 'articulada'}.`,
      cantidad: g.cantidadPorticos * 2,
      largoMm: largoColumna,
      seccion: columna, acero,
      verificaciones: vCol.verificaciones,
      relacionMaxima: Number(relCol.toPrecision(4)),
      verifica: vCol.verificaciones.every((x) => x.verifica),
      determinante: vCol.verificaciones.find((x) => x.relacion === relCol)?.concepto ?? '',
      combinacion: env.porBarra[COL_IZQ].combinacion,
      pesoKg: Number((columna.kgM * (largoColumna / 1000) * g.cantidadPorticos * 2).toFixed(1)),
      alternativas: [],
      impuesto: !!forzadoCol,
    },
    {
      rol: 'Dintel de pórtico',
      funcion: 'Salva la luz entre columnas y recibe las correas de cubierta.',
      cantidad: g.cantidadPorticos * 2,
      largoMm: largoDintel,
      seccion: dintel, acero,
      verificaciones: vDin.verificaciones,
      relacionMaxima: Number(relDin.toPrecision(4)),
      verifica: vDin.verificaciones.every((x) => x.verifica),
      determinante: vDin.verificaciones.find((x) => x.relacion === relDin)?.concepto ?? '',
      combinacion: env.porBarra[DIN_IZQ].combinacion,
      pesoKg: Number((dintel.kgM * (largoDintel / 1000) * g.cantidadPorticos * 2).toFixed(1)),
      alternativas: [],
      impuesto: !!forzadoDin,
    },
    correaCubierta,
    correaLateral,
  ]

  /* ── Arriostramiento: el viento que empuja la nave a lo largo ── */

  elementos.push(...arriostramiento(o, g, v, advertencias))

  /* ── Despiece ── */

  const despiece = armarDespiece(elementos)
  const pesoEstructuraKg = elementos.reduce((s, e) => s + e.pesoKg, 0)

  const supuestos = [
    `Separación de pórticos: ${g.separacionPorticos.toFixed(2)} m (${g.cantidadPorticos} pórticos en ${g.largo} m).`,
    `Separación real de correas de cubierta: ${sepCubiertaReal.toFixed(2)} m `
    + `(${nCorreasFaldon} correas por faldón, para salvar ${g.largoFaldon.toFixed(2)} m).`,
    `Separación real de correas de cierre: ${sepLateralReal.toFixed(2)} m (${nCorreasLateral} por paño).`,
    `Tensores de correa: ${o.tensoresPorTramo} por tramo.`,
    `Base de columna ${o.baseEmpotrada ? 'empotrada' : 'articulada'}; `
    + `longitud de pandeo en el plano ${(pandeoColumna.lx / 1000).toFixed(2)} m `
    + `(k = ${o.baseEmpotrada ? '1,2' : '2,0'}).`,
    'Correas tomadas como simplemente apoyadas entre pórticos, sin aprovechar el solape.',
    `Acero del pórtico ${acero.nombre} (Fy = ${acero.fy} MPa); correas ${(ACEROS[o.aceroCorrea] ?? aceroPorDefecto('Perfil C')).nombre}.`,
    `Factor de mayoración del viento adoptado: ${o.factorViento.toFixed(1).replace('.', ',')}.`,
    `Peso de correas realimentado al pórtico: ${pesoCorreas.toFixed(3)} kN/m².`,
    'Las uniones, las placas de base y las fundaciones no se dimensionan acá.',
  ]

  if (!elementos.every((e) => e.verifica)) {
    advertencias.push(
      'Hay elementos que no verifican con el catálogo disponible: '
      + elementos.filter((e) => !e.verifica).map((e) => e.rol).join(', ')
      + '. Hay que ampliar las familias de perfiles, cambiar el esquema o reducir la luz.',
    )
  }

  const superficie = g.luz * g.largo

  // El lazo puede llegar a la misma conclusión en varias vueltas; decirla una
  // vez alcanza.
  const unicas = [...new Set(advertencias)]

  return {
    opciones: o,
    geometria: g,
    cargas,
    viento: v,
    combinaciones: combos,
    elementos,
    despiece,
    pesoEstructuraKg: Number(pesoEstructuraKg.toFixed(1)),
    kgPorM2: Number((pesoEstructuraKg / superficie).toFixed(2)),
    iteraciones,
    advertencias: unicas,
    supuestos,
    verifica: elementos.every((e) => e.verifica),
  }
}

/* ─── Arriostramiento ─────────────────────────────────────────── */

/**
 * Cruces de San Andrés y riostras.
 *
 * El pórtico plano resiste el viento que entra de costado, pero no el que
 * empuja la nave a lo largo: eso lo toma el arriostramiento, que lleva la
 * fuerza del frontón hasta las bases. Se dimensionan como barras traccionadas
 * —la diagonal comprimida de una cruz pandea y se desentiende, y la
 * traccionada toma todo— que es como se calculan y como se montan.
 */
function arriostramiento(
  o: OpcionesCalculo, g: GeometriaDerivada, v: ReturnType<typeof viento>,
  advertencias: string[],
): ElementoDimensionado[] {
  const acero = ACEROS['F-24']

  // Fuerza longitudinal total sobre el frontón: la presión de barlovento más
  // la succión de sotavento, sobre el área del frente.
  const areaFrente = g.luz * g.alturaAlero + (g.luz / 2) * (g.alturaCumbrera - g.alturaAlero)
  const presionLongitudinal = Math.abs(v.paredBarlovento) + Math.abs(v.paredSotavento)
  const fuerzaTotal = o.factorViento * presionLongitudinal * areaFrente // kN

  // La diagonal del paño: separación de pórticos por altura de columna.
  const largoDiagonal = Math.hypot(g.separacionPorticos, g.alturaAlero)
  const cosDiagonal = g.separacionPorticos / largoDiagonal

  const lista = candidatas(['Barra lisa AL 220', 'Ángulo alas iguales'])
    .filter((s) => s.a > 0)
  const vanos = Math.max(1, g.cantidadPorticos - 1)

  /*
   * Cuántos paños arriostrar no es un dato del proyecto, es resultado del
   * cálculo: con la fuerza del frontón repartida entre pocos paños, ninguna
   * diagonal del catálogo alcanza. Así que se arranca con un paño por plano
   * —el mínimo que hace trabajar al arriostramiento— y se van agregando pares
   * hasta que la diagonal verifica. Es lo que hace el que calcula a mano, y
   * tiene una ventaja sobre poner una diagonal enorme: repartir la fuerza
   * entre más paños también alivia las bases que la reciben.
   */
  const forzada = perfilForzado(o, 'Diagonal de cruz de San Andrés', advertencias)
  let paniosPorPlano = 1
  let elegida = forzada ?? lista[lista.length - 1]
  let traccionDiagonal = 0
  let encontro = false

  while (paniosPorPlano <= vanos) {
    const porPanio = fuerzaTotal / 2 / paniosPorPlano
    traccionDiagonal = (porPanio / cosDiagonal) * 1000 // N
    const sirve = forzada && 0.9 * acero.fy * forzada.a >= traccionDiagonal
      ? forzada
      : forzada ? undefined : lista.find((s) => 0.9 * acero.fy * s.a >= traccionDiagonal)
    if (sirve) { elegida = sirve; encontro = true; break }
    paniosPorPlano++
  }

  const vs = [
    verificarBarra(elegida, acero, { n: traccionDiagonal, m: 0, v: 0 },
      { lx: largoDiagonal * 1000, ly: largoDiagonal * 1000 }).verificaciones[0],
  ]
  const rel = vs[0].relacion

  if (!encontro) {
    advertencias.push(
      'Ni arriostrando todos los paños alcanza una diagonal del catálogo para el viento '
      + 'longitudinal. Hay que resolver el arriostramiento con otra sección —un tubo o un '
      + 'perfil armado— o repartir la fuerza del frontón con columnas intermedias.',
    )
  }

  // Dos diagonales por paño (la cruz) y dos planos laterales.
  const cantidad = paniosPorPlano * 2 * 2

  return [{
    rol: 'Diagonal de cruz de San Andrés',
    funcion: 'Lleva a las bases el viento que empuja la nave en el sentido del largo.',
    cantidad,
    largoMm: Math.round(largoDiagonal * 1000),
    seccion: elegida,
    acero,
    verificaciones: vs,
    relacionMaxima: Number(rel.toPrecision(4)),
    verifica: vs[0].verifica,
    determinante: 'Tracción',
    combinacion: `${o.factorViento.toFixed(1).replace('.', ',')} W longitudinal, `
      + `repartido entre ${paniosPorPlano} paño${paniosPorPlano === 1 ? '' : 's'} por plano`,
    pesoKg: Number((elegida.kgM * largoDiagonal * cantidad).toFixed(1)),
    alternativas: [],
    impuesto: !!forzada,
  }]
}

/* ─── Despiece ────────────────────────────────────────────────── */

const SUBCONJUNTO: Record<string, string> = {
  'Columna de pórtico': 'ESTRUCTURA PRINCIPAL',
  'Dintel de pórtico': 'ESTRUCTURA PRINCIPAL',
  'Correa de cubierta': 'CORREAS DE CUBIERTA',
  'Correa de cierre lateral': 'CORREAS Y CIERRE LATERAL',
  'Diagonal de cruz de San Andrés': 'ARRIOSTRAMIENTO',
}

function armarDespiece(elementos: ElementoDimensionado[]): LineaDespiece[] {
  return elementos.map((e) => {
    const pesoUnitario = (e.seccion.kgM * e.largoMm) / 1000
    return {
      subconjunto: SUBCONJUNTO[e.rol] ?? 'ESTRUCTURA',
      // La designación del catálogo sólo se agrega cuando dice algo distinto
      // del nombre corto: en el perfil W es la de pulgadas y libras por pie,
      // que es con la que se le pide al proveedor; en el conformado es la
      // misma y repetirla no aporta.
      descripcion: e.seccion.designacion === e.seccion.nombre
        ? `${e.rol} — ${e.seccion.nombre}`
        : `${e.rol} — ${e.seccion.nombre} (${e.seccion.designacion})`,
      // El perfil va con el nombre corto, que es como lo nombra el que
      // compra y el que corta. La designación del catálogo —que en el perfil
      // W viene en pulgadas y libras por pie— queda en la descripción: sirve
      // para pedirlo al proveedor, pero nadie la usa para identificarlo.
      perfil: e.seccion.nombre,
      unidad: 'u',
      cantidad: e.cantidad,
      largoMm: e.largoMm,
      pesoUnitarioKg: Number(pesoUnitario.toFixed(2)),
      pesoTotalKg: Number((pesoUnitario * e.cantidad).toFixed(1)),
      origen: `${e.rol}: ${e.seccion.nombre}, ${e.determinante} con relación ${e.relacionMaxima}`,
    }
  })
}

export { buscar as buscarSeccion }
