// El cálculo estructural dentro del circuito del proyecto.
//
// El motor de src/lib/calculo/ no sabe nada de proyectos, tenants ni
// usuarios: recibe una geometría y devuelve una estructura dimensionada. Este
// archivo es el que lo conecta con la plataforma: saca la geometría de lo que
// el cliente cotizó, le agrega el sitio de la obra y el criterio de cálculo
// de la empresa, corre el motor, y guarda el resultado con su versión.
//
// EL PASO QUE IMPORTA. Un cálculo recién corrido está en borrador: es una
// propuesta del motor. Para que el proyecto pueda salir al cliente, un
// ingeniero tiene que verificarlo, y al verificarlo queda su nombre y su
// matrícula. Si corrige un perfil, la corrección entra con su motivo y se
// recalcula: el perfil impuesto se verifica igual, así que si no da, se ve.
//
// Lo que esta separación evita es que una propuesta salga con un cálculo que
// nadie revisó. El motor puede equivocarse —en un coeficiente del sitio, en
// un supuesto de arriostramiento— y la firma de alguien es lo único que
// convierte un número en un compromiso.

import { and, desc, eq, ne } from 'drizzle-orm'
import { db } from '@/db'
import {
  calculosEstructura, datosTecnicos, proyectos, tenants,
  type CalculoEstructura, type CorreccionCalculo, type ParametrosCalculo,
  type Usuario,
} from '@/db/schema'
import { AuthError } from '@/lib/errors'
import { requireSector } from '@/lib/produccion'
import {
  calcular, opcionesPorDefecto, type Calculo, type OpcionesCalculo,
} from '@/lib/calculo/estructura'
import {
  VIENTO_POR_PROVINCIA, sitioPorDefecto,
  type CategoriaConstruccion, type Cerramiento, type Exposicion, type Sitio,
} from '@/lib/calculo/cargas'
import { LIMITES_FLECHA } from '@/lib/calculo/dimensionar'

/* ─── El sitio de la obra ─────────────────────────────────────── */

/**
 * De dónde sale la provincia de la obra.
 *
 * La ubicación del proyecto es un texto libre que escribió el comercial
 * ("Parque Industrial, Lote 14, Las Heras, Mendoza"), así que la provincia se
 * busca por nombre dentro de ese texto. Si no aparece ninguna, no se inventa:
 * la velocidad del viento queda en el valor más desfavorable de la tabla y se
 * avisa, porque dimensionar una obra en Santa Cruz con el viento de Mendoza
 * es un error del que después nadie se entera.
 */
export function provinciaDe(ubicacion: string): { provincia: string; reconocida: boolean } {
  const texto = (ubicacion ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  for (const p of Object.keys(VIENTO_POR_PROVINCIA)) {
    const clave = p.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    if (texto.includes(clave)) return { provincia: p, reconocida: true }
  }
  const peor = Object.entries(VIENTO_POR_PROVINCIA)
    .reduce((a, b) => (b[1] > a[1] ? b : a))
  return { provincia: peor[0], reconocida: false }
}

export interface SitioPedido {
  provincia?: string
  localidad?: string
  velocidadViento?: number
  exposicion?: Exposicion
  kzt?: number
  categoriaConstruccion?: CategoriaConstruccion
  nieveTerreno?: number
  cerramiento?: Cerramiento
}

/* ─── Armar la entrada del motor ──────────────────────────────── */

export interface PedidoCalculo {
  sitio?: SitioPedido
  /** Pendiente de la cubierta en por ciento. */
  pendientePct?: number
  separacionPorticos?: number
  baseEmpotrada?: boolean
  separacionCorreasCubierta?: number
  separacionCorreasLateral?: number
  tensoresPorTramo?: number
  familiasPortico?: string[]
  familiasCorrea?: string[]
  aceroPortico?: string
  aceroCorrea?: string
  factorViento?: number
  colgado?: number
  limites?: Partial<Record<keyof typeof LIMITES_FLECHA, number>>
  /**
   * Los perfiles que el ingeniero impone, cada uno con su motivo.
   *
   * El motor sólo necesita el perfil; el motivo es para el expediente, y es
   * obligatorio: un perfil cambiado sin motivo es un dato que en la próxima
   * obra nadie puede usar.
   */
  correcciones?: CorreccionCalculo[]
}

/**
 * Valida las correcciones y las separa en lo que el motor usa —el perfil— y
 * lo que queda asentado —el motivo.
 */
export function normalizarCorrecciones(
  correcciones: CorreccionCalculo[] | undefined,
): { forzados: Record<string, string>; limpias: CorreccionCalculo[] } {
  const forzados: Record<string, string> = {}
  const limpias: CorreccionCalculo[] = []
  for (const c of correcciones ?? []) {
    const rol = (c?.rol ?? '').trim()
    const perfil = (c?.perfil ?? '').trim()
    if (!rol || !perfil) continue
    const motivo = (c?.motivo ?? '').trim()
    if (!motivo) {
      throw new AuthError(
        `Falta el motivo por el que se impone ${perfil} en ${rol}. `
        + 'Un perfil cambiado sin motivo es un dato que en la próxima obra nadie puede usar.',
        400,
      )
    }
    forzados[rol] = perfil
    limpias.push({ rol, perfil, motivo })
  }
  return { forzados, limpias }
}

export interface EntradaArmada {
  opciones: OpcionesCalculo
  avisos: string[]
  correcciones: CorreccionCalculo[]
}

/** Pendiente por defecto de la cubierta, en por ciento. */
export const PENDIENTE_POR_DEFECTO = 10

export async function armarEntrada(
  tenantId: string, proyectoId: string, pedido: PedidoCalculo = {},
): Promise<EntradaArmada> {
  const proyecto = await db.query.proyectos.findFirst({
    where: and(eq(proyectos.id, proyectoId), eq(proyectos.tenantId, tenantId)),
  })
  if (!proyecto) throw new AuthError('Proyecto no encontrado', 404)

  const dt = await db.query.datosTecnicos.findFirst({
    where: eq(datosTecnicos.proyectoId, proyectoId),
  })
  const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId) })
  const params: ParametrosCalculo = tenant?.parametrosCalculo ?? {}

  const avisos: string[] = []
  const { forzados, limpias } = normalizarCorrecciones(pedido.correcciones)
  const ancho = Number(dt?.ancho) || 0
  const largo = Number(dt?.largo) || 0
  const alturaAlero = Number(dt?.alturaLibre) || 0

  if (!(ancho > 0) || !(largo > 0) || !(alturaAlero > 0)) {
    throw new AuthError(
      'Para calcular la estructura hacen falta la luz, el largo y la altura libre. '
      + 'Completá los datos técnicos del proyecto.',
      400,
    )
  }

  // El sitio: lo que pidieron explícitamente gana, después lo que se deduce de
  // la ubicación del proyecto.
  const deducida = provinciaDe(proyecto.ubicacion ?? '')
  const provincia = pedido.sitio?.provincia ?? deducida.provincia
  if (!pedido.sitio?.provincia && !deducida.reconocida) {
    avisos.push(
      `No se pudo reconocer la provincia en la ubicación "${proyecto.ubicacion ?? ''}", `
      + `así que se adoptó ${provincia}, que es la velocidad de viento más alta de la tabla `
      + `(${VIENTO_POR_PROVINCIA[provincia]} m/s). Cargá la provincia real: el viento es `
      + 'la carga que gobierna estas naves y cambia mucho de una zona a otra.',
    )
  }

  const base = sitioPorDefecto(provincia, pedido.sitio?.localidad ?? proyecto.ubicacion ?? '')
  const sitio: Sitio = {
    ...base,
    velocidadViento: pedido.sitio?.velocidadViento ?? base.velocidadViento,
    exposicion: pedido.sitio?.exposicion ?? base.exposicion,
    kzt: pedido.sitio?.kzt ?? base.kzt,
    categoriaConstruccion: pedido.sitio?.categoriaConstruccion ?? base.categoriaConstruccion,
    nieveTerreno: pedido.sitio?.nieveTerreno ?? base.nieveTerreno,
    cerramiento: pedido.sitio?.cerramiento ?? base.cerramiento,
  }

  const separacionPorticos = pedido.separacionPorticos
    ?? params.separacionPorticos
    ?? separacionSugerida(largo)

  const o = opcionesPorDefecto(
    {
      luz: ancho,
      largo,
      alturaAlero,
      pendientePct: pedido.pendientePct ?? PENDIENTE_POR_DEFECTO,
      separacionPorticos,
    },
    sitio,
    (dt?.tipologia ?? 'ALVEOLAR').toUpperCase(),
    dt?.tipoCubierta ?? 'CHAPA_TRAPEZOIDAL',
    dt?.tipoCerramiento ?? 'CHAPA',
  )

  // Criterio de la empresa, y encima lo que pidieron para esta obra.
  const opciones: OpcionesCalculo = {
    ...o,
    baseEmpotrada: pedido.baseEmpotrada ?? o.baseEmpotrada,
    separacionCorreasCubierta: pedido.separacionCorreasCubierta ?? o.separacionCorreasCubierta,
    separacionCorreasLateral: pedido.separacionCorreasLateral ?? o.separacionCorreasLateral,
    tensoresPorTramo: pedido.tensoresPorTramo ?? o.tensoresPorTramo,
    familiasPortico: pedido.familiasPortico ?? o.familiasPortico,
    familiasCorrea: pedido.familiasCorrea ?? o.familiasCorrea,
    aceroPortico: pedido.aceroPortico ?? params.aceroPortico ?? o.aceroPortico,
    aceroCorrea: pedido.aceroCorrea ?? params.aceroCorrea ?? o.aceroCorrea,
    factorViento: pedido.factorViento ?? params.factorViento ?? o.factorViento,
    colgado: pedido.colgado ?? params.colgado ?? o.colgado,
    limites: {
      correaCubierta: pedido.limites?.correaCubierta
        ?? params.limiteFlechaCorreaCubierta ?? o.limites.correaCubierta,
      correaLateral: pedido.limites?.correaLateral
        ?? params.limiteFlechaCorreaLateral ?? o.limites.correaLateral,
      dintel: pedido.limites?.dintel ?? params.limiteFlechaDintel ?? o.limites.dintel,
      derivaColumna: pedido.limites?.derivaColumna
        ?? params.limiteDerivaColumna ?? o.limites.derivaColumna,
    },
    forzados,
  }

  if (!dt?.tipologia) {
    avisos.push('El proyecto no tiene tipología cargada: se calculó como alveolar.')
  }
  if (pedido.pendientePct === undefined) {
    avisos.push(
      `La pendiente de cubierta no vino en el pedido: se adoptó ${PENDIENTE_POR_DEFECTO}%. `
      + 'Es un dato que cambia los coeficientes de viento de la cubierta.',
    )
  }

  return { opciones, avisos, correcciones: limpias }
}

/**
 * Cada cuántos metros va un pórtico.
 *
 * Se busca la separación más cercana a 6 m que divida el largo en vanos
 * iguales. Que sean iguales no es estética: un vano distinto obliga a correas
 * de otro largo, y eso multiplica los códigos del despiece y las chances de
 * error en el taller.
 */
export function separacionSugerida(largo: number, objetivo = 6): number {
  const vanos = Math.max(1, Math.round(largo / objetivo))
  return Number((largo / vanos).toFixed(3))
}

/* ─── Correr y guardar ────────────────────────────────────────── */

export interface CalculoGuardado {
  fila: CalculoEstructura
  calculo: Calculo
  avisos: string[]
}

/**
 * Correr el cálculo NO es privativo de oficina técnica.
 *
 * Antes lo era, y eso ponía el cálculo después del contrato: el comercial no
 * podía correrlo, así que la estructura se dimensionaba cuando la venta ya
 * estaba cerrada. Es tarde. El peso del acero ES el presupuesto, y quien
 * cotiza necesita saberlo antes de poner un precio.
 *
 * Lo que sí sigue siendo del ingeniero es la firma. Cada cálculo nace en
 * estado 'borrador' y sólo `verificar` —que sí exige el sector— lo pasa a
 * 'verificado' con nombre y matrícula. Un borrador sirve para cotizar; sin
 * firma no sale propuesta oficial. La distinción ya estaba en el modelo de
 * datos; lo que faltaba era dejarla gobernar los permisos en lugar de
 * cerrarle la puerta al comercial.
 */
export async function correrYGuardar(
  tenantId: string, proyectoId: string, usuario: Usuario, pedido: PedidoCalculo = {},
): Promise<CalculoGuardado> {
  if (usuario.rol === 'cliente') throw new AuthError('Sin permisos', 403)

  const { opciones, avisos, correcciones } = await armarEntrada(tenantId, proyectoId, pedido)
  const calculo = calcular(opciones)

  const ultima = await db.query.calculosEstructura.findFirst({
    where: eq(calculosEstructura.proyectoId, proyectoId),
    orderBy: [desc(calculosEstructura.version)],
  })

  const [fila] = await db.insert(calculosEstructura).values({
    tenantId,
    proyectoId,
    version: (ultima?.version ?? 0) + 1,
    entrada: opciones as unknown as Record<string, unknown>,
    resultado: { ...calculo, avisosEntrada: avisos } as unknown as Record<string, unknown>,
    pesoEstructuraKg: calculo.pesoEstructuraKg,
    kgPorM2: calculo.kgPorM2,
    verifica: calculo.verifica,
    estado: 'borrador',
    correcciones,
    createdBy: usuario.id,
  }).returning()

  return { fila, calculo, avisos }
}

/* ─── Consultar ───────────────────────────────────────────────── */

export async function ultimoCalculo(
  tenantId: string, proyectoId: string,
): Promise<CalculoEstructura | undefined> {
  return db.query.calculosEstructura.findFirst({
    where: and(
      eq(calculosEstructura.tenantId, tenantId),
      eq(calculosEstructura.proyectoId, proyectoId),
    ),
    orderBy: [desc(calculosEstructura.version)],
  })
}

/**
 * El cálculo del que tienen que salir los planos y el modelo de Tekla.
 *
 * Con versión, ésa. Sin versión, el último verificado; y si no hay ninguno, el
 * último que no fue rechazado, que es el que se está usando para cotizar. Un
 * rechazado no se usa nunca: el ingeniero dijo que no.
 */
export async function calculoParaPlanos(
  tenantId: string, proyectoId: string, version?: number,
): Promise<CalculoEstructura | undefined> {
  if (version !== undefined) {
    return db.query.calculosEstructura.findFirst({
      where: and(
        eq(calculosEstructura.tenantId, tenantId),
        eq(calculosEstructura.proyectoId, proyectoId),
        eq(calculosEstructura.version, version),
      ),
    })
  }
  const verificado = await calculoVerificado(tenantId, proyectoId)
  if (verificado) return verificado
  return db.query.calculosEstructura.findFirst({
    where: and(
      eq(calculosEstructura.tenantId, tenantId),
      eq(calculosEstructura.proyectoId, proyectoId),
      ne(calculosEstructura.estado, 'rechazado'),
    ),
    orderBy: [desc(calculosEstructura.version)],
  })
}

export async function historial(
  tenantId: string, proyectoId: string,
): Promise<CalculoEstructura[]> {
  return db.query.calculosEstructura.findMany({
    where: and(
      eq(calculosEstructura.tenantId, tenantId),
      eq(calculosEstructura.proyectoId, proyectoId),
    ),
    orderBy: [desc(calculosEstructura.version)],
  })
}

/* ─── Verificar ───────────────────────────────────────────────── */

export interface Firma {
  nombre: string
  matricula: string
  observaciones?: string
}

/**
 * La comprobación técnica.
 *
 * No se puede verificar un cálculo que no verifica: si hay un elemento con la
 * relación por encima de uno, firmarlo sería dejar asentado que alguien
 * revisó una estructura que el propio cálculo declara insuficiente. Para eso
 * está rechazar, que deja el motivo escrito y obliga a correr otra versión.
 */
export async function verificar(
  tenantId: string, calculoId: string, usuario: Usuario, firma: Firma,
): Promise<CalculoEstructura> {
  requireSector(usuario, 'oficina_tecnica')

  const fila = await db.query.calculosEstructura.findFirst({
    where: and(
      eq(calculosEstructura.id, calculoId),
      eq(calculosEstructura.tenantId, tenantId),
    ),
  })
  if (!fila) throw new AuthError('Cálculo no encontrado', 404)
  if (fila.estado === 'verificado') throw new AuthError('Este cálculo ya está verificado', 400)

  if (!firma.nombre?.trim() || !firma.matricula?.trim()) {
    throw new AuthError(
      'Para verificar hacen falta el nombre y la matrícula de quien lo hace: '
      + 'un cálculo verificado por nadie no está verificado.',
      400,
    )
  }
  if (!fila.verifica) {
    throw new AuthError(
      'Este cálculo tiene elementos que no verifican, así que no se puede dar por bueno. '
      + 'Corregí los perfiles o el esquema y corré una versión nueva.',
      400,
    )
  }

  const [actualizada] = await db.update(calculosEstructura)
    .set({
      estado: 'verificado',
      verificadoPor: usuario.id,
      verificadoNombre: firma.nombre.trim(),
      verificadoMatricula: firma.matricula.trim(),
      verificadoAt: new Date(),
      observaciones: firma.observaciones?.trim() ?? '',
    })
    .where(eq(calculosEstructura.id, calculoId))
    .returning()

  return actualizada
}

export async function rechazar(
  tenantId: string, calculoId: string, usuario: Usuario, motivo: string,
): Promise<CalculoEstructura> {
  requireSector(usuario, 'oficina_tecnica')
  if (!motivo?.trim()) {
    throw new AuthError('Para rechazar un cálculo hay que decir por qué', 400)
  }

  const fila = await db.query.calculosEstructura.findFirst({
    where: and(
      eq(calculosEstructura.id, calculoId),
      eq(calculosEstructura.tenantId, tenantId),
    ),
  })
  if (!fila) throw new AuthError('Cálculo no encontrado', 404)

  const [actualizada] = await db.update(calculosEstructura)
    .set({
      estado: 'rechazado',
      verificadoPor: usuario.id,
      verificadoNombre: usuario.nombre,
      verificadoAt: new Date(),
      observaciones: motivo.trim(),
    })
    .where(eq(calculosEstructura.id, calculoId))
    .returning()

  return actualizada
}

/**
 * Si el proyecto tiene un cálculo verificado, cuál es.
 *
 * Es lo que hay que preguntar antes de emitir la propuesta oficial.
 */
export async function calculoVerificado(
  tenantId: string, proyectoId: string,
): Promise<CalculoEstructura | undefined> {
  return db.query.calculosEstructura.findFirst({
    where: and(
      eq(calculosEstructura.tenantId, tenantId),
      eq(calculosEstructura.proyectoId, proyectoId),
      eq(calculosEstructura.estado, 'verificado'),
    ),
    orderBy: [desc(calculosEstructura.version)],
  })
}

/* ─── El despiece que sale del cálculo ────────────────────────── */

export interface LineaCalculada {
  subconjunto: string
  codigo: string
  descripcion: string
  unidad: string
  cantidad: number
  largoMm: number
  pesoUnitarioKg: number
}

export type DespieceDelCalculo =
  | { error: string; estado: number }
  | { fila: CalculoEstructura; calculo: Calculo; lineas: LineaCalculada[] }

/**
 * Los renglones de material que salen del cálculo verificado del proyecto.
 *
 * SÓLO UN CÁLCULO VERIFICADO. Mientras está en borrador es una propuesta del
 * motor, y mandar a cortar acero contra una propuesta que nadie revisó es
 * exactamente lo que este circuito existe para evitar. El borrador sirve para
 * cotizar; para comprar hace falta la firma.
 *
 * Vive acá y no en la ruta de la API porque lo usan dos caminos: la pantalla,
 * que muestra qué se va a cargar antes de cargarlo, y la emisión de la orden
 * de producción, que lo vuelca sola.
 */
export async function despieceDelCalculo(
  tenantId: string, proyectoId: string,
): Promise<DespieceDelCalculo> {
  const fila = await calculoVerificado(tenantId, proyectoId)
  if (!fila) {
    return {
      error: 'Este proyecto no tiene un cálculo estructural verificado. '
        + 'Corré el cálculo y que un ingeniero lo verifique antes de generar el despiece.',
      estado: 409,
    }
  }

  const calculo = fila.resultado as unknown as Calculo
  const despiece = Array.isArray(calculo?.despiece) ? calculo.despiece : []
  if (despiece.length === 0) {
    return { error: 'El cálculo verificado no tiene despiece guardado', estado: 409 }
  }

  return {
    fila,
    calculo,
    lineas: despiece.map((l) => ({
      subconjunto: l.subconjunto,
      // El perfil es el código con el que se compra y con el que se corta.
      codigo: l.perfil,
      descripcion: `${l.descripcion} — largo ${(l.largoMm / 1000).toFixed(2)} m`,
      unidad: l.unidad,
      cantidad: l.cantidad,
      largoMm: l.largoMm,
      pesoUnitarioKg: l.pesoUnitarioKg,
    })),
  }
}
