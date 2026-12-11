import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { teklaTrabajos } from '@/db/schema'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireConector, trabajoDelTenant } from '@/lib/tekla/servicio'

type Ctx = { params: Promise<{ id: string }> }

// El conector toma el trabajo y recibe el modelo a dibujar.
export const POST = withErrorHandling(async (req: Request, ctx: Ctx) => {
  const { tenant, token } = await requireConector(req)
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const t = await trabajoDelTenant(id, tenant.id)
  if (!['pendiente', 'en_proceso'].includes(t.estado)) {
    return NextResponse.json({ error: `El trabajo está ${t.estado}` }, { status: 409 })
  }
  await db.update(teklaTrabajos)
    .set({ estado: 'en_proceso', tomadoAt: new Date(), tokenId: token.id, error: null })
    .where(eq(teklaTrabajos.id, id))
  return NextResponse.json(t.modelo)
})
