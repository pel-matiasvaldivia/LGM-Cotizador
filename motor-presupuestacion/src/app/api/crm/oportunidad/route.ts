import { NextResponse } from 'next/server'
import { and, eq, ne } from 'drizzle-orm'
import { db } from '@/db'
import { proyectos, usuarios } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { proyectoDelTenant } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'

// Seguimiento comercial de un proyecto: vendedor a cargo y, si se pierde,
// cuándo y por qué. Un proyecto con contrato firmado ya está ganado.

export const PATCH = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  if (!isUuid(b.proyectoId)) return NextResponse.json({ error: 'proyectoId inválido' }, { status: 400 })
  const p = await proyectoDelTenant(b.proyectoId)
  if (!p) return NextResponse.json({ error: 'Proyecto no encontrado' }, { status: 404 })

  const cambios: Partial<typeof proyectos.$inferInsert> = {}
  if (b.responsable_id !== undefined) {
    if (!b.responsable_id) cambios.responsableId = null
    else {
      const u = isUuid(b.responsable_id) && await db.query.usuarios.findFirst({
        where: and(eq(usuarios.id, b.responsable_id), eq(usuarios.tenantId, tenant.id), ne(usuarios.rol, 'cliente')),
      })
      if (!u) return NextResponse.json({ error: 'Vendedor inválido' }, { status: 400 })
      cambios.responsableId = u.id
    }
  }
  if (b.perdido !== undefined) {
    if (b.perdido && ['aprobado', 'produccion'].includes(p.estado)) {
      return NextResponse.json({ error: 'Con el contrato firmado la venta está ganada' }, { status: 400 })
    }
    const motivo = String(b.motivo || '').trim()
    if (b.perdido && !motivo) return NextResponse.json({ error: 'Indicá el motivo de la pérdida' }, { status: 400 })
    cambios.perdidoAt = b.perdido ? new Date() : null
    cambios.motivoPerdida = b.perdido ? motivo : null
  }
  if (Object.keys(cambios).length > 0) await db.update(proyectos).set(cambios).where(eq(proyectos.id, p.id))
  const [act] = await db.select({
    responsable_id: proyectos.responsableId, perdido_at: proyectos.perdidoAt, motivo_perdida: proyectos.motivoPerdida,
  }).from(proyectos).where(eq(proyectos.id, p.id))
  return NextResponse.json(act)
})
