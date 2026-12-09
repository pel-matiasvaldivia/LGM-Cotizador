import { asc, eq } from 'drizzle-orm'
import { db } from '@/db'
import { datosTecnicos, presupuestoBaseItems, proyectos } from '@/db/schema'
import { generarR04PDF } from '@/lib/pdf-generator'
import { emisorDesdeTenant } from '@/lib/pdf-emisor'
import { calcularResumen } from '@/lib/calculator'
import { getParametros } from '@/lib/parametros'
import { brandDesdeTenant } from '@/lib/branding'
import { getTenantPorId } from '@/lib/tenant'
import { calculoParaPlanos } from '@/lib/calculo-servicio'
import { geometriaDesdeCalculo } from '@/lib/cad/geometry'
import type { Calculo } from '@/lib/calculo/estructura'

export interface R04Resultado {
  proyecto: typeof proyectos.$inferSelect
  buffer: Buffer
  filename: string
  resumen: ReturnType<typeof calcularResumen>
}

// Construye el PDF R-04 (presupuesto para el cliente) de un proyecto. Centraliza
// el armado del payload y el costeo para que lo compartan la descarga directa
// (/api/export) y el adjunto de las notificaciones por mail.
export async function construirR04(proyectoId: string): Promise<R04Resultado | null> {
  const proyecto = await db.query.proyectos.findFirst({ where: eq(proyectos.id, proyectoId) })
  if (!proyecto) return null

  // La empresa emisora es la dueña del proyecto: sus datos fiscales y su marca
  // son los que salen impresos. No se resuelve por el dominio del request,
  // porque este PDF también se arma para adjuntarlo a un mail.
  const tenant = await getTenantPorId(proyecto.tenantId)
  const emisor = emisorDesdeTenant(tenant, brandDesdeTenant(tenant))

  const dt = await db.query.datosTecnicos.findFirst({ where: eq(datosTecnicos.proyectoId, proyectoId) })

  const items = await db.query.presupuestoBaseItems.findMany({
    where: eq(presupuestoBaseItems.proyectoId, proyectoId),
    with: { subrubro: { with: { rubro: true } } },
    orderBy: asc(presupuestoBaseItems.orden),
  })

  const params = await getParametros(proyecto.tenantId)
  const resumen = calcularResumen(items, params, dt?.superficie ?? 0, proyecto.ubicacion)
  const markup = resumen.costoDirectoUsd ? resumen.totalSinIvaUsd / resumen.costoDirectoUsd : 1

  const itemsData = items.map((item) => ({
    descripcion: item.descripcion,
    unidad: item.unidad,
    cantidad: item.cantidad,
    precio_unitario_usd: Number(item.precioUnitarioUsd || 0) * markup,
    precio_venta_usd: Number(item.costoTotalUsd || 0) * markup,
    rubro_nombre: item.subrubro?.rubro?.nombre || 'Otros',
    subrubro_nombre: item.subrubro?.nombre || '',
  }))

  const toneladas = items
    .filter((item) => (item.unidad === 'kg' || item.unidad === 'kg/m2') && (item.subrubro?.rubro?.nombre || '').toLowerCase().includes('estructura'))
    .reduce((acc, item) => acc + Number(item.cantidad || 0), 0) / 1000

  const payloadR04 = {
    codigo: proyecto.codigo,
    cliente: proyecto.cliente,
    razon_social: proyecto.razonSocial,
    ubicacion: proyecto.ubicacion,
    tipologia: dt?.tipologia || '',
    superficie_m2: dt?.superficie || 0,
    tn_estructura: toneladas,
    total_venta_usd: resumen.totalSinIvaUsd,
    total_con_iva_usd: resumen.totalConIvaUsd,
    iva_usd: resumen.ivaUsd,
    iva_pct: params.iva,
    // El costo por m² (interno) NO se envía al PDF del cliente; sólo el precio de venta.
    precio_m2_usd: resumen.precioM2Usd,
    tipo_cambio_usd: params.tipoCambio,
    fecha: new Date(),
    validez_oferta_dias: 15,
    condiciones_pago: '30% Anticipo - 70% Avance',
  }

  // El plano sale del cálculo cuando lo hay, igual que el modelo de Tekla: el
  // cliente tiene que ver los pórticos que se calcularon. Si leerlo falla, el
  // presupuesto sale igual con el esquema de los datos técnicos.
  const fila = await calculoParaPlanos(proyecto.tenantId, proyecto.id).catch(() => undefined)
  const g = (fila?.resultado as Calculo | undefined)?.geometria
  const geoCalculo = g ? geometriaDesdeCalculo(g, dt ?? null) : null

  const buffer = await generarR04PDF(payloadR04, itemsData, emisor, dt, geoCalculo)
  return { proyecto, buffer, filename: `R04-${proyecto.codigo}.pdf`, resumen }
}
