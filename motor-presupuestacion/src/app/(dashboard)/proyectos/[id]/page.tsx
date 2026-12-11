import { asc, desc, eq } from 'drizzle-orm'
import { notFound, redirect } from 'next/navigation'
import { db } from '@/db'
import { datosTecnicos, documentosProyecto, presupuestoBaseItems } from '@/db/schema'
import { contratoToRow, datosTecnicosToRow, itemToRow, ordenToRow, proyectoToRow } from '@/lib/serializers'
import { getContrato, getOrdenProduccion } from '@/lib/cierre'
import { isUuid } from '@/lib/api-helpers'
import { calcularResumen } from '@/lib/calculator'
import { getParametros } from '@/lib/parametros'
import { proyectoDelTenant } from '@/lib/scope'
import ProyectoDetalle from '@/components/comercial/ProyectoDetalle'
import { getCurrentUser } from '@/lib/auth'
import { inicioDe, puedeVerProyecto, vistasDe } from '@/lib/permisos'

export default async function ProyectoDetallePage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  if (!isUuid(id)) notFound()

  // Qué parte de la ficha ve cada uno: sin 'ventas' no viajan al navegador ni
  // los costos ni los precios, aunque la pantalla no los muestre.
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!puedeVerProyecto(user)) redirect(inicioDe(user))
  const vistas = vistasDe(user)
  const vende = vistas.includes('ventas')

  // El proyecto de otra empresa, para este dominio, no existe.
  const proyecto = await proyectoDelTenant(id)
  if (!proyecto) notFound()

  const dt = await db.query.datosTecnicos.findFirst({ where: eq(datosTecnicos.proyectoId, id) })

  const items = vende
    ? await db.query.presupuestoBaseItems.findMany({
        where: eq(presupuestoBaseItems.proyectoId, id),
        with: { rubro: true, subrubro: true },
        orderBy: asc(presupuestoBaseItems.orden),
      })
    : []

  const resumen = vende
    ? calcularResumen(items, await getParametros(proyecto.tenantId), dt?.superficie ?? 0, proyecto.ubicacion)
    : null

  // Documentación adjunta por el cliente (sólo metadatos; el contenido se
  // descarga bajo demanda desde /api/documentos).
  const docsRows = await db.query.documentosProyecto.findMany({
    where: eq(documentosProyecto.proyectoId, id),
    columns: { id: true, nombre: true, tipoMime: true, tamanoBytes: true, createdAt: true },
    orderBy: desc(documentosProyecto.createdAt),
  })
  const documentos = docsRows.map((d) => ({
    id: d.id,
    nombre: d.nombre,
    tipo_mime: d.tipoMime,
    tamano_bytes: d.tamanoBytes,
    created_at: d.createdAt.toISOString(),
  }))

  // Cierre de la venta: contrato y orden de producción, si ya existen.
  const contrato = vende ? await getContrato(id) : null
  const orden = await getOrdenProduccion(id)

  return (
    <ProyectoDetalle
      proyecto={proyectoToRow(proyecto)}
      datosTecnicos={dt ? datosTecnicosToRow(dt) : null}
      initialItems={items.map(itemToRow)}
      initialResumen={resumen}
      documentos={documentos}
      initialContrato={contrato ? contratoToRow(contrato) : null}
      initialOrden={orden ? ordenToRow(orden) : null}
      vistas={vistas}
    />
  )
}
