// Verificación de barras según el Reglamento CIRSOC 301, Proyecto, Cálculo y
// Ejecución de Estructuras de Acero para Edificios, en su método de los
// estados límites.
//
// Las expresiones son las de los capítulos D (tracción), E (compresión),
// F (flexión y corte) y H (solicitaciones combinadas). Cada verificación
// devuelve, además del resultado, el artículo del que sale y los valores
// intermedios: el que firma el cálculo tiene que poder seguir el número hasta
// el reglamento, y un resultado sin su derivación no se puede revisar.
//
// LO QUE ACÁ NO SE VERIFICA, y por lo tanto queda para la comprobación del
// ingeniero:
//
//   - Las uniones. Soldaduras, bulones, chapas de nudo y placas de base no se
//     dimensionan. El reglamento les dedica el capítulo J entero y dependen
//     de decisiones de detalle que no están en la cotización.
//   - La rotura en la sección neta de las barras traccionadas, que depende de
//     cómo se agujerea para empalmar.
//   - El pandeo local de secciones esbeltas por el Apéndice F. Acá se detecta
//     que la sección no es compacta y se avisa, pero la resistencia se toma
//     con el módulo elástico, que es conservador y no sustituye la
//     verificación.
//   - El pandeo lateral de perfiles conformados por el CIRSOC 303, que tiene
//     sus propias expresiones de sección efectiva.
//   - Las acciones sísmicas del INPRES-CIRSOC 103.
//   - Las fundaciones.

import { E, G, type Acero, type Seccion } from './secciones'

/* ─── Coeficientes de resistencia, CIRSOC 301 ─────────────────── */

export const PHI = {
  /** Tracción por fluencia en la sección bruta. */
  traccion: 0.90,
  /** Compresión. */
  compresion: 0.85,
  /** Flexión. */
  flexion: 0.90,
  /** Corte. */
  corte: 0.90,
} as const

/* ─── El resultado de una verificación ────────────────────────── */

export interface Verificacion {
  concepto: string
  /** El artículo del reglamento del que sale la expresión. */
  articulo: string
  /** Lo que se le pide a la barra. */
  demanda: number
  /** Lo que la barra resiste. */
  capacidad: number
  unidad: string
  /** Demanda sobre capacidad. Uno es el límite. */
  relacion: number
  verifica: boolean
  /** Los valores intermedios, para que el número se pueda seguir. */
  detalle: string
}

function armar(
  concepto: string, articulo: string, demanda: number, capacidad: number,
  unidad: string, detalle: string,
): Verificacion {
  const relacion = capacidad > 0 ? demanda / capacidad : demanda > 0 ? Infinity : 0
  return {
    concepto, articulo,
    demanda: Number(demanda.toPrecision(6)),
    capacidad: Number(capacidad.toPrecision(6)),
    unidad,
    relacion: Number(relacion.toPrecision(4)),
    verifica: relacion <= 1.0,
    detalle,
  }
}

/**
 * Una verificación armada a mano, para los casos que no entran en ninguna de
 * las funciones de este archivo.
 */
export function verificacionLibre(
  concepto: string, articulo: string, demanda: number, capacidad: number,
  unidad: string, detalle: string,
): Verificacion {
  return armar(concepto, articulo, demanda, capacidad, unidad, detalle)
}

/* ─── Esbeltez de los elementos de la sección ─────────────────── */

export interface Esbeltez {
  compacta: boolean
  /** Lo que no cumple el límite de sección compacta. */
  avisos: string[]
}

/**
 * Clasificación de la sección según la Tabla B5-1 del CIRSOC 301.
 *
 * Interesa saber si es compacta porque de eso depende poder contar con el
 * momento plástico. Casi todos los laminados en acero F-24 lo son; los
 * conformados de chapa fina, ninguno.
 */
export function clasificar(s: Seccion, acero: Acero): Esbeltez {
  const avisos: string[] = []
  const raiz = Math.sqrt(E / acero.fy)

  if (s.tipo === 'doble_t' || s.tipo === 'canal_laminado') {
    const alaLibre = s.tipo === 'doble_t' ? s.bf / (2 * s.tf) : s.bf / s.tf
    const limAla = 0.38 * raiz
    if (alaLibre > limAla) {
      avisos.push(`ala con b/t = ${alaLibre.toFixed(1)}, por encima del límite compacto ${limAla.toFixed(1)}`)
    }
    const alma = (s.d - 2 * s.tf) / s.tw
    const limAlma = 3.76 * raiz
    if (alma > limAlma) {
      avisos.push(`alma con h/t = ${alma.toFixed(1)}, por encima del límite compacto ${limAlma.toFixed(1)}`)
    }
  }

  if (s.tipo === 'tubo') {
    const pared = s.bf / s.tw
    const lim = 1.12 * raiz
    if (pared > lim) {
      avisos.push(`pared con b/t = ${pared.toFixed(1)}, por encima del límite compacto ${lim.toFixed(1)}`)
    }
  }

  if (s.tipo === 'canal_conformado') {
    avisos.push('perfil conformado en frío: la sección efectiva se verifica por el CIRSOC 303')
  }

  return { compacta: avisos.length === 0, avisos }
}

/* ─── Capítulo D: tracción ────────────────────────────────────── */

export function traccion(s: Seccion, acero: Acero, pu: number): Verificacion {
  const pn = acero.fy * s.a
  return armar(
    'Tracción', 'CIRSOC 301, art. D1',
    Math.abs(pu) / 1000, (PHI.traccion * pn) / 1000, 'kN',
    `fluencia en la sección bruta: φt·Fy·Ag = 0,90 · ${acero.fy} MPa · ${(s.a / 100).toFixed(1)} cm² `
    + `= ${(PHI.traccion * pn / 1000).toFixed(1)} kN. No incluye la rotura en la sección neta.`,
  )
}

/* ─── Capítulo E: compresión ──────────────────────────────────── */

export interface Pandeo {
  /** Longitud de pandeo en el plano del pórtico, mm. */
  lx: number
  /** Longitud de pandeo fuera del plano, mm. */
  ly: number
  /** Factor de longitud efectiva en el plano. */
  kx?: number
  /** Factor de longitud efectiva fuera del plano. */
  ky?: number
  /**
   * Longitud no arriostrada del ala comprimida, mm. Suele coincidir con `ly`,
   * porque lo que ata la barra fuera del plano es lo mismo que le sujeta el
   * ala —las correas, el cierre, las cruces—, pero no siempre: un dintel con
   * el ala inferior comprimida bajo succión de viento puede tener la correa
   * arriba y nada abajo.
   */
  lb?: number
}

export function compresion(s: Seccion, acero: Acero, pu: number, p: Pandeo): Verificacion {
  const kx = p.kx ?? 1
  const ky = p.ky ?? 1
  const esbX = (kx * p.lx) / s.rx
  const esbY = (ky * p.ly) / s.ry
  const esbeltez = Math.max(esbX, esbY)
  const eje = esbX >= esbY ? 'en el plano' : 'fuera del plano'

  // λc, parámetro de esbeltez del art. E2
  const lambdaC = (esbeltez / Math.PI) * Math.sqrt(acero.fy / E)
  const fcr = lambdaC <= 1.5
    ? Math.pow(0.658, lambdaC ** 2) * acero.fy
    : (0.877 / lambdaC ** 2) * acero.fy
  const pn = fcr * s.a

  const v = armar(
    'Compresión', 'CIRSOC 301, art. E2',
    Math.abs(pu) / 1000, (PHI.compresion * pn) / 1000, 'kN',
    `esbeltez determinante kL/r = ${esbeltez.toFixed(0)} (${eje}); `
    + `λc = ${lambdaC.toFixed(3)}; Fcr = ${fcr.toFixed(0)} MPa; `
    + `φc·Pn = 0,85 · ${fcr.toFixed(0)} MPa · ${(s.a / 100).toFixed(1)} cm² = ${(PHI.compresion * pn / 1000).toFixed(1)} kN.`,
  )

  // El reglamento recomienda no pasar de 200 en barras comprimidas: más allá
  // la barra es tan flexible que el montaje la deforma antes de cargarla.
  if (esbeltez > 200) {
    v.detalle += ` ATENCIÓN: kL/r = ${esbeltez.toFixed(0)} supera el valor 200 recomendado para barras comprimidas.`
    v.verifica = false
  }
  return v
}

/* ─── Capítulo F: flexión ─────────────────────────────────────── */

export interface Flexion {
  /** Longitud no arriostrada lateralmente del ala comprimida, mm. */
  lb: number
  /** Factor de modificación por la forma del diagrama de momentos. */
  cb?: number
}

/**
 * Cb, factor que reconoce que un tramo con momento variable pandea para una
 * carga mayor que el mismo tramo con momento constante.
 *
 * Expresión del art. F1 con los momentos en los cuartos del tramo. Tomar
 * Cb = 1 siempre es admisible y conservador, pero penaliza mucho al dintel,
 * donde el momento cambia de signo a lo largo del tramo.
 */
export function calcularCb(momentos: number[]): number {
  if (momentos.length < 5) return 1
  const abs = momentos.map(Math.abs)
  const mMax = Math.max(...abs)
  if (mMax === 0) return 1
  const n = momentos.length - 1
  const en = (f: number) => abs[Math.round(n * f)]
  const cb = (12.5 * mMax) / (2.5 * mMax + 3 * en(0.25) + 4 * en(0.5) + 3 * en(0.75))
  return Math.min(Math.max(cb, 1), 2.3)
}

/**
 * Momento crítico de pandeo lateral torsional elástico.
 *
 * Es la expresión de la energía: el primer término es la rigidez torsional de
 * Saint-Venant y el segundo la de alabeo. Para un tubo, con Cw nulo, queda
 * sólo el primero, que es justamente por qué un tubo no tiene problema de
 * pandeo lateral.
 */
function momentoCritico(s: Seccion, lb: number, cb: number): number {
  const a = E * s.iy * G * s.j
  const b = ((Math.PI * E) / lb) ** 2 * s.iy * s.cw
  return (cb * Math.PI / lb) * Math.sqrt(a + b)
}

export interface ResultadoFlexion {
  verificacion: Verificacion
  /** Momento nominal, N·mm. */
  mn: number
  mp: number
  lp: number
  lr: number
  /** Qué estado límite gobierna. */
  gobierna: 'plastificación' | 'pandeo lateral inelástico' | 'pandeo lateral elástico'
}

export function flexion(
  s: Seccion, acero: Acero, mu: number, f: Flexion, soldado = false,
): ResultadoFlexion {
  const cb = f.cb ?? 1
  const mp = Math.min(acero.fy * s.zx, 1.5 * acero.fy * s.sx)

  // Lp: a partir de esta longitud el ala comprimida ya no alcanza a
  // plastificar antes de pandear.
  const lp = 1.76 * s.ry * Math.sqrt(E / acero.fy)

  // Tensión residual de laminación o de soldadura, art. F1
  const fr = soldado ? 114 : 69
  const fl = Math.max(acero.fy - fr, 0)
  const mr = fl * s.sx

  // Lr: a partir de acá el pandeo es elástico. Se obtiene de igualar el
  // momento crítico elástico a Mr.
  let lr = lp
  if (s.cw > 0 || s.j > 0) {
    // La ecuación Mcr(Lr) = Mr no se despeja; se resuelve por bisección, que
    // para una función monótona decreciente converge en treinta vueltas.
    let bajo = lp
    let alto = lp
    while (momentoCritico(s, alto, 1) > mr && alto < 1e6) alto *= 2
    for (let i = 0; i < 60; i++) {
      const medio = (bajo + alto) / 2
      if (momentoCritico(s, medio, 1) > mr) bajo = medio
      else alto = medio
    }
    lr = (bajo + alto) / 2
  }

  let mn: number
  let gobierna: ResultadoFlexion['gobierna']
  if (s.tipo === 'tubo') {
    // Sección cerrada: no pandea lateralmente.
    mn = mp
    gobierna = 'plastificación'
  } else if (f.lb <= lp) {
    mn = mp
    gobierna = 'plastificación'
  } else if (f.lb <= lr) {
    mn = Math.min(cb * (mp - (mp - mr) * ((f.lb - lp) / (lr - lp))), mp)
    gobierna = 'pandeo lateral inelástico'
  } else {
    mn = Math.min(momentoCritico(s, f.lb, cb), mp)
    gobierna = 'pandeo lateral elástico'
  }

  // Si la sección no es compacta no se puede contar con el momento plástico.
  // Tomar el elástico es conservador y se avisa.
  const clase = clasificar(s, acero)
  let nota = ''
  if (!clase.compacta && gobierna === 'plastificación') {
    const elastico = acero.fy * s.sx
    if (elastico < mn) {
      mn = elastico
      nota = ` La sección no es compacta (${clase.avisos.join('; ')}), `
        + 'así que se toma el momento elástico Fy·Sx y queda pendiente la verificación del pandeo local.'
    }
  }

  const verificacion = armar(
    'Flexión', 'CIRSOC 301, art. F1',
    Math.abs(mu) / 1e6, (PHI.flexion * mn) / 1e6, 'kNm',
    `Lb = ${(f.lb / 1000).toFixed(2)} m; Lp = ${(lp / 1000).toFixed(2)} m; Lr = ${(lr / 1000).toFixed(2)} m; `
    + `Cb = ${cb.toFixed(2)}; gobierna ${gobierna}; Mp = ${(mp / 1e6).toFixed(1)} kNm; `
    + `φb·Mn = 0,90 · ${(mn / 1e6).toFixed(1)} = ${(PHI.flexion * mn / 1e6).toFixed(1)} kNm.${nota}`,
  )

  return { verificacion, mn, mp, lp, lr, gobierna }
}

/* ─── Capítulo F2: corte ──────────────────────────────────────── */

export function corte(s: Seccion, acero: Acero, vu: number): Verificacion {
  const hSobreTw = s.tipo === 'tubo' ? s.d / s.tw : (s.d - 2 * s.tf) / s.tw
  const limite = 2.45 * Math.sqrt(E / acero.fy)
  let vn = 0.6 * acero.fy * s.aw
  let nota = ''
  if (hSobreTw > limite) {
    // Alma esbelta: el corte lo limita el pandeo del alma, no la fluencia.
    const lim2 = 3.07 * Math.sqrt(E / acero.fy)
    if (hSobreTw <= lim2) {
      vn = 0.6 * acero.fy * s.aw * (limite / hSobreTw)
    } else {
      vn = (4.52 * E * s.aw) / hSobreTw ** 2
    }
    nota = ` El alma es esbelta (h/tw = ${hSobreTw.toFixed(0)} > ${limite.toFixed(0)}): `
      + 'gobierna el pandeo del alma y conviene verificar si necesita rigidizadores.'
  }
  return armar(
    'Corte', 'CIRSOC 301, art. F2',
    Math.abs(vu) / 1000, (PHI.corte * vn) / 1000, 'kN',
    `h/tw = ${hSobreTw.toFixed(0)}; Aw = ${(s.aw / 100).toFixed(1)} cm²; `
    + `φv·Vn = ${(PHI.corte * vn / 1000).toFixed(1)} kN.${nota}`,
  )
}

/* ─── Capítulo H: axil y flexión combinados ───────────────────── */

export function interaccion(
  pu: number, phiPn: number, mu: number, phiMn: number,
): Verificacion {
  const p = phiPn > 0 ? Math.abs(pu) / phiPn : 0
  const m = phiMn > 0 ? Math.abs(mu) / phiMn : 0

  // Las dos expresiones del art. H1 según cuánto pesa el axil.
  const usa89 = p >= 0.2
  const valor = usa89 ? p + (8 / 9) * m : p / 2 + m
  const formula = usa89
    ? `Pu/(φPn) + 8/9 · Mu/(φbMn) = ${p.toFixed(3)} + 8/9 · ${m.toFixed(3)}`
    : `Pu/(2φPn) + Mu/(φbMn) = ${p.toFixed(3)}/2 + ${m.toFixed(3)}`

  return armar(
    'Interacción axil-flexión', `CIRSOC 301, art. H1.1 (${usa89 ? 'a' : 'b'})`,
    valor, 1.0, '',
    `${formula} = ${valor.toFixed(3)} ≤ 1,00. `
    + `El axil aporta ${(p * 100).toFixed(0)}% y la flexión ${(m * 100).toFixed(0)}%.`,
  )
}

/* ─── Estados límites de servicio: flechas ────────────────────── */

/**
 * Las flechas no las fija el CIRSOC 301 con un número: el reglamento pide
 * que no perjudiquen el uso ni la apariencia y remite al proyectista. Los
 * límites de acá son los de uso corriente en naves industriales, y están
 * expuestos como parámetro justamente porque son una decisión de proyecto y
 * no una obligación reglamentaria.
 */
export const LIMITES_FLECHA = {
  /** Correa de cubierta, bajo sobrecarga. */
  correaCubierta: 180,
  /** Dintel de pórtico, bajo la combinación de servicio. */
  dintel: 200,
  /** Correa de cierre lateral, bajo viento. */
  correaLateral: 120,
  /** Desplazamiento horizontal del alero, sobre la altura de la columna. */
  derivaColumna: 150,
} as const

export function flecha(
  concepto: string, flechaMm: number, luzMm: number, divisor: number,
): Verificacion {
  const admisible = luzMm / divisor
  return armar(
    concepto, 'Estado límite de servicio (límite de proyecto)',
    Math.abs(flechaMm), admisible, 'mm',
    `flecha ${Math.abs(flechaMm).toFixed(1)} mm contra el límite adoptado L/${divisor} `
    + `= ${(luzMm / 1000).toFixed(2)} m / ${divisor} = ${admisible.toFixed(1)} mm. `
    + 'El CIRSOC 301 no fija un valor: lo adopta el proyectista.',
  )
}

/* ─── Verificar una barra completa ────────────────────────────── */

export interface Solicitacion {
  /** Axil, N. Negativo comprime. */
  n: number
  /** Momento flector, N·mm. */
  m: number
  /** Corte, N. */
  v: number
  /** Momentos a lo largo del tramo, para calcular Cb. */
  diagrama?: number[]
}

export interface BarraVerificada {
  seccion: Seccion
  acero: Acero
  verificaciones: Verificacion[]
  /** La relación demanda/capacidad más alta de todas. */
  relacionMaxima: number
  verifica: boolean
  /** Qué verificación es la que más aprieta. */
  determinante: string
}

export function verificarBarra(
  s: Seccion, acero: Acero, sol: Solicitacion, p: Pandeo, soldado = false,
): BarraVerificada {
  const verificaciones: Verificacion[] = []

  const comprimida = sol.n < 0
  const vAxil = comprimida
    ? compresion(s, acero, sol.n, p)
    : traccion(s, acero, sol.n)
  verificaciones.push(vAxil)

  const cb = sol.diagrama ? calcularCb(sol.diagrama) : 1
  const fx = flexion(s, acero, sol.m, { lb: p.lb ?? p.ly, cb }, soldado)
  verificaciones.push(fx.verificacion)
  verificaciones.push(corte(s, acero, sol.v))

  if (Math.abs(sol.n) > 0 && Math.abs(sol.m) > 0) {
    verificaciones.push(interaccion(
      sol.n / 1000, vAxil.capacidad, sol.m / 1e6, (PHI.flexion * fx.mn) / 1e6,
    ))
  }

  const relacionMaxima = Math.max(...verificaciones.map((v) => v.relacion))
  const determinante = verificaciones.find((v) => v.relacion === relacionMaxima)?.concepto ?? ''

  return {
    seccion: s,
    acero,
    verificaciones,
    relacionMaxima: Number(relacionMaxima.toPrecision(4)),
    verifica: verificaciones.every((v) => v.verifica),
    determinante,
  }
}

/* ─── Elegir la sección ───────────────────────────────────────── */

/**
 * La más liviana de las candidatas que verifica.
 *
 * Las candidatas vienen ordenadas por peso, así que la primera que pasa todas
 * las verificaciones es la respuesta. Si ninguna pasa, se devuelve la más
 * pesada con el detalle de qué le faltó: decir "ninguna verifica" sin decir
 * por cuánto no sirve para nada.
 */
export interface Eleccion {
  elegida: BarraVerificada
  /** Cuántas candidatas se descartaron antes. */
  descartadas: number
  /** Las tres siguientes, para que se pueda elegir otra a mano. */
  alternativas: BarraVerificada[]
  encontro: boolean
}

export function elegirSeccion(
  candidatas: Seccion[], acero: Acero, sol: Solicitacion, p: Pandeo, soldado = false,
): Eleccion {
  if (candidatas.length === 0) throw new Error('No hay secciones candidatas para dimensionar')

  const probadas: BarraVerificada[] = []
  for (const s of candidatas) {
    const v = verificarBarra(s, acero, sol, p, soldado)
    probadas.push(v)
    if (v.verifica) {
      const resto = candidatas
        .slice(candidatas.indexOf(s) + 1, candidatas.indexOf(s) + 4)
        .map((o) => verificarBarra(o, acero, sol, p, soldado))
      return { elegida: v, descartadas: probadas.length - 1, alternativas: resto, encontro: true }
    }
  }

  // Ninguna verifica: se devuelve la que menos lejos quedó.
  const mejor = probadas.reduce((a, b) => (b.relacionMaxima < a.relacionMaxima ? b : a))
  return { elegida: mejor, descartadas: probadas.length, alternativas: [], encontro: false }
}
