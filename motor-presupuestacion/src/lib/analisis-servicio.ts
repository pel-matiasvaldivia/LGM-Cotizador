// Persistencia del análisis de precios: categorías de mano de obra, líneas de
// cada subrubro y el recálculo del ratio cuando algo cambia.

import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/db'
import {
  analisisLineas, categoriasManoObra, ratiosCostos, rubros, subrubros,
  type AnalisisLinea, type CategoriaManoObra,
} from '@/db/schema'
import { calcularAnalisis, camposDelRatio, type ResultadoAnalisis } from '@/lib/analisis-precios'
import { getParametros } from '@/lib/parametros'

const CATEGORIAS_INICIALES = ['Oficial especializado', 'Oficial', 'Medio oficial', 'Ayudante']

/** Categorías de la empresa; si no tiene ninguna, le crea las de partida. */
export async function categoriasDe(tenantId: string): Promise<CategoriaManoObra[]> {
  const leer = () => db.query.categoriasManoObra.findMany({
    where: eq(categoriasManoObra.tenantId, tenantId),
    orderBy: [asc(categoriasManoObra.orden), asc(categoriasManoObra.nombre)],
  })
  const filas = await leer()
  if (filas.length > 0) return filas
  await db.insert(categoriasManoObra).values(
    CATEGORIAS_INICIALES.map((nombre, i) => ({ tenantId, nombre, orden: i + 1 })),
  )
  return leer()
}

export async function lineasDe(ratioId: string): Promise<AnalisisLinea[]> {
  return db.query.analisisLineas.findMany({
    where: eq(analisisLineas.ratioId, ratioId),
    orderBy: [asc(analisisLineas.tipo), asc(analisisLineas.orden)],
  })
}

/**
 * Recalcula el ratio desde su análisis y lo guarda. Un ratio sin líneas no se
 * toca: conserva el costo que tenía cargado a mano.
 */
export async function recalcularRatio(ratioId: string, tenantId: string): Promise<ResultadoAnalisis | null> {
  const [lineas, categorias, params] = await Promise.all([
    lineasDe(ratioId), categoriasDe(tenantId), getParametros(tenantId),
  ])
  if (lineas.length === 0) {
    // Sin análisis no hay horas que informar.
    await db.update(ratiosCostos)
      .set({ hhFabPorUnidad: 0, hhMontajePorUnidad: 0 })
      .where(eq(ratiosCostos.id, ratioId))
    return null
  }
  const resultado = calcularAnalisis(lineas, categorias)
  await db.update(ratiosCostos)
    .set({ ...camposDelRatio(resultado, params.tipoCambio), fechaActualizacion: new Date() })
    .where(eq(ratiosCostos.id, ratioId))
  return resultado
}

/** Cambió el costo hora de una categoría: se recalculan los ratios que la usan. */
export async function recalcularPorCategoria(categoriaId: string, tenantId: string): Promise<number> {
  const filas = await db
    .selectDistinct({ ratioId: analisisLineas.ratioId })
    .from(analisisLineas)
    .where(eq(analisisLineas.categoriaId, categoriaId))
  for (const f of filas) await recalcularRatio(f.ratioId, tenantId)
  return filas.length
}

/** Todos los ratios de la empresa que tienen análisis (p. ej. tras cambiar el tipo de cambio). */
export async function recalcularTodos(tenantId: string): Promise<number> {
  const filas = await db
    .selectDistinct({ ratioId: analisisLineas.ratioId })
    .from(analisisLineas)
    .innerJoin(ratiosCostos, eq(analisisLineas.ratioId, ratiosCostos.id))
    .innerJoin(subrubros, eq(ratiosCostos.subrubroId, subrubros.id))
    .innerJoin(rubros, eq(subrubros.rubroId, rubros.id))
    .where(eq(rubros.tenantId, tenantId))
  for (const f of filas) await recalcularRatio(f.ratioId, tenantId)
  return filas.length
}

/** Cuántas líneas tiene cada ratio, para marcar en el listado cuáles tienen análisis. */
export async function cantidadDeLineas(ratioIds: string[]): Promise<Map<string, number>> {
  const mapa = new Map<string, number>()
  if (ratioIds.length === 0) return mapa
  const filas = await db
    .select({ ratioId: analisisLineas.ratioId })
    .from(analisisLineas)
    .where(inArray(analisisLineas.ratioId, ratioIds))
  for (const f of filas) mapa.set(f.ratioId, (mapa.get(f.ratioId) ?? 0) + 1)
  return mapa
}

/** Categoría de la empresa, o null. */
export async function categoriaDelTenant(id: string, tenantId: string) {
  return db.query.categoriasManoObra.findFirst({
    where: and(eq(categoriasManoObra.id, id), eq(categoriasManoObra.tenantId, tenantId)),
  }) ?? null
}
