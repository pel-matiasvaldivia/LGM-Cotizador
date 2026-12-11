import { NextResponse } from 'next/server'
import { and, desc, eq } from 'drizzle-orm'
import { db } from '@/db'
import { teklaTokens } from '@/db/schema'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { crearToken } from '@/lib/tekla/servicio'

// Tokens del conector de Tekla. Sólo el admin: con un token se puede leer el
// modelo de cualquier obra de la empresa.

function fila(t: typeof teklaTokens.$inferSelect) {
  return {
    id: t.id, nombre: t.nombre, prefijo: t.prefijo, created_at: t.createdAt.toISOString(),
    ultimo_uso_at: t.ultimoUsoAt?.toISOString() ?? null, revocado_at: t.revocadoAt?.toISOString() ?? null,
  }
}

export const GET = withErrorHandling(async () => {
  await requireUser(['admin'])
  const tenant = await requireTenant()
  const tokens = await db.query.teklaTokens.findMany({
    where: eq(teklaTokens.tenantId, tenant.id), orderBy: desc(teklaTokens.createdAt),
  })
  return NextResponse.json({ tokens: tokens.map(fila) })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireUser(['admin'])
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  const { fila: t, valor } = await crearToken(tenant.id, String(b.nombre || ''), user.id)
  return NextResponse.json({ token: fila(t), valor })
})

export const DELETE = withErrorHandling(async (req: Request) => {
  await requireUser(['admin'])
  const tenant = await requireTenant()
  const id = new URL(req.url).searchParams.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  await db.update(teklaTokens).set({ revocadoAt: new Date() })
    .where(and(eq(teklaTokens.id, id!), eq(teklaTokens.tenantId, tenant.id)))
  return NextResponse.json({ success: true })
})
