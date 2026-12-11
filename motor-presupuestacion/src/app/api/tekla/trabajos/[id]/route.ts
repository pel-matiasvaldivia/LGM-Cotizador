import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { teklaTrabajos } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireOrdenDelProyecto } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'
import { cargarMateriales } from '@/lib/produccion'
import { trabajoDelTenant, trabajoToRow } from '@/lib/tekla/servicio'
import type { LineaTekla, ResultadoTekla } from '@/lib/tekla/trabajo'

type Ctx = { params: Promise<{ id: string }> }

// DELETE → cancela un pedido que todavía no terminó.
export const DELETE = withErrorHandling(async (_req: Request, ctx: Ctx) => {
  await requireVista('calculo')
  const tenant = await requireTenant()
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const t = await trabajoDelTenant(id, tenant.id)
  if (!['pendiente', 'en_proceso', 'error'].includes(t.estado)) {
    return NextResponse.json({ error: 'Ese trabajo ya terminó' }, { status: 409 })
  }
  const [act] = await db.update(teklaTrabajos).set({ estado: 'cancelado' }).where(eq(teklaTrabajos.id, id)).returning()
  return NextResponse.json({ trabajo: trabajoToRow(act) })
})

// POST → carga el despiece que devolvió Tekla en la orden de producción. Es
// tarea de oficina técnica: reemplaza los subconjuntos de estructura que
// vienen de Tekla y deja el resto (fundaciones, cubierta…) como estaba.
export const POST = withErrorHandling(async (_req: Request, ctx: Ctx) => {
  const user = await requireVista('produccion')
  const tenant = await requireTenant()
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const t = await trabajoDelTenant(id, tenant.id)
  if (t.estado !== 'completado' || !Array.isArray(t.despiece)) {
    return NextResponse.json({ error: 'Ese trabajo todavía no tiene despiece de Tekla' }, { status: 409 })
  }
  const orden = await requireOrdenDelProyecto(t.proyectoId)
  const lineas = t.despiece as LineaTekla[]
  const cantidad = await cargarMateriales(orden, lineas.map((l) => ({ ...l, stock: null })), 'tekla', user)
  const [act] = await db.update(teklaTrabajos).set({ aplicadoAt: new Date() }).where(eq(teklaTrabajos.id, id)).returning()
  const resumen = t.resumen as ResultadoTekla['resumen'] | null
  return NextResponse.json({ cargados: cantidad, pesoKg: resumen?.pesoKg ?? null, trabajo: trabajoToRow(act) })
})
