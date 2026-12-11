import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { teklaTrabajos } from '@/db/schema'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireConector, trabajoDelTenant } from '@/lib/tekla/servicio'
import { procesarResultado, validarPiezas, type TrabajoParaTekla } from '@/lib/tekla/trabajo'

type Ctx = { params: Promise<{ id: string }> }

// Lo que devuelve el conector: las piezas del modelo de Tekla (o el error).
// Se arma el despiece y se compara con lo que se mandó a dibujar.
export const POST = withErrorHandling(async (req: Request, ctx: Ctx) => {
  const { tenant } = await requireConector(req)
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const t = await trabajoDelTenant(id, tenant.id)
  if (t.estado !== 'en_proceso') {
    return NextResponse.json({ error: `El trabajo está ${t.estado}: hay que tomarlo antes` }, { status: 409 })
  }

  const b = await req.json().catch(() => ({}))
  const tekla = b.tekla && typeof b.tekla === 'object'
    ? {
        version: String(b.tekla.version ?? '').slice(0, 40),
        modelo: String(b.tekla.modelo ?? '').slice(0, 200),
        creadas: Number(b.tekla.creadas) || 0,
        actualizadas: Number(b.tekla.actualizadas) || 0,
        borradas: Number(b.tekla.borradas) || 0,
        avisos: Array.isArray(b.tekla.avisos) ? b.tekla.avisos.slice(0, 50).map((a: unknown) => String(a).slice(0, 300)) : [],
      }
    : null

  if (b.error) {
    await db.update(teklaTrabajos)
      .set({ estado: 'error', error: String(b.error).slice(0, 1000), tekla, completadoAt: new Date() })
      .where(eq(teklaTrabajos.id, id))
    return NextResponse.json({ ok: true })
  }

  const v = validarPiezas(b.piezas)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  const r = procesarResultado(v.piezas, t.modelo as TrabajoParaTekla)
  await db.update(teklaTrabajos).set({
    estado: 'completado',
    completadoAt: new Date(),
    tekla,
    piezas: v.piezas,
    despiece: r.lineas,
    resumen: r.resumen,
    cambios: r.cambios,
  }).where(eq(teklaTrabajos.id, id))
  return NextResponse.json({ ok: true, renglones: r.lineas.length, cambios: r.cambios.length, resumen: r.resumen })
})
