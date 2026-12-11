import { NextResponse } from 'next/server'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'
import { crearTrabajo, trabajosDelProyecto, trabajoToRow } from '@/lib/tekla/servicio'

// Pedidos de dibujo a Tekla de un proyecto. Los toma el conector que corre en
// la PC de oficina técnica (ver conector-tekla/ en el repositorio).

export const GET = withErrorHandling(async (req: Request) => {
  await requireVista('calculo')
  const tenant = await requireTenant()
  const proyectoId = new URL(req.url).searchParams.get('proyectoId')
  if (!isUuid(proyectoId)) return NextResponse.json({ error: 'proyectoId inválido' }, { status: 400 })
  await requireProyecto(proyectoId!)
  const trabajos = await trabajosDelProyecto(tenant.id, proyectoId!)
  return NextResponse.json({ trabajos: trabajos.map(trabajoToRow) })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireVista('calculo')
  const tenant = await requireTenant()
  const b = await req.json().catch(() => ({}))
  if (!isUuid(b.proyectoId)) return NextResponse.json({ error: 'proyectoId inválido' }, { status: 400 })
  await requireProyecto(b.proyectoId)
  const version = Number.isInteger(b.version) && b.version > 0 ? b.version : undefined
  const t = await crearTrabajo(tenant.id, b.proyectoId, user.id, version)
  return NextResponse.json({ trabajo: trabajoToRow(t) })
})
