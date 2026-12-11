import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { analisisLineas, categoriasManoObra } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { categoriaDelTenant, categoriasDe, recalcularPorCategoria, recalcularRatio } from '@/lib/analisis-servicio'

// Categorías de mano de obra y su costo hora empresa. Cambiar un costo hora
// recalcula todos los subrubros cuyo análisis usa esa categoría.

async function listar(tenantId: string, recalculados = 0) {
  const categorias = await categoriasDe(tenantId)
  return NextResponse.json({
    categorias: categorias.map((c) => ({ id: c.id, nombre: c.nombre, costo_hora_usd: c.costoHoraUsd, orden: c.orden })),
    recalculados,
  })
}

const costo = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export const GET = withErrorHandling(async () => {
  await requireVista('ventas')
  return listar((await requireTenant()).id)
})

export const POST = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const body = await req.json().catch(() => ({}))
  const nombre = String(body.nombre || '').trim()
  if (!nombre) return NextResponse.json({ error: 'Falta el nombre' }, { status: 400 })
  const existentes = await categoriasDe(tenant.id)
  await db.insert(categoriasManoObra).values({
    tenantId: tenant.id, nombre, costoHoraUsd: costo(body.costo_hora_usd) ?? 0, orden: existentes.length + 1,
  })
  return listar(tenant.id)
})

export const PATCH = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const body = await req.json().catch(() => ({}))
  if (!isUuid(body.id) || !(await categoriaDelTenant(body.id, tenant.id))) {
    return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 })
  }
  const cambios: Partial<typeof categoriasManoObra.$inferInsert> = {}
  if (body.nombre !== undefined) {
    const nombre = String(body.nombre).trim()
    if (!nombre) return NextResponse.json({ error: 'El nombre no puede estar vacío' }, { status: 400 })
    cambios.nombre = nombre
  }
  if (body.costo_hora_usd !== undefined) {
    const c = costo(body.costo_hora_usd)
    if (c === null) return NextResponse.json({ error: 'Costo hora inválido' }, { status: 400 })
    cambios.costoHoraUsd = c
  }
  if (Object.keys(cambios).length === 0) return listar(tenant.id)
  await db.update(categoriasManoObra).set(cambios)
    .where(and(eq(categoriasManoObra.id, body.id), eq(categoriasManoObra.tenantId, tenant.id)))
  const recalculados = cambios.costoHoraUsd !== undefined ? await recalcularPorCategoria(body.id, tenant.id) : 0
  return listar(tenant.id, recalculados)
})

export const DELETE = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const id = new URL(req.url).searchParams.get('id')
  if (!isUuid(id) || !(await categoriaDelTenant(id!, tenant.id))) {
    return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 })
  }
  // Las líneas que la usaban quedan sin categoría (sin costo): se recalculan.
  const afectadas = await db.selectDistinct({ ratioId: analisisLineas.ratioId })
    .from(analisisLineas).where(eq(analisisLineas.categoriaId, id!))
  await db.delete(categoriasManoObra)
    .where(and(eq(categoriasManoObra.id, id!), eq(categoriasManoObra.tenantId, tenant.id)))
  for (const a of afectadas) await recalcularRatio(a.ratioId, tenant.id)
  return listar(tenant.id, afectadas.length)
})
