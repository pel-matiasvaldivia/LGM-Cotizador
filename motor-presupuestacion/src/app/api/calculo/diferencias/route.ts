import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { calculoParaPlanos } from '@/lib/calculo-servicio'
import { diferencias, modeloDesdeCalculo } from '@/lib/cad/modelo-estructural'
import type { Calculo } from '@/lib/calculo/estructura'

// Qué cambió, pieza por pieza, entre dos versiones del cálculo.
//
//   GET /api/calculo/diferencias?proyectoId=…&desde=2&hasta=3
//
// Es lo que revisa oficina técnica cuando el cálculo cambia: no "la versión 3
// reemplaza a la 2", sino qué columnas cambiaron de perfil, qué correas se
// agregaron, qué se movió. Las piezas se comparan por su llave (COL-3-A), que
// es la misma que lleva el IFC: lo que esta lista dice que cambió es lo mismo
// que Tekla marca al actualizar el modelo.
export const GET = withErrorHandling(async (req: Request) => {
  await requireUser(['comercial', 'admin'])

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')
  const desde = Number(url.searchParams.get('desde'))
  const hasta = Number(url.searchParams.get('hasta'))

  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }
  if (!Number.isInteger(desde) || !Number.isInteger(hasta) || desde < 1 || hasta < 1) {
    return NextResponse.json({ error: 'desde y hasta son números de versión del cálculo' }, { status: 400 })
  }

  const proyecto = await requireProyecto(proyectoId)
  const [a, b] = await Promise.all([
    calculoParaPlanos(proyecto.tenantId, proyecto.id, desde),
    calculoParaPlanos(proyecto.tenantId, proyecto.id, hasta),
  ])
  if (!a || !b) {
    return NextResponse.json({ error: `No existe la versión ${!a ? desde : hasta} del cálculo` }, { status: 404 })
  }

  const cambios = diferencias(
    modeloDesdeCalculo(a.resultado as unknown as Calculo),
    modeloDesdeCalculo(b.resultado as unknown as Calculo),
  )

  // Agrupado por tipo y por cambio: "18 columnas, W310x38.7 → W360x44" se lee;
  // dieciocho renglones iguales no.
  const grupos = new Map<string, { tipo: string; antes: string; despues: string; claves: string[] }>()
  for (const c of cambios) {
    const k = `${c.tipo}|${c.antes}|${c.despues}`
    const g = grupos.get(k) ?? { tipo: c.tipo, antes: c.antes, despues: c.despues, claves: [] }
    g.claves.push(c.clave)
    grupos.set(k, g)
  }

  return NextResponse.json({
    desde: { version: a.version, estado: a.estado },
    hasta: { version: b.version, estado: b.estado },
    total: cambios.length,
    resumen: [...grupos.values()].map((g) => ({ ...g, piezas: g.claves.length })),
    cambios,
  })
})
