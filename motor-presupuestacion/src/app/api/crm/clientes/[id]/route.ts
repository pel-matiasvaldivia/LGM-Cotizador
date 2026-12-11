import { NextResponse } from 'next/server'
import { and, eq, ne } from 'drizzle-orm'
import { db } from '@/db'
import { clientes, usuarios } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { claveCliente } from '@/lib/crm'
import { fichaCliente } from '@/lib/crm-servicio'

type Ctx = { params: Promise<{ id: string }> }

export const GET = withErrorHandling(async (_req: Request, ctx: Ctx) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const ficha = await fichaCliente(tenant.id, id)
  if (!ficha) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })
  return NextResponse.json(ficha)
})

const EDITABLES = {
  nombre: 'nombre', razon_social: 'razonSocial', cuit: 'cuit', email: 'email', telefono: 'telefono',
  contacto: 'contacto', domicilio: 'domicilio', localidad: 'localidad', rubro: 'rubro', notas: 'notas',
} as const

export const PATCH = withErrorHandling(async (req: Request, ctx: Ctx) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const { id } = await ctx.params
  if (!isUuid(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const actual = await db.query.clientes.findFirst({ where: and(eq(clientes.id, id), eq(clientes.tenantId, tenant.id)) })
  if (!actual) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })

  const b = await req.json().catch(() => ({}))
  const cambios: Record<string, unknown> = {}
  for (const [campo, columna] of Object.entries(EDITABLES)) {
    if (b[campo] === undefined) continue
    const v = String(b[campo] ?? '').trim()
    if (campo === 'nombre' && !v) return NextResponse.json({ error: 'El nombre no puede quedar vacío' }, { status: 400 })
    cambios[columna] = campo === 'notas' ? v : v || null
  }
  if (b.responsable_id !== undefined) {
    if (b.responsable_id === null || b.responsable_id === '') cambios.responsableId = null
    else {
      const u = isUuid(b.responsable_id) && await db.query.usuarios.findFirst({
        where: and(eq(usuarios.id, b.responsable_id), eq(usuarios.tenantId, tenant.id), ne(usuarios.rol, 'cliente')),
      })
      if (!u) return NextResponse.json({ error: 'Vendedor inválido' }, { status: 400 })
      cambios.responsableId = u.id
    }
  }
  const siguiente = { ...actual, ...cambios } as typeof actual
  cambios.clave = claveCliente({ dni: siguiente.cuit, email: siguiente.email, razonSocial: siguiente.razonSocial, cliente: siguiente.nombre })

  const dup = await db.query.clientes.findFirst({
    where: and(eq(clientes.tenantId, tenant.id), eq(clientes.clave, cambios.clave as string), ne(clientes.id, id)),
  })
  if (dup) return NextResponse.json({ error: `Ya hay otro cliente con esos datos: ${dup.nombre}` }, { status: 409 })

  await db.update(clientes).set(cambios).where(eq(clientes.id, id))
  return NextResponse.json(await fichaCliente(tenant.id, id))
})
