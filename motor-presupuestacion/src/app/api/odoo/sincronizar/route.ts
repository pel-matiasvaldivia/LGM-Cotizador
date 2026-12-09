import { NextResponse } from 'next/server'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/db'
import { proyectos, sincronizacionesOdoo } from '@/db/schema'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'
import { sincronizarProyecto } from '@/lib/odoo/sincronizacion'

// Reintentar la sincronización con Odoo, y ver qué quedó pendiente.
//
// POR QUÉ HACE FALTA UN REINTENTO A MANO. La sincronización corre sola en los
// cuatro hitos de la venta y no frena la operación si el ERP no contesta: una
// caída de Odoo no puede ser una caída del área comercial. El precio de esa
// decisión es que algo puede quedar sin mandar, y entonces tiene que haber una
// manera de mandarlo después sin tener que volver a firmar el contrato.
//
// Como la sincronización es idempotente —cada registro se reconoce por su
// referencia externa y, si se perdió, por su llave natural— correr esto de
// nuevo sobre un proyecto que ya entró no duplica nada: completa lo que falte y
// actualiza los campos de los que el cotizador es dueño. Sirve igual para los
// proyectos que existían antes de que esto existiera.

export const POST = withErrorHandling(async (req: Request) => {
  await requireUser(['admin', 'comercial'])

  const body = await req.json().catch(() => ({}))

  // Un proyecto puntual.
  if (body.proyectoId) {
    if (!isUuid(body.proyectoId)) {
      return NextResponse.json({ error: 'proyectoId inválido' }, { status: 400 })
    }
    // Valida que el proyecto sea de la empresa del dominio antes de tocar nada.
    const proyecto = await requireProyecto(body.proyectoId)
    const resultado = await sincronizarProyecto(proyecto.id, 'manual')
    return NextResponse.json({ resultado })
  }

  // Todo lo que tenga una venta cerrada o en curso. Se excluye el borrador: un
  // proyecto que nadie cotizó todavía no tiene por qué ocupar el padrón del
  // ERP, y son la mayoría.
  const tenant = await requireTenant()
  const pendientes = await db.query.proyectos.findMany({
    where: and(
      eq(proyectos.tenantId, tenant.id),
      inArray(proyectos.estado, ['preaprobado', 'contrato', 'aprobado', 'produccion']),
    ),
    columns: { id: true, codigo: true },
    orderBy: desc(proyectos.createdAt),
    limit: 200,
  })

  const resultados = []
  for (const p of pendientes) {
    // En serie y no en paralelo: son escrituras en un ERP que corre en el mismo
    // servidor, y veinte corridas simultáneas compiten por la misma base.
    const r = await sincronizarProyecto(p.id, 'manual')
    resultados.push({ codigo: p.codigo, estado: r.estado, avisos: r.avisos, error: r.error })
  }

  return NextResponse.json({
    corridos: resultados.length,
    ok: resultados.filter((r) => r.estado === 'ok').length,
    parciales: resultados.filter((r) => r.estado === 'parcial').length,
    errores: resultados.filter((r) => r.estado === 'error').length,
    resultados,
  })
})

/** Lo último que se intentó: la lista de lo que falta mandar al ERP. */
export const GET = withErrorHandling(async (req: Request) => {
  await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')

  if (proyectoId) {
    if (!isUuid(proyectoId)) {
      return NextResponse.json({ error: 'proyectoId inválido' }, { status: 400 })
    }
    await requireProyecto(proyectoId)
    const filas = await db.query.sincronizacionesOdoo.findMany({
      where: eq(sincronizacionesOdoo.proyectoId, proyectoId),
      orderBy: desc(sincronizacionesOdoo.createdAt),
      limit: 20,
    })
    return NextResponse.json({ sincronizaciones: filas })
  }

  const filas = await db.query.sincronizacionesOdoo.findMany({
    where: and(
      eq(sincronizacionesOdoo.tenantId, tenant.id),
      inArray(sincronizacionesOdoo.estado, ['error', 'parcial']),
    ),
    orderBy: desc(sincronizacionesOdoo.createdAt),
    limit: 100,
  })
  return NextResponse.json({ sincronizaciones: filas })
})
