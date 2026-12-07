// Análisis de pórticos planos por el método directo de rigidez.
//
// POR QUÉ UN SOLVER Y NO FÓRMULAS DE TABLA. Un pórtico a dos aguas con las
// columnas empotradas y la cumbrera continua no tiene solución de tabla que
// sirva para cualquier geometría: el reparto de momentos entre la columna y
// el dintel depende de la relación de rigideces, que a su vez depende de los
// perfiles que todavía no se eligieron. Las fórmulas aproximadas obligan a
// suponer esa relación. Resolver la matriz no obliga a suponer nada: se
// arranca con un perfil tanteado, se resuelve, se dimensiona, y si el perfil
// cambió se vuelve a resolver con el nuevo. Dos o tres vueltas y converge.
//
// La barra es la clásica de pórtico plano: tres grados de libertad por nudo
// —dos corrimientos y un giro— con rigidez axial y flexional, sin deformación
// por corte. Para naves de estas proporciones el corte aporta menos del uno
// por ciento de la flecha, así que no se incluye.
//
// UNIDADES: N y mm, consistentes con el resto del cálculo.

/* ─── El modelo ───────────────────────────────────────────────── */

export interface Nudo {
  /** mm */
  x: number
  /** mm */
  y: number
  /** Qué grados de libertad están impedidos. */
  apoyo?: { x?: boolean; y?: boolean; giro?: boolean }
}

export interface Barra {
  /** Índice del nudo inicial. */
  a: number
  /** Índice del nudo final. */
  b: number
  /** Área, mm². */
  area: number
  /** Momento de inercia en el plano del pórtico, mm⁴. */
  inercia: number
  /** Módulo de elasticidad, MPa. */
  e: number
  /** Para poder identificarla en los resultados. */
  rol: string
  /** Articulada en los extremos: sólo toma axil (barra de reticulado). */
  articulada?: boolean
}

export interface CargaDistribuida {
  barra: number
  /**
   * Intensidad en N/mm, perpendicular al eje de la barra, en el sentido
   * positivo del eje local y (el que resulta de girar el eje de la barra 90°
   * en sentido antihorario).
   */
  perpendicular?: number
  /** Intensidad en N/mm, a lo largo del eje de la barra. */
  axial?: number
}

export interface CargaNodal {
  nudo: number
  /** N */
  fx?: number
  /** N */
  fy?: number
  /** N·mm */
  momento?: number
}

export interface Modelo {
  nudos: Nudo[]
  barras: Barra[]
  distribuidas: CargaDistribuida[]
  nodales: CargaNodal[]
}

/* ─── Los resultados ──────────────────────────────────────────── */

export interface EsfuerzoEstacion {
  /** Distancia desde el nudo inicial, mm. */
  x: number
  /** Axil, N. Positivo tracción. */
  n: number
  /** Corte, N. */
  v: number
  /** Momento flector, N·mm. */
  m: number
}

export interface ResultadoBarra {
  rol: string
  /** Largo de la barra, mm. */
  largo: number
  estaciones: EsfuerzoEstacion[]
  /** El mayor momento en valor absoluto, N·mm. */
  mMax: number
  /** El mayor corte en valor absoluto, N. */
  vMax: number
  /** El axil más comprimido, N (negativo o cero). */
  nMin: number
  /** El axil más traccionado, N (positivo o cero). */
  nMax: number
}

export interface Resultado {
  /** Corrimientos por nudo: [dx, dy, giro], en mm y radianes. */
  corrimientos: { dx: number; dy: number; giro: number }[]
  barras: ResultadoBarra[]
  /** Reacciones por nudo, en N y N·mm. Cero donde no hay apoyo. */
  reacciones: { fx: number; fy: number; momento: number }[]
}

/* ─── Álgebra ─────────────────────────────────────────────────── */

/**
 * Resuelve K·u = f por eliminación de Gauss con pivoteo parcial.
 *
 * El pivoteo no es un lujo: la matriz de un pórtico mezcla rigideces axiales
 * y flexionales que difieren en varios órdenes de magnitud, y sin pivoteo la
 * eliminación pierde cifras justamente en las filas de los giros.
 */
function multiplicar(a: number[][], b: number[][]): number[][] {
  const n = a.length
  const p = b[0].length
  const q = b.length
  const r = Array.from({ length: n }, () => new Array<number>(p).fill(0))
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < q; k++) {
      const aik = a[i][k]
      if (aik === 0) continue
      for (let j = 0; j < p; j++) r[i][j] += aik * b[k][j]
    }
  }
  return r
}

function transpuesta(a: number[][]): number[][] {
  return a[0].map((_, j) => a.map((fila) => fila[j]))
}

function porVector(a: number[][], v: number[]): number[] {
  return a.map((fila) => fila.reduce((s, x, k) => s + x * v[k], 0))
}

function resolverSistema(k: number[][], f: number[]): number[] {
  const n = f.length
  const m = k.map((fila, i) => [...fila, f[i]])

  for (let col = 0; col < n; col++) {
    let mejor = col
    for (let fila = col + 1; fila < n; fila++) {
      if (Math.abs(m[fila][col]) > Math.abs(m[mejor][col])) mejor = fila
    }
    if (Math.abs(m[mejor][col]) < 1e-12) {
      throw new Error(
        'La estructura no es estable: hay un mecanismo o faltan vínculos. ' +
        'Revisá los apoyos y la conectividad de las barras.',
      )
    }
    if (mejor !== col) { const t = m[col]; m[col] = m[mejor]; m[mejor] = t }

    for (let fila = col + 1; fila < n; fila++) {
      const factor = m[fila][col] / m[col][col]
      if (factor === 0) continue
      for (let c = col; c <= n; c++) m[fila][c] -= factor * m[col][c]
    }
  }

  const u = new Array<number>(n).fill(0)
  for (let fila = n - 1; fila >= 0; fila--) {
    let s = m[fila][n]
    for (let c = fila + 1; c < n; c++) s -= m[fila][c] * u[c]
    u[fila] = s / m[fila][fila]
  }
  return u
}

/* ─── Rigidez de la barra ─────────────────────────────────────── */

interface Geo {
  largo: number
  /** Coseno y seno del ángulo del eje de la barra con la horizontal. */
  c: number
  s: number
}

function geometria(m: Modelo, barra: Barra): Geo {
  const a = m.nudos[barra.a]
  const b = m.nudos[barra.b]
  const dx = b.x - a.x
  const dy = b.y - a.y
  const largo = Math.hypot(dx, dy)
  if (largo < 1e-9) throw new Error(`La barra ${barra.rol} tiene largo nulo`)
  return { largo, c: dx / largo, s: dy / largo }
}

/** Rigidez en coordenadas locales, 6x6. */
function rigidezLocal(barra: Barra, g: Geo): number[][] {
  const { largo: l } = g
  const ea = (barra.e * barra.area) / l
  const k = Array.from({ length: 6 }, () => new Array<number>(6).fill(0))

  k[0][0] = ea; k[0][3] = -ea
  k[3][0] = -ea; k[3][3] = ea

  if (barra.articulada) return k

  const ei = barra.e * barra.inercia
  const f12 = (12 * ei) / l ** 3
  const f6 = (6 * ei) / l ** 2
  const f4 = (4 * ei) / l
  const f2 = (2 * ei) / l

  k[1][1] = f12; k[1][2] = f6; k[1][4] = -f12; k[1][5] = f6
  k[2][1] = f6; k[2][2] = f4; k[2][4] = -f6; k[2][5] = f2
  k[4][1] = -f12; k[4][2] = -f6; k[4][4] = f12; k[4][5] = -f6
  k[5][1] = f6; k[5][2] = f2; k[5][4] = -f6; k[5][5] = f4
  return k
}

/** Matriz de rotación local←global, 6x6. */
function rotacion(g: Geo): number[][] {
  const { c, s } = g
  const t = Array.from({ length: 6 }, () => new Array<number>(6).fill(0))
  t[0][0] = c; t[0][1] = s
  t[1][0] = -s; t[1][1] = c
  t[2][2] = 1
  t[3][3] = c; t[3][4] = s
  t[4][3] = -s; t[4][4] = c
  t[5][5] = 1
  return t
}

/**
 * Cargas nodales equivalentes de una barra cargada, en coordenadas locales.
 *
 * Son las que salen de integrar la carga contra las funciones de forma, y es
 * lo que hay que aplicar en los nudos para que el modelo discreto represente
 * la carga repartida. Después, al recuperar los esfuerzos, se vuelven a
 * restar: es el paso que la gente olvida y por el que a la viga simplemente
 * apoyada le sale momento nulo en el centro.
 */
function cargasEquivalentes(c: CargaDistribuida | undefined, g: Geo, articulada: boolean): number[] {
  const p = new Array<number>(6).fill(0)
  if (!c) return p
  const l = g.largo
  const w = c.perpendicular ?? 0
  const ax = c.axial ?? 0

  p[0] = (ax * l) / 2
  p[3] = (ax * l) / 2

  if (articulada) {
    // Una barra articulada no transmite momento: la carga perpendicular se
    // reparte como en una viga simplemente apoyada.
    p[1] = (w * l) / 2
    p[4] = (w * l) / 2
    return p
  }

  p[1] = (w * l) / 2
  p[2] = (w * l ** 2) / 12
  p[4] = (w * l) / 2
  p[5] = -(w * l ** 2) / 12
  return p
}

/* ─── Resolver ────────────────────────────────────────────────── */

const ESTACIONES = 11

export function resolver(m: Modelo): Resultado {
  const nNudos = m.nudos.length
  const nGdl = nNudos * 3

  const K = Array.from({ length: nGdl }, () => new Array<number>(nGdl).fill(0))
  const F = new Array<number>(nGdl).fill(0)

  const geos = m.barras.map((b) => geometria(m, b))
  const porBarra = new Map<number, CargaDistribuida>()
  for (const c of m.distribuidas) {
    const previa = porBarra.get(c.barra)
    porBarra.set(c.barra, previa
      ? {
        barra: c.barra,
        perpendicular: (previa.perpendicular ?? 0) + (c.perpendicular ?? 0),
        axial: (previa.axial ?? 0) + (c.axial ?? 0),
      }
      : c)
  }

  // Ensamble
  const localGdl = (b: Barra) => [b.a * 3, b.a * 3 + 1, b.a * 3 + 2, b.b * 3, b.b * 3 + 1, b.b * 3 + 2]

  m.barras.forEach((barra, i) => {
    const g = geos[i]
    const kl = rigidezLocal(barra, g)
    const t = rotacion(g)
    const kg = multiplicar(transpuesta(t), multiplicar(kl, t))

    const gdl = localGdl(barra)
    for (let a = 0; a < 6; a++) {
      for (let b = 0; b < 6; b++) K[gdl[a]][gdl[b]] += kg[a][b]
    }

    // Las cargas equivalentes se arman en locales y se pasan a globales.
    const pg = porVector(transpuesta(t), cargasEquivalentes(porBarra.get(i), g, !!barra.articulada))
    for (let a = 0; a < 6; a++) F[gdl[a]] += pg[a]
  })

  for (const c of m.nodales) {
    F[c.nudo * 3] += c.fx ?? 0
    F[c.nudo * 3 + 1] += c.fy ?? 0
    F[c.nudo * 3 + 2] += c.momento ?? 0
  }

  // Grados de libertad libres
  const libre: number[] = []
  m.nudos.forEach((n, i) => {
    if (!n.apoyo?.x) libre.push(i * 3)
    if (!n.apoyo?.y) libre.push(i * 3 + 1)
    if (!n.apoyo?.giro) libre.push(i * 3 + 2)
  })

  const Kr = libre.map((a) => libre.map((b) => K[a][b]))
  const Fr = libre.map((a) => F[a])
  const ur = resolverSistema(Kr, Fr)

  const u = new Array<number>(nGdl).fill(0)
  libre.forEach((gdl, i) => { u[gdl] = ur[i] })

  // Reacciones: K·u − F en los grados impedidos
  const reacciones = m.nudos.map((n, i) => {
    const r = { fx: 0, fy: 0, momento: 0 }
    if (!n.apoyo) return r
    const comp = [0, 1, 2].map((k) => {
      let s = 0
      for (let c = 0; c < nGdl; c++) s += K[i * 3 + k][c] * u[c]
      return s - F[i * 3 + k]
    })
    if (n.apoyo.x) r.fx = comp[0]
    if (n.apoyo.y) r.fy = comp[1]
    if (n.apoyo.giro) r.momento = comp[2]
    return r
  })

  /* ─── Esfuerzos barra por barra ───────────────────────────────
   *
   * f = kl·(T·u) − pl da las fuerzas que los nudos ejercen sobre la barra en
   * sus extremos. De ahí, el equilibrio del tramo [0, x] da los esfuerzos en
   * cualquier punto intermedio, que es donde está el momento máximo de un
   * dintel cargado.
   */
  const barras: ResultadoBarra[] = m.barras.map((barra, i) => {
    const g = geos[i]
    const t = rotacion(g)
    const gdl = localGdl(barra)
    const ul = porVector(t, gdl.map((k) => u[k]))
    const kl = rigidezLocal(barra, g)
    const pl = cargasEquivalentes(porBarra.get(i), g, !!barra.articulada)
    const f = porVector(kl, ul).map((v, a) => v - pl[a])

    const carga = porBarra.get(i)
    const w = carga?.perpendicular ?? 0
    const ax = carga?.axial ?? 0

    const estaciones: EsfuerzoEstacion[] = []
    for (let k = 0; k < ESTACIONES; k++) {
      const x = (g.largo * k) / (ESTACIONES - 1)
      estaciones.push({
        x,
        n: -(f[0] + ax * x),
        v: f[1] + w * x,
        m: barra.articulada ? 0 : -f[2] + f[1] * x + (w * x ** 2) / 2,
      })
    }

    return {
      rol: barra.rol,
      largo: g.largo,
      estaciones,
      mMax: Math.max(...estaciones.map((e) => Math.abs(e.m))),
      vMax: Math.max(...estaciones.map((e) => Math.abs(e.v))),
      nMin: Math.min(0, ...estaciones.map((e) => e.n)),
      nMax: Math.max(0, ...estaciones.map((e) => e.n)),
    }
  })

  return {
    corrimientos: m.nudos.map((_, i) => ({ dx: u[i * 3], dy: u[i * 3 + 1], giro: u[i * 3 + 2] })),
    barras,
    reacciones,
  }
}
