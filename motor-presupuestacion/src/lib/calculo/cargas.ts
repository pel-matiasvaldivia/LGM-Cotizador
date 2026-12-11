// Cargas sobre la nave: permanentes, sobrecarga de cubierta, viento y nieve.
//
// CÓMO LEER ESTE ARCHIVO. Los coeficientes del reglamento están acá como
// datos, con la tabla de la que salen escrita al lado, y no metidos dentro de
// las fórmulas. Es a propósito: el que firma el cálculo tiene que poder ver
// el coeficiente que se usó, compararlo contra su ejemplar del reglamento y
// cambiarlo si corresponde. Un coeficiente escondido en una multiplicación
// es un coeficiente que nadie revisa.
//
// Todos los valores marcados `requiereConfirmacion` son los que la oficina
// técnica tiene que cotejar contra el reglamento antes de que el cálculo
// salga de la empresa. La plataforma los trae cargados para no arrancar de
// cero, no para reemplazar esa revisión.
//
// UNIDADES: kN y m hacia afuera; N y mm hacia adentro del análisis.

/* ─── Dónde está la obra ──────────────────────────────────────── */

export type Exposicion = 'A' | 'B' | 'C' | 'D'
export type CategoriaConstruccion = 'I' | 'II' | 'III' | 'IV'
export type Cerramiento = 'cerrado' | 'parcialmente_cerrado'

export interface Sitio {
  localidad: string
  provincia: string
  /**
   * Velocidad básica del viento, m/s. Ráfaga de 3 segundos a 10 m de altura
   * en exposición C, con probabilidad anual de excedencia 0,02.
   * CIRSOC 102-2005, Figura 1.
   */
  velocidadViento: number
  exposicion: Exposicion
  /** Factor topográfico. Vale 1 en terreno llano. CIRSOC 102, art. 5.7. */
  kzt: number
  categoriaConstruccion: CategoriaConstruccion
  /** Carga de nieve sobre el terreno, kN/m². CIRSOC 104. */
  nieveTerreno: number
  cerramiento: Cerramiento
}

/**
 * Velocidad básica del viento por provincia, como arranque.
 *
 * El reglamento da un mapa de isotacas, no una tabla por provincia: dentro de
 * una misma provincia la velocidad cambia, y en Mendoza cambia mucho entre el
 * llano y la cordillera. Estos valores son el del centro poblado principal y
 * sirven para que el cotizador tenga de dónde partir; la velocidad de la obra
 * se lee del mapa en la ubicación real y la confirma quien calcula.
 */
export const VIENTO_POR_PROVINCIA: Record<string, number> = {
  'Mendoza': 39,
  'San Juan': 39,
  'San Luis': 42,
  'Córdoba': 45,
  'Santa Fe': 45,
  'Buenos Aires': 45,
  'CABA': 45,
  'Entre Ríos': 45,
  'Corrientes': 46,
  'Misiones': 46,
  'Chaco': 45,
  'Formosa': 45,
  'Santiago del Estero': 43,
  'Tucumán': 39,
  'Salta': 39,
  'Jujuy': 39,
  'Catamarca': 39,
  'La Rioja': 39,
  'La Pampa': 48,
  'Neuquén': 48,
  'Río Negro': 50,
  'Chubut': 55,
  'Santa Cruz': 60,
  'Tierra del Fuego': 60,
}

export function sitioPorDefecto(provincia: string, localidad = ''): Sitio {
  return {
    localidad,
    provincia,
    velocidadViento: VIENTO_POR_PROVINCIA[provincia] ?? 45,
    // Un parque industrial en el llano es exposición C: terreno abierto con
    // obstrucciones dispersas de menos de 10 m.
    exposicion: 'C',
    kzt: 1.0,
    // Una nave de depósito o producción sin aglomeración de personas es
    // categoría II.
    categoriaConstruccion: 'II',
    nieveTerreno: 0,
    cerramiento: 'cerrado',
  }
}

/* ─── Geometría de la nave ────────────────────────────────────── */

export interface GeometriaNave {
  /** Luz entre ejes de columnas, m. */
  luz: number
  /** Largo total, m. */
  largo: number
  /** Altura al alero, m. */
  alturaAlero: number
  /** Pendiente de la cubierta, en tanto por ciento. */
  pendientePct: number
  /** Separación entre pórticos, m. */
  separacionPorticos: number
}

export interface GeometriaDerivada extends GeometriaNave {
  /** Ángulo de la cubierta con la horizontal, grados. */
  theta: number
  /** Altura a la cumbrera, m. */
  alturaCumbrera: number
  /** Altura media de cubierta, que es la que usa el viento. m. */
  alturaMedia: number
  /** Largo de cada faldón medido sobre la pendiente, m. */
  largoFaldon: number
  /** Cantidad de pórticos. */
  cantidadPorticos: number
  /** La separación que vino pedida, cuando no dividía el largo en vanos iguales. */
  separacionPedida: number
}

export function derivar(g: GeometriaNave): GeometriaDerivada {
  const flecha = (g.luz / 2) * (g.pendientePct / 100)
  const theta = (Math.atan(g.pendientePct / 100) * 180) / Math.PI
  const alturaCumbrera = g.alturaAlero + flecha
  const cantidadPorticos = Math.max(2, Math.round(g.largo / g.separacionPorticos) + 1)
  return {
    ...g,
    // LA SEPARACIÓN ES LA QUE RESULTA, NO LA PEDIDA. Pedir pórticos cada 6 m en
    // una nave de 50 m da 9 pórticos, y 9 pórticos en 50 m quedan cada 6,25 m:
    // ésa es la luz que salva la correa y el ancho que carga cada pórtico.
    // Seguir usando los 6 m pedidos calculaba las correas con una luz menor
    // que la real —el momento crece con el cuadrado, un 8,5 % de menos— y
    // mandaba a cortarlas 25 cm cortas.
    separacionPorticos: g.largo / (cantidadPorticos - 1),
    separacionPedida: g.separacionPorticos,
    theta,
    alturaCumbrera,
    // Para cubiertas de menos de 10° el reglamento toma la altura del alero.
    alturaMedia: theta < 10 ? g.alturaAlero : (g.alturaAlero + alturaCumbrera) / 2,
    largoFaldon: Math.hypot(g.luz / 2, flecha),
    cantidadPorticos,
  }
}

/* ─── Cargas permanentes y sobrecarga ─────────────────────────── */

/**
 * Pesos de los materiales de cierre, kN/m² de superficie cubierta.
 *
 * Salen de las fichas de los fabricantes para los espesores que la empresa
 * cotiza. No son del reglamento: el CIRSOC 101 da pesos de materiales
 * genéricos y acá conviene el peso del producto que se va a comprar.
 */
export const PESO_CUBIERTA: Record<string, number> = {
  CHAPA_TRAPEZOIDAL: 0.05,
  PANEL_SANDWICH: 0.12,
  CHAPA_AUTOPORTANTE: 0.09,
}

export const PESO_CERRAMIENTO: Record<string, number> = {
  CHAPA: 0.05,
  PANEL_SANDWICH: 0.12,
  MAMPOSTERIA: 2.20,
}

export interface CargasGravitatorias {
  /** Peso de la cubierta y lo que cuelga de ella, kN/m². */
  permanenteCubierta: number
  /** Sobrecarga de cubierta, kN/m². */
  sobrecargaCubierta: number
  /** Carga de nieve sobre la cubierta, kN/m². */
  nieve: number
  /** Peso del cierre lateral, kN/m². */
  permanenteLateral: number
  detalle: string[]
}

/**
 * Sobrecarga de cubierta.
 *
 * CIRSOC 101-2005: una cubierta a la que sólo se accede para mantenimiento
 * lleva 0,25 kN/m² en proyección horizontal. Es un valor que el proyectista
 * tiene que confirmar según el uso previsto: si sobre la cubierta van a
 * colgar instalaciones o va a haber tránsito, no alcanza.
 */
export const SOBRECARGA_CUBIERTA_MANTENIMIENTO = 0.25

/**
 * Carga de nieve sobre cubierta inclinada.
 *
 * La pendiente reduce la nieve que queda sobre el faldón. El factor de acá es
 * el de uso corriente —se anula a partir de 70° y vale 1 hasta 30°— y la
 * expresión completa del CIRSOC 104, con sus coeficientes de exposición y
 * térmico, es parte de lo que verifica quien calcula. Para las naves de
 * Mendoza llano la nieve no gobierna; para una obra en cordillera sí, y ahí
 * este valor no alcanza.
 */
export function nieveSobreCubierta(nieveTerreno: number, theta: number): number {
  if (nieveTerreno <= 0) return 0
  const cs = theta <= 30 ? 1 : theta >= 70 ? 0 : (70 - theta) / 40
  return nieveTerreno * cs
}

export interface InsumosCubierta {
  tipoCubierta: string
  tipoCerramiento: string
  /** Peso de correas e instalaciones, kN/m². Se ajusta al iterar. */
  pesoCorreas: number
  /** Cielorraso, luminarias, bandejas: lo que cuelga. kN/m². */
  colgado: number
}

export function gravitatorias(
  g: GeometriaDerivada, sitio: Sitio, i: InsumosCubierta,
): CargasGravitatorias {
  const cubierta = PESO_CUBIERTA[i.tipoCubierta] ?? PESO_CUBIERTA.CHAPA_TRAPEZOIDAL
  const lateral = PESO_CERRAMIENTO[i.tipoCerramiento] ?? PESO_CERRAMIENTO.CHAPA
  const nieve = nieveSobreCubierta(sitio.nieveTerreno, g.theta)

  return {
    permanenteCubierta: cubierta + i.pesoCorreas + i.colgado,
    sobrecargaCubierta: SOBRECARGA_CUBIERTA_MANTENIMIENTO,
    nieve,
    permanenteLateral: lateral,
    detalle: [
      `cubierta ${i.tipoCubierta.replace(/_/g, ' ').toLowerCase()}: ${cubierta.toFixed(3)} kN/m²`,
      `correas: ${i.pesoCorreas.toFixed(3)} kN/m²`,
      `colgado de la cubierta: ${i.colgado.toFixed(3)} kN/m²`,
      `sobrecarga de mantenimiento: ${SOBRECARGA_CUBIERTA_MANTENIMIENTO.toFixed(2)} kN/m² (CIRSOC 101)`,
      nieve > 0
        ? `nieve: ${nieve.toFixed(2)} kN/m² sobre cubierta, de ${sitio.nieveTerreno.toFixed(2)} kN/m² en terreno (CIRSOC 104)`
        : 'nieve: no se considera (carga nula en el terreno para el sitio)',
    ],
  }
}

/* ─── Viento: CIRSOC 102 ──────────────────────────────────────── */

/**
 * Parámetros de la ley de variación de la velocidad con la altura.
 *
 * El reglamento tabula Kz, y la tabla sale de esta ley potencial con el
 * exponente y la altura de gradiente de cada categoría de exposición. Usar la
 * ley en lugar de la tabla evita interpolar y da el mismo número: en
 * exposición C a 10 m da Kz = 1,00, que es la definición de la velocidad
 * básica, y en exposición B a 10 m da 0,72, que es lo que tabula.
 */
export const EXPOSICIONES: Record<Exposicion, { alfa: number; zg: number; descripcion: string }> = {
  A: { alfa: 5.0, zg: 457, descripcion: 'centro de grandes ciudades, con edificios altos en más de la mitad del entorno' },
  B: { alfa: 7.0, zg: 366, descripcion: 'áreas urbanas y suburbanas, o de bosque con muchas obstrucciones cercanas' },
  C: { alfa: 9.5, zg: 274, descripcion: 'terreno abierto con obstrucciones dispersas de menos de 10 m: campo abierto, parque industrial' },
  D: { alfa: 11.5, zg: 213, descripcion: 'áreas planas sin obstrucciones expuestas al viento sobre agua o barro' },
}

/** Factor de importancia, CIRSOC 102-2005 Tabla 1, para viento. */
export const IMPORTANCIA: Record<CategoriaConstruccion, number> = {
  I: 0.87,
  II: 1.00,
  III: 1.15,
  IV: 1.15,
}

/** Factor de direccionalidad para edificios, CIRSOC 102-2005 Tabla 6. */
export const KD_EDIFICIOS = 0.85

/** Factor de efecto de ráfaga para construcciones rígidas, CIRSOC 102 art. 5.8. */
export const G_RAFAGA = 0.85

/** Coeficiente de presión interna, CIRSOC 102-2005 Tabla 7. */
export const GCPI: Record<Cerramiento, number> = {
  cerrado: 0.18,
  parcialmente_cerrado: 0.55,
}

/** Kz, coeficiente de exposición para la presión dinámica. */
export function kz(z: number, exposicion: Exposicion): number {
  const { alfa, zg } = EXPOSICIONES[exposicion]
  // Por debajo de 4,60 m el reglamento mantiene el valor de 4,60 m.
  const zEf = Math.max(z, 4.6)
  return 2.01 * Math.pow(Math.min(zEf, zg) / zg, 2 / alfa)
}

/**
 * Presión dinámica qz, en kN/m².
 *
 * qz = 0,613 · Kz · Kzt · Kd · V² · I, con V en m/s y el resultado en N/m².
 */
export function presionDinamica(z: number, sitio: Sitio): number {
  const q = 0.613 * kz(z, sitio.exposicion) * sitio.kzt * KD_EDIFICIOS
    * sitio.velocidadViento ** 2 * IMPORTANCIA[sitio.categoriaConstruccion]
  return q / 1000
}

/* ─── Coeficientes de presión externa, CIRSOC 102 Figura 3 ───── */

/**
 * Cp de paredes.
 *
 * El de sotavento depende de la relación entre la dimensión paralela al
 * viento y la perpendicular: una nave larga y angosta descarga la succión de
 * sotavento más rápido que una corta y ancha.
 */
export const CP_PARED = {
  barlovento: 0.8,
  lateral: -0.7,
  /** Por relación L/B, interpolando entre los puntos tabulados. */
  sotavento: [
    { lsobreB: 1, cp: -0.5 },
    { lsobreB: 2, cp: -0.3 },
    { lsobreB: 4, cp: -0.2 },
  ],
} as const

function interpolar(puntos: readonly { x: number; y: number }[], x: number): number {
  if (x <= puntos[0].x) return puntos[0].y
  const ultimo = puntos[puntos.length - 1]
  if (x >= ultimo.x) return ultimo.y
  for (let i = 1; i < puntos.length; i++) {
    const a = puntos[i - 1]
    const b = puntos[i]
    if (x <= b.x) return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x)
  }
  return ultimo.y
}

export function cpParedSotavento(lSobreB: number): number {
  return interpolar(
    CP_PARED.sotavento.map((p) => ({ x: p.lsobreB, y: p.cp })),
    lSobreB,
  )
}

/**
 * Cp de cubierta a dos aguas, viento normal a la cumbrera.
 *
 * Cada celda de la tabla del reglamento da, para el faldón de barlovento, dos
 * valores: uno de succión y otro —cuando la pendiente es suficiente— de
 * presión. Hay que verificar con los dos, porque son dos estados de carga
 * distintos: con succión el dintel se levanta y con presión baja. El de
 * sotavento es siempre succión.
 */
export const CP_CUBIERTA_BARLOVENTO: { hSobreL: number; valores: { theta: number; succion: number; presion: number | null }[] }[] = [
  {
    hSobreL: 0.25,
    valores: [
      { theta: 10, succion: -0.7, presion: -0.18 },
      { theta: 15, succion: -0.5, presion: 0.0 },
      { theta: 20, succion: -0.3, presion: 0.2 },
      { theta: 25, succion: -0.2, presion: 0.3 },
      { theta: 30, succion: -0.2, presion: 0.3 },
      { theta: 35, succion: 0.0, presion: 0.4 },
      { theta: 45, succion: 0.4, presion: 0.4 },
    ],
  },
  {
    hSobreL: 0.5,
    valores: [
      { theta: 10, succion: -0.9, presion: -0.18 },
      { theta: 15, succion: -0.7, presion: -0.18 },
      { theta: 20, succion: -0.4, presion: 0.0 },
      { theta: 25, succion: -0.3, presion: 0.2 },
      { theta: 30, succion: -0.2, presion: 0.2 },
      { theta: 35, succion: -0.2, presion: 0.3 },
      { theta: 45, succion: 0.0, presion: 0.4 },
    ],
  },
  {
    hSobreL: 1.0,
    valores: [
      { theta: 10, succion: -1.3, presion: -0.18 },
      { theta: 15, succion: -1.0, presion: -0.18 },
      { theta: 20, succion: -0.7, presion: -0.18 },
      { theta: 25, succion: -0.5, presion: 0.0 },
      { theta: 30, succion: -0.3, presion: 0.2 },
      { theta: 35, succion: -0.2, presion: 0.2 },
      { theta: 45, succion: 0.0, presion: 0.3 },
    ],
  },
]

export const CP_CUBIERTA_SOTAVENTO: { hSobreL: number; valores: { theta: number; cp: number }[] }[] = [
  { hSobreL: 0.25, valores: [{ theta: 10, cp: -0.3 }, { theta: 15, cp: -0.5 }, { theta: 20, cp: -0.6 }] },
  { hSobreL: 0.5, valores: [{ theta: 10, cp: -0.5 }, { theta: 15, cp: -0.5 }, { theta: 20, cp: -0.6 }] },
  { hSobreL: 1.0, valores: [{ theta: 10, cp: -0.7 }, { theta: 15, cp: -0.6 }, { theta: 20, cp: -0.6 }] },
]

/**
 * Cp de cubierta de pendiente menor a 10°.
 *
 * Por debajo de 10° el reglamento deja de dar un valor por faldón y pasa a
 * dar valores por franjas medidas desde el borde de barlovento, porque el
 * flujo se separa en el borde y la succión se concentra ahí. Para una nave
 * industrial, que casi siempre tiene pendientes de 10 a 20 por ciento —o sea
 * entre 5,7° y 11,3°—, esta es la tabla que gobierna, y no la de dos aguas.
 */
export const CP_CUBIERTA_BAJA: { hasta: (h: number) => number; succion: number; alterno: number; franja: string }[] = [
  { hasta: (h) => h / 2, succion: -0.9, alterno: -0.18, franja: '0 a h/2 del borde de barlovento' },
  { hasta: (h) => h, succion: -0.9, alterno: -0.18, franja: 'h/2 a h' },
  { hasta: (h) => 2 * h, succion: -0.5, alterno: -0.18, franja: 'h a 2h' },
  { hasta: () => Infinity, succion: -0.3, alterno: -0.18, franja: 'más de 2h' },
]

function buscarPorHsobreL<T>(
  tabla: { hSobreL: number; valores: T[] }[], hSobreL: number,
): { bajo: { hSobreL: number; valores: T[] }; alto: { hSobreL: number; valores: T[] }; peso: number } {
  if (hSobreL <= tabla[0].hSobreL) return { bajo: tabla[0], alto: tabla[0], peso: 0 }
  const ultimo = tabla[tabla.length - 1]
  if (hSobreL >= ultimo.hSobreL) return { bajo: ultimo, alto: ultimo, peso: 0 }
  for (let i = 1; i < tabla.length; i++) {
    if (hSobreL <= tabla[i].hSobreL) {
      const bajo = tabla[i - 1]
      const alto = tabla[i]
      return { bajo, alto, peso: (hSobreL - bajo.hSobreL) / (alto.hSobreL - bajo.hSobreL) }
    }
  }
  return { bajo: ultimo, alto: ultimo, peso: 0 }
}

export interface CpCubierta {
  /** Los dos estados del faldón de barlovento. */
  barloventoSuccion: number
  barloventoPresion: number
  sotavento: number
  /** De dónde salió, para la memoria. */
  fuente: string
}

export function cpCubierta(g: GeometriaDerivada): CpCubierta {
  const hSobreL = g.alturaMedia / g.luz

  if (g.theta < 10) {
    // Por franjas. Para el pórtico interesa el valor medio pesado sobre el
    // faldón de barlovento, que es la carga que efectivamente le llega al
    // dintel, y el peor valor local queda para el cálculo de las correas.
    const h = g.alturaMedia
    let desde = 0
    let integral = 0
    for (const f of CP_CUBIERTA_BAJA) {
      const hasta = Math.min(f.hasta(h), g.luz / 2)
      if (hasta <= desde) continue
      integral += f.succion * (hasta - desde)
      desde = hasta
      if (desde >= g.luz / 2) break
    }
    const medio = integral / (g.luz / 2)
    return {
      barloventoSuccion: Number(medio.toFixed(3)),
      barloventoPresion: -0.18,
      // Por debajo de 10° los dos faldones quedan en succión.
      sotavento: -0.5,
      fuente: `Figura 3, cubierta con θ = ${g.theta.toFixed(1)}° < 10°: coeficientes por franjas `
        + `desde el borde de barlovento, promediados sobre el faldón (h = ${h.toFixed(2)} m)`,
    }
  }

  const bar = buscarPorHsobreL(CP_CUBIERTA_BARLOVENTO, hSobreL)
  const sot = buscarPorHsobreL(CP_CUBIERTA_SOTAVENTO, hSobreL)

  const porTheta = (vals: { theta: number }[], campo: string) =>
    interpolar(vals.map((v) => ({ x: v.theta, y: (v as never as Record<string, number>)[campo] ?? 0 })), g.theta)

  const succion = bar.bajo.valores === bar.alto.valores
    ? porTheta(bar.bajo.valores, 'succion')
    : porTheta(bar.bajo.valores, 'succion') * (1 - bar.peso) + porTheta(bar.alto.valores, 'succion') * bar.peso
  const presion = bar.bajo.valores === bar.alto.valores
    ? porTheta(bar.bajo.valores, 'presion')
    : porTheta(bar.bajo.valores, 'presion') * (1 - bar.peso) + porTheta(bar.alto.valores, 'presion') * bar.peso
  const sotavento = sot.bajo.valores === sot.alto.valores
    ? porTheta(sot.bajo.valores, 'cp')
    : porTheta(sot.bajo.valores, 'cp') * (1 - sot.peso) + porTheta(sot.alto.valores, 'cp') * sot.peso

  return {
    barloventoSuccion: Number(succion.toFixed(3)),
    barloventoPresion: Number(presion.toFixed(3)),
    sotavento: Number(sotavento.toFixed(3)),
    fuente: `Figura 3, cubierta a dos aguas con θ = ${g.theta.toFixed(1)}° y h/L = ${hSobreL.toFixed(3)}, `
      + 'interpolando en las dos entradas de la tabla',
  }
}

/* ─── Presiones de viento sobre la nave ───────────────────────── */

export interface PresionesViento {
  /** Presión dinámica a la altura media de cubierta, kN/m². */
  qh: number
  /** Presión sobre la pared de barlovento, kN/m². Positiva empuja. */
  paredBarlovento: number
  paredSotavento: number
  /** Los dos estados de la cubierta, kN/m². Positiva empuja hacia adentro. */
  cubiertaBarloventoSuccion: number
  cubiertaBarloventoPresion: number
  cubiertaSotavento: number
  /** Presión interna considerada, kN/m². */
  presionInterna: number
  cp: CpCubierta
  detalle: string[]
}

/**
 * Presiones de diseño para el sistema principal resistente a la fuerza de
 * viento.
 *
 * p = q·G·Cp − qi·(G·Cpi). El signo de la presión interna se elige para que
 * empeore cada estado: con la cubierta en succión, la presión interna que
 * suma es la que empuja hacia afuera; con la cubierta en presión, la que
 * succiona. Se calculan las dos y el dimensionamiento usa las dos.
 */
export function viento(g: GeometriaDerivada, sitio: Sitio): PresionesViento {
  const qh = presionDinamica(g.alturaMedia, sitio)
  const cp = cpCubierta(g)
  const gcpi = GCPI[sitio.cerramiento]
  // Para el viento normal a la cumbrera, la dimensión paralela al viento es
  // la luz y la perpendicular es el largo.
  const lSobreB = g.luz / g.largo
  const cpSot = cpParedSotavento(lSobreB)

  const ext = (cpv: number) => qh * G_RAFAGA * cpv

  return {
    qh: Number(qh.toFixed(4)),
    paredBarlovento: Number(ext(CP_PARED.barlovento).toFixed(4)),
    paredSotavento: Number(ext(cpSot).toFixed(4)),
    cubiertaBarloventoSuccion: Number(ext(cp.barloventoSuccion).toFixed(4)),
    cubiertaBarloventoPresion: Number(ext(cp.barloventoPresion).toFixed(4)),
    cubiertaSotavento: Number(ext(cp.sotavento).toFixed(4)),
    presionInterna: Number((qh * gcpi).toFixed(4)),
    cp,
    detalle: [
      `altura media de cubierta: ${g.alturaMedia.toFixed(2)} m`,
      `Kz(${g.alturaMedia.toFixed(2)} m) en exposición ${sitio.exposicion} = ${kz(g.alturaMedia, sitio.exposicion).toFixed(3)}`,
      `V = ${sitio.velocidadViento} m/s; Kzt = ${sitio.kzt}; Kd = ${KD_EDIFICIOS}; I = ${IMPORTANCIA[sitio.categoriaConstruccion]}`,
      `qh = 0,613 · Kz · Kzt · Kd · V² · I = ${qh.toFixed(3)} kN/m²`,
      `G = ${G_RAFAGA} (construcción rígida)`,
      `Cp pared barlovento = ${CP_PARED.barlovento}; sotavento = ${cpSot.toFixed(2)} (L/B = ${lSobreB.toFixed(2)})`,
      cp.fuente,
      `Cp cubierta: barlovento ${cp.barloventoSuccion} / ${cp.barloventoPresion}; sotavento ${cp.sotavento}`,
      `GCpi = ±${gcpi} (edificio ${sitio.cerramiento.replace(/_/g, ' ')}) → presión interna ±${(qh * gcpi).toFixed(3)} kN/m²`,
    ],
  }
}

/* ─── Combinaciones de acciones ───────────────────────────────── */

export interface Combinacion {
  nombre: string
  /** Factor de la carga permanente. */
  d: number
  /** Factor de la sobrecarga de cubierta. */
  lr: number
  /** Factor de la nieve. */
  s: number
  /** Factor del viento. */
  w: number
  /** Cuál de los dos estados de cubierta usar con el viento. */
  estadoViento?: 'succion' | 'presion'
  /** Para qué sirve esta combinación. */
  porque: string
}

/**
 * Combinaciones para los estados límites últimos.
 *
 * El factor que multiplica al viento es el punto donde conviene detenerse: la
 * generación de reglamentos que acompaña al CIRSOC 102-2005 usa 1,6 cuando la
 * velocidad del mapa es la de 50 años de recurrencia, y 1,3 en los
 * reglamentos anteriores, que trabajaban con otra definición de la velocidad.
 * Mezclarlos subestima el viento en un 23 por ciento. Acá está expuesto como
 * parámetro y el valor adoptado se imprime en la memoria, justamente para que
 * quien firma lo coteje con la edición del reglamento que esté aplicando.
 */
export const FACTOR_VIENTO_POR_DEFECTO = 1.6

export function combinaciones(factorViento = FACTOR_VIENTO_POR_DEFECTO): Combinacion[] {
  const w = factorViento
  return [
    { nombre: '1,4 D', d: 1.4, lr: 0, s: 0, w: 0, porque: 'sólo peso propio; gobierna en obras muy cargadas de permanente' },
    { nombre: '1,2 D + 1,6 Lr', d: 1.2, lr: 1.6, s: 0, w: 0, porque: 'sobrecarga de cubierta plena' },
    { nombre: '1,2 D + 1,6 S', d: 1.2, lr: 0, s: 1.6, w: 0, porque: 'nieve plena' },
    {
      nombre: `1,2 D + ${w.toFixed(1).replace('.', ',')} W + 0,5 Lr`,
      d: 1.2, lr: 0.5, s: 0, w, estadoViento: 'presion',
      porque: 'viento que empuja la cubierta hacia abajo, junto con la sobrecarga',
    },
    {
      nombre: `1,2 D + ${w.toFixed(1).replace('.', ',')} W (succión)`,
      d: 1.2, lr: 0, s: 0, w, estadoViento: 'succion',
      porque: 'viento que succiona, con el peso propio todavía mayorado',
    },
    {
      nombre: `0,9 D + ${w.toFixed(1).replace('.', ',')} W (succión)`,
      d: 0.9, lr: 0, s: 0, w, estadoViento: 'succion',
      porque: 'LA QUE SUELE GOBERNAR EN NAVES LIVIANAS: la succión levanta la cubierta '
        + 'y el peso propio se minora, así que el dintel invierte el momento y las '
        + 'bases quedan traccionadas',
    },
  ]
}
