import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireOrdenDelProyecto } from '@/lib/scope'
import { requireTenant } from '@/lib/tenant'
import { cargarDespieceCalculado, requireSector } from '@/lib/produccion'
import { despieceDelCalculo } from '@/lib/calculo-servicio'

// Pasar el despiece del cálculo a la orden de producción.
//
//   GET  ?proyectoId=…   muestra qué se va a cargar, sin cargarlo
//   POST { proyectoId }  lo carga como lista de materiales de la orden
//
// Sólo entra un cálculo VERIFICADO. Mientras está en borrador es una
// propuesta del motor, y mandar a cortar acero contra una propuesta que nadie
// revisó es exactamente lo que este circuito existe para evitar.

export const GET = withErrorHandling(async (req: Request) => {
  const user = await requireUser(['admin', 'comercial'])
  requireSector(user, 'oficina_tecnica')
  const tenant = await requireTenant()

  const proyectoId = new URL(req.url).searchParams.get('proyectoId')
  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }

  const r = await despieceDelCalculo(tenant.id, proyectoId)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.estado })

  return NextResponse.json({
    calculo: {
      id: r.fila.id,
      version: r.fila.version,
      verificado_nombre: r.fila.verificadoNombre,
      verificado_matricula: r.fila.verificadoMatricula,
      verificado_at: r.fila.verificadoAt,
      peso_estructura_kg: r.fila.pesoEstructuraKg,
      kg_por_m2: r.fila.kgPorM2,
    },
    lineas: r.lineas,
    peso_total_kg: Number(r.lineas.reduce((s, l) => s + l.pesoUnitarioKg * l.cantidad, 0).toFixed(1)),
  })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  if (!isUuid(body.proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }
  const proyectoId = String(body.proyectoId)
  const orden = await requireOrdenDelProyecto(proyectoId)

  const r = await despieceDelCalculo(tenant.id, proyectoId)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.estado })

  const cantidad = await cargarDespieceCalculado(
    orden, r.fila.id, r.lineas, user,
    `${r.lineas.length} renglones del cálculo v${r.fila.version}, `
    + `verificado por ${r.fila.verificadoNombre} (matrícula ${r.fila.verificadoMatricula}): `
    + `${r.fila.pesoEstructuraKg} kg, ${r.fila.kgPorM2} kg/m²`,
  )

  return NextResponse.json({
    success: true,
    renglones: cantidad,
    version: r.fila.version,
    peso_estructura_kg: r.fila.pesoEstructuraKg,
  })
})
