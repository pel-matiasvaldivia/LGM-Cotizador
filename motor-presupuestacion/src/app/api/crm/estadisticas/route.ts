import { NextResponse } from 'next/server'
import { requireVista } from '@/lib/auth'
import { withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { calcularEstadisticas } from '@/lib/crm-estadisticas'
import { oportunidades } from '@/lib/crm-servicio'

// Estadísticas comerciales de las consultas entradas desde `dias` atrás
// (todas si no se indica), opcionalmente de un solo vendedor.
export const GET = withErrorHandling(async (req: Request) => {
  await requireVista('ventas')
  const tenant = await requireTenant()
  const url = new URL(req.url)
  const dias = Number(url.searchParams.get('dias'))
  const desde = dias > 0 ? new Date(Date.now() - dias * 24 * 60 * 60 * 1000) : undefined
  const vendedor = url.searchParams.get('vendedor')
  let ops = await oportunidades(tenant.id, desde)
  if (vendedor) ops = ops.filter((o) => (o.responsableId ?? 'sin') === vendedor)
  return NextResponse.json(calcularEstadisticas(ops))
})
