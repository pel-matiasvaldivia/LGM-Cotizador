import { NextResponse } from 'next/server'
import { requireVista } from '@/lib/auth'
import { withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import { vendedores } from '@/lib/crm-servicio'

// Quiénes pueden tener clientes a cargo (sector comercial y admin).
export const GET = withErrorHandling(async () => {
  await requireVista('ventas')
  return NextResponse.json({ vendedores: await vendedores((await requireTenant()).id) })
})
