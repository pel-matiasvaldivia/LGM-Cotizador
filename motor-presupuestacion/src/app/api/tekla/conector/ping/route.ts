import { NextResponse } from 'next/server'
import { withErrorHandling } from '@/lib/api-helpers'
import { requireConector } from '@/lib/tekla/servicio'
import { VERSION_CONTRATO } from '@/lib/tekla/trabajo'

// Para que el conector compruebe la dirección y el token al arrancar.
export const GET = withErrorHandling(async (req: Request) => {
  const { tenant, token } = await requireConector(req)
  return NextResponse.json({ ok: true, empresa: tenant.nombre, token: token.nombre, version: VERSION_CONTRATO })
})
