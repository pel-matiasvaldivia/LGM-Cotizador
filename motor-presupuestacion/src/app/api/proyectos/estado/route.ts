import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { db } from '@/db'
import { proyectos } from '@/db/schema'
import { requireUser, exigirVista } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { exigirVerificado } from '@/lib/verificacion'
import { linkReunion, notificarPreaprobacion, notificarPresupuestoEnviado } from '@/lib/notificaciones'

// Ciclo de vida de un presupuesto. El cliente ve el presupuesto (precio + PDF)
// recién a partir de 'enviado'.
const ESTADOS = ['borrador', 'enviado', 'preaprobado', 'contrato', 'aprobado', 'produccion'] as const

// Estados que maneja el cierre de la venta (contrato y orden de producción) y
// que por lo tanto no se setean a mano: los pone el flujo, con su documento
// detrás. Dejarlos acá habilitaría marcar un proyecto como firmado sin contrato.
const ESTADOS_DEL_CIERRE: string[] = ['contrato', 'aprobado', 'produccion']
type Estado = (typeof ESTADOS)[number]

// PATCH → cambia el estado de un proyecto.
//  - El comercial/admin puede llevarlo a cualquier estado (típicamente
//    borrador → enviado para "enviar el presupuesto al cliente").
//  - El cliente dueño sólo puede pre-aprobar (enviado → preaprobado), lo que
//    dispara la coordinación de la reunión con el equipo comercial.
export const PATCH = withErrorHandling(async (req: Request) => {
  const user = await requireUser()
  exigirVista(user, 'ventas')

  const { proyectoId, estado } = await req.json()
  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }
  if (!ESTADOS.includes(estado)) {
    return NextResponse.json({ error: 'Estado inválido' }, { status: 400 })
  }

  if (ESTADOS_DEL_CIERRE.includes(estado)) {
    return NextResponse.json(
      { error: 'Ese estado lo pone el cierre de la venta (contrato / orden de producción)' },
      { status: 400 },
    )
  }

  const proyecto = await requireProyecto(proyectoId)

  const esStaff = user.rol === 'comercial' || user.rol === 'admin'
  if (!esStaff) {
    // El cliente sólo puede pre-aprobar su propio presupuesto ya enviado, y
    // "propio" exige tener el email confirmado.
    exigirVerificado(user)
    const propio = proyecto.email && proyecto.email.toLowerCase() === user.email.toLowerCase()
    const transicionValida = estado === 'preaprobado' && proyecto.estado === 'enviado'
    if (!propio || !transicionValida) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
    }
  }

  await db.update(proyectos)
    .set({
      estado: estado as Estado,
      // La primera vez que sale el presupuesto: mide el tiempo de respuesta.
      ...(estado === 'enviado' && !proyecto.enviadoAt ? { enviadoAt: new Date() } : {}),
    })
    .where(eq(proyectos.id, proyectoId))

  const actualizado = { ...proyecto, estado: estado as Estado }

  // Disparadores de notificación según el nuevo estado.
  if (estado === 'enviado') {
    await notificarPresupuestoEnviado(actualizado)
  } else if (estado === 'preaprobado') {
    await notificarPreaprobacion(actualizado)
    return NextResponse.json({ success: true, estado, reunionUrl: linkReunion(actualizado) })
  }

  return NextResponse.json({ success: true, estado })
})
