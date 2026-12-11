import { NextResponse } from 'next/server'
import { construirR04 } from '@/lib/pdf-r04'
import { requireUser, exigirVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { exigirVerificado } from '@/lib/verificacion'

export const GET = withErrorHandling(async (req: Request) => {
  const user = await requireUser()
  exigirVista(user, 'ventas')

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')
  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }

  const proyecto = await requireProyecto(proyectoId)

  // El comercial/admin puede descargar cualquier presupuesto. El cliente sólo
  // el suyo (mismo email) y únicamente una vez enviado.
  const esStaff = user.rol === 'comercial' || user.rol === 'admin'
  if (!esStaff) {
    // "Es mío porque coincide el email" sólo vale si ese email está confirmado.
    exigirVerificado(user)
    const propio = proyecto.email && proyecto.email.toLowerCase() === user.email.toLowerCase()
    if (!propio || proyecto.estado === 'borrador') {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
    }
  }

  const r04 = await construirR04(proyectoId)
  if (!r04) throw new Error('Proyecto no encontrado')

  return new NextResponse(new Uint8Array(r04.buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename=${r04.filename}`,
    },
  })
})
