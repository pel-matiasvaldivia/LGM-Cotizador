import { NextResponse } from 'next/server'
import { csvFlexxusDeProyecto, FlexxusError } from '@/lib/flexxus-export'
import { requireVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'

// POST { proyectoId } → CSV Flexxus (mismo resultado que GET /api/export/flexxus).
export const POST = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')

  const { proyectoId } = await req.json()
  if (!isUuid(proyectoId)) return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })

  try {
    const { csv, codigo } = await csvFlexxusDeProyecto(proyectoId)
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="flexxus_${codigo}.csv"`,
      },
    })
  } catch (e) {
    if (e instanceof FlexxusError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
})
