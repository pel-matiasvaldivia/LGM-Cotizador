import { NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { actividadesCrm, clientes, proyectos, TIPOS_ACTIVIDAD, type TipoActividad } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { agenda } from '@/lib/crm-servicio'

// Actividades de seguimiento: cada contacto con el cliente y la próxima acción
// comprometida. GET devuelve la agenda (lo pendiente), de todos o la propia.

const fecha = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)

export const GET = withErrorHandling(async (req: Request) => {
  const user = await requireVista('ventas')
  const tenant = await requireTenant()
  const mias = new URL(req.url).searchParams.get('mias') === '1'
  return NextResponse.json({ agenda: await agenda(tenant.id, mias ? user.id : undefined) })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireVista('ventas')
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  if (!isUuid(b.cliente_id)) return NextResponse.json({ error: 'Falta el cliente' }, { status: 400 })
  const cliente = await db.query.clientes.findFirst({
    where: and(eq(clientes.id, b.cliente_id), eq(clientes.tenantId, tenant.id)),
  })
  if (!cliente) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })

  let proyectoId: string | null = null
  if (b.proyecto_id) {
    const p = isUuid(b.proyecto_id) && await db.query.proyectos.findFirst({
      where: and(eq(proyectos.id, b.proyecto_id), eq(proyectos.tenantId, tenant.id)),
    })
    if (!p) return NextResponse.json({ error: 'Proyecto inválido' }, { status: 400 })
    proyectoId = p.id
  }
  const descripcion = String(b.descripcion || '').trim()
  const proxima = String(b.proxima_accion || '').trim()
  if (!descripcion && !proxima) {
    return NextResponse.json({ error: 'Contá qué pasó o cuál es el próximo paso' }, { status: 400 })
  }
  const tipo: TipoActividad = TIPOS_ACTIVIDAD.includes(b.tipo) ? b.tipo : 'nota'

  // Registrar un contacto nuevo cierra los seguimientos que estaban pendientes
  // con ese cliente: se cumplieron con este contacto.
  if (b.cierra_pendientes) {
    await db.update(actividadesCrm).set({ proximaHecha: true })
      .where(and(eq(actividadesCrm.clienteId, cliente.id), eq(actividadesCrm.proximaHecha, false)))
  }

  const [a] = await db.insert(actividadesCrm).values({
    tenantId: tenant.id,
    clienteId: cliente.id,
    proyectoId,
    usuarioId: user.id,
    tipo,
    descripcion,
    fecha: b.fecha && !Number.isNaN(Date.parse(b.fecha)) ? new Date(b.fecha) : new Date(),
    proximaAccion: proxima || null,
    proximaFecha: proxima ? fecha(b.proxima_fecha) : null,
  }).returning()
  return NextResponse.json({ id: a.id })
})

export const PATCH = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  if (!isUuid(b.id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const cambios: Partial<typeof actividadesCrm.$inferInsert> = {}
  if (b.proxima_hecha !== undefined) cambios.proximaHecha = !!b.proxima_hecha
  if (b.proxima_fecha !== undefined) cambios.proximaFecha = fecha(b.proxima_fecha)
  if (b.descripcion !== undefined) cambios.descripcion = String(b.descripcion).trim()
  const r = await db.update(actividadesCrm).set(cambios)
    .where(and(eq(actividadesCrm.id, b.id), eq(actividadesCrm.tenantId, tenant.id))).returning({ id: actividadesCrm.id })
  if (r.length === 0) return NextResponse.json({ error: 'Actividad no encontrada' }, { status: 404 })
  return NextResponse.json({ success: true })
})

export const DELETE = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const id = new URL(req.url).searchParams.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  await db.delete(actividadesCrm).where(and(eq(actividadesCrm.id, id!), eq(actividadesCrm.tenantId, tenant.id)))
  return NextResponse.json({ success: true })
})
