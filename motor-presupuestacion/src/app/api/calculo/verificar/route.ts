import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { rechazar, verificar } from '@/lib/calculo-servicio'

// La comprobación técnica del cálculo.
//
//   POST { calculoId, nombre, matricula, observaciones }  verifica
//   POST { calculoId, rechazar: true, motivo }            rechaza
//
// Verificar deja el nombre y la matrícula de quien lo hace. Rechazar deja el
// motivo. Las dos cosas quedan en el expediente, porque la pregunta que
// alguien va a hacer dentro de dos años no es qué perfil se puso, es quién
// dijo que ese perfil servía.

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  if (!isUuid(body.calculoId)) {
    return NextResponse.json({ error: 'Falta calculoId' }, { status: 400 })
  }
  const calculoId = String(body.calculoId)

  if (body.rechazar === true) {
    const fila = await rechazar(tenant.id, calculoId, user, String(body.motivo ?? ''))
    return NextResponse.json({
      success: true,
      estado: fila.estado,
      observaciones: fila.observaciones,
    })
  }

  const fila = await verificar(tenant.id, calculoId, user, {
    nombre: String(body.nombre ?? ''),
    matricula: String(body.matricula ?? ''),
    observaciones: typeof body.observaciones === 'string' ? body.observaciones : '',
  })

  return NextResponse.json({
    success: true,
    estado: fila.estado,
    verificado_nombre: fila.verificadoNombre,
    verificado_matricula: fila.verificadoMatricula,
    verificado_at: fila.verificadoAt,
  })
})
