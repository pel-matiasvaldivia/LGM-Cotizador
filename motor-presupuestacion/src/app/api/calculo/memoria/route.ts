import { NextResponse } from 'next/server'
import { and, desc, eq } from 'drizzle-orm'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant, getTenantPorId } from '@/lib/tenant'
import { brandDesdeTenant } from '@/lib/branding'
import { emisorDesdeTenant } from '@/lib/pdf-emisor'
import { generarMemoriaCalculoPDF } from '@/lib/pdf-memoria-calculo'
import { AuthError } from '@/lib/errors'
import { db } from '@/db'
import { calculosEstructura, proyectos } from '@/db/schema'

// La memoria de cálculo en PDF.
//
//   GET ?proyectoId=…            la última versión
//   GET ?proyectoId=…&version=2  una versión concreta
//
// Una versión sin verificar también se puede imprimir, y sale con la leyenda
// de que es un borrador. Es a propósito: el ingeniero necesita leerla en
// papel ANTES de firmarla, y si sólo se pudiera imprimir lo ya firmado,
// tendría que firmar para poder revisar.

export const GET = withErrorHandling(async (req: Request) => {
  // La memoria se lee para revisar y para adjuntar al presupuesto, así que
  // no se restringe por sector: lo que importa es el estado del cálculo.
  const user = await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')
  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }

  const proyecto = await db.query.proyectos.findFirst({
    where: and(eq(proyectos.id, proyectoId), eq(proyectos.tenantId, tenant.id)),
  })
  if (!proyecto) throw new AuthError('Proyecto no encontrado', 404)

  const pedida = Number(url.searchParams.get('version'))
  const fila = await db.query.calculosEstructura.findFirst({
    where: Number.isFinite(pedida) && pedida > 0
      ? and(
        eq(calculosEstructura.proyectoId, proyectoId),
        eq(calculosEstructura.tenantId, tenant.id),
        eq(calculosEstructura.version, pedida),
      )
      : and(
        eq(calculosEstructura.proyectoId, proyectoId),
        eq(calculosEstructura.tenantId, tenant.id),
      ),
    orderBy: [desc(calculosEstructura.version)],
  })
  if (!fila) throw new AuthError('Este proyecto todavía no tiene cálculo estructural', 404)

  const emisorTenant = await getTenantPorId(proyecto.tenantId)
  const emisor = emisorDesdeTenant(emisorTenant, brandDesdeTenant(emisorTenant))
  const buffer = await generarMemoriaCalculoPDF(fila, proyecto, emisor)

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition':
        `inline; filename=memoria-${proyecto.codigo}-v${fila.version}.pdf`,
    },
  })
})
