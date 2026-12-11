import { NextResponse } from 'next/server'
import { withErrorHandling } from '@/lib/api-helpers'
import { requireConector, trabajosParaConector } from '@/lib/tekla/servicio'

// Los trabajos que esperan al conector, del más viejo al más nuevo.
export const GET = withErrorHandling(async (req: Request) => {
  const { tenant } = await requireConector(req)
  const trabajos = await trabajosParaConector(tenant.id)
  return NextResponse.json({
    trabajos: trabajos.map((t) => ({
      id: t.id,
      estado: t.estado,
      proyecto: t.proyecto.codigo,
      cliente: t.proyecto.razonSocial || t.proyecto.cliente,
      calculo_version: t.calculoVersion,
      creado: t.createdAt.toISOString(),
    })),
  })
})
