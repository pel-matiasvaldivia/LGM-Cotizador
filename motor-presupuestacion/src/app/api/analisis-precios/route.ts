import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { analisisLineas } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireRatio } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'
import { AuthError } from '@/lib/errors'
import { calcularAnalisis } from '@/lib/analisis-precios'
import { categoriaDelTenant, categoriasDe, lineasDe, recalcularRatio } from '@/lib/analisis-servicio'

// Análisis de precios de un subrubro: sus materiales y sus tiempos de
// ejecución. Cada cambio recalcula el costo unitario del ratio.

function lineaToRow(l: typeof analisisLineas.$inferSelect) {
  return {
    id: l.id,
    tipo: l.tipo,
    descripcion: l.descripcion,
    unidad: l.unidad,
    cantidad: l.cantidad,
    desperdicio_pct: l.desperdicioPct,
    precio_unitario_usd: l.precioUnitarioUsd,
    categoria_id: l.categoriaId,
    etapa: l.etapa,
    orden: l.orden,
  }
}

async function respuesta(ratioId: string, tenantId: string) {
  const [lineas, categorias] = await Promise.all([lineasDe(ratioId), categoriasDe(tenantId)])
  return NextResponse.json({
    lineas: lineas.map(lineaToRow),
    resultado: lineas.length > 0 ? calcularAnalisis(lineas, categorias) : null,
    categorias: categorias.map((c) => ({ id: c.id, nombre: c.nombre, costo_hora_usd: c.costoHoraUsd })),
  })
}

/** La línea y su ratio, siempre que sean de la empresa. */
async function lineaDelTenant(id: string) {
  const linea = await db.query.analisisLineas.findFirst({ where: eq(analisisLineas.id, id) })
  if (!linea) throw new AuthError('Línea no encontrada', 404)
  await requireRatio(linea.ratioId)
  return linea
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/** Campos editables de una línea, validados. */
async function campos(body: Record<string, unknown>, tenantId: string) {
  const c: Partial<typeof analisisLineas.$inferInsert> = {}
  if (body.descripcion !== undefined) c.descripcion = String(body.descripcion).trim()
  if (body.unidad !== undefined) c.unidad = String(body.unidad).trim()
  if (body.cantidad !== undefined) c.cantidad = num(body.cantidad)
  if (body.desperdicio_pct !== undefined) c.desperdicioPct = Math.min(num(body.desperdicio_pct), 100)
  if (body.precio_unitario_usd !== undefined) c.precioUnitarioUsd = num(body.precio_unitario_usd)
  if (body.etapa !== undefined) c.etapa = body.etapa === 'montaje' ? 'montaje' : 'fabricacion'
  if (body.categoria_id !== undefined) {
    if (body.categoria_id === null || body.categoria_id === '') c.categoriaId = null
    else if (isUuid(body.categoria_id) && (await categoriaDelTenant(String(body.categoria_id), tenantId))) {
      c.categoriaId = String(body.categoria_id)
    } else throw new AuthError('Categoría inválida', 400)
  }
  return c
}

export const GET = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const ratioId = new URL(req.url).searchParams.get('ratioId')
  if (!isUuid(ratioId)) return NextResponse.json({ error: 'ratioId inválido' }, { status: 400 })
  await requireRatio(ratioId!)
  return respuesta(ratioId!, tenant.id)
})

export const POST = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const body = await req.json().catch(() => ({}))
  if (!isUuid(body.ratioId)) return NextResponse.json({ error: 'ratioId inválido' }, { status: 400 })
  await requireRatio(body.ratioId)
  const tipo = body.tipo === 'mano_obra' ? 'mano_obra' : 'material'
  const existentes = await lineasDe(body.ratioId)
  await db.insert(analisisLineas).values({
    ratioId: body.ratioId,
    tipo,
    descripcion: tipo === 'material' ? 'Material' : 'Mano de obra',
    unidad: tipo === 'material' ? 'u' : 'h',
    ...(await campos(body, tenant.id)),
    orden: existentes.length + 1,
  })
  await recalcularRatio(body.ratioId, tenant.id)
  return respuesta(body.ratioId, tenant.id)
})

export const PATCH = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const body = await req.json().catch(() => ({}))
  if (!isUuid(body.id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const linea = await lineaDelTenant(body.id)
  const cambios = await campos(body, tenant.id)
  if (Object.keys(cambios).length > 0) {
    await db.update(analisisLineas).set(cambios).where(eq(analisisLineas.id, linea.id))
    await recalcularRatio(linea.ratioId, tenant.id)
  }
  return respuesta(linea.ratioId, tenant.id)
})

export const DELETE = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const id = new URL(req.url).searchParams.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const linea = await lineaDelTenant(id!)
  await db.delete(analisisLineas).where(eq(analisisLineas.id, linea.id))
  await recalcularRatio(linea.ratioId, tenant.id)
  return respuesta(linea.ratioId, tenant.id)
})
