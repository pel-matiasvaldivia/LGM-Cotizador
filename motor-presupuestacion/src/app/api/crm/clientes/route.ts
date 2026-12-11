import { NextResponse } from 'next/server'
import { db } from '@/db'
import { clientes } from '@/db/schema'
import { requireVista } from '@/lib/auth'
import { withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { claveCliente } from '@/lib/crm'
import { clienteToRow, listarClientes } from '@/lib/crm-servicio'

// Clientes del CRM: listado con su actividad y alta manual (un prospecto que
// todavía no pidió presupuesto también se sigue).

export const GET = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const url = new URL(req.url)
  const lista = await listarClientes(tenant.id, {
    q: url.searchParams.get('q')?.trim() || undefined,
    responsableId: url.searchParams.get('responsable') || undefined,
  })
  return NextResponse.json({ clientes: lista })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireVista('ventas')
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  const nombre = String(b.nombre || '').trim()
  if (!nombre) return NextResponse.json({ error: 'Falta el nombre del cliente' }, { status: 400 })
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const clave = claveCliente({ dni: texto(b.cuit), email: texto(b.email), razonSocial: texto(b.razon_social), cliente: nombre })

  const [c] = await db.insert(clientes).values({
    tenantId: tenant.id,
    clave,
    nombre,
    razonSocial: texto(b.razon_social),
    cuit: texto(b.cuit),
    email: texto(b.email)?.toLowerCase() ?? null,
    telefono: texto(b.telefono),
    contacto: texto(b.contacto),
    domicilio: texto(b.domicilio),
    localidad: texto(b.localidad),
    rubro: texto(b.rubro),
    origen: texto(b.origen) ?? 'manual',
    responsableId: user.id,
  }).onConflictDoNothing().returning()
  if (!c) {
    return NextResponse.json({ error: 'Ya existe un cliente con ese CUIT, email o nombre' }, { status: 409 })
  }
  return NextResponse.json({ cliente: clienteToRow(c) })
})
