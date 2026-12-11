// Lecturas del CRM: clientes con su resumen, la agenda de seguimientos y las
// oportunidades (proyectos) con su monto, para las estadísticas.

import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import {
  actividadesCrm, clientes, contratos, presupuestoBaseItems, proyectos, usuarios,
  type ActividadCrm, type Cliente,
} from '@/db/schema'
import { calcularResumen } from '@/lib/calculator'
import { getParametros } from '@/lib/parametros'
import type { EstadoProyecto, Oportunidad } from '@/lib/crm-estadisticas'

/** Monto sin IVA de cada proyecto: el del contrato si existe, si no el del presupuesto. */
export async function montosPorProyecto(tenantId: string, ids?: string[]): Promise<Map<string, number>> {
  const montos = new Map<string, number>()
  if (ids && ids.length === 0) return montos
  const filtroIds = ids ? inArray(proyectos.id, ids) : undefined

  const [costos, firmados, params] = await Promise.all([
    db.select({
      proyectoId: presupuestoBaseItems.proyectoId,
      ubicacion: proyectos.ubicacion,
      material: sql<number>`coalesce(sum(${presupuestoBaseItems.costoMaterialUsd}), 0)`,
      mo: sql<number>`coalesce(sum(${presupuestoBaseItems.costoMoUsd}), 0)`,
    })
      .from(presupuestoBaseItems)
      .innerJoin(proyectos, eq(presupuestoBaseItems.proyectoId, proyectos.id))
      .where(and(eq(proyectos.tenantId, tenantId), filtroIds))
      .groupBy(presupuestoBaseItems.proyectoId, proyectos.ubicacion),
    db.select({ proyectoId: contratos.proyectoId, monto: contratos.montoSinIvaUsd })
      .from(contratos)
      .where(and(eq(contratos.tenantId, tenantId), ids ? inArray(contratos.proyectoId, ids) : undefined)),
    getParametros(tenantId),
  ])

  for (const c of costos) {
    const r = calcularResumen(
      [{ costoMaterialUsd: Number(c.material), costoMoUsd: Number(c.mo) }], params, 0, c.ubicacion,
    )
    montos.set(c.proyectoId, r.totalSinIvaUsd)
  }
  // Lo firmado manda: es lo que efectivamente se vendió.
  for (const f of firmados) if (f.monto > 0) montos.set(f.proyectoId, f.monto)
  return montos
}

/** Todas las oportunidades de la empresa, listas para calcularEstadisticas. */
export async function oportunidades(tenantId: string, desde?: Date): Promise<Oportunidad[]> {
  const filas = await db
    .select({
      id: proyectos.id,
      estado: proyectos.estado,
      canal: proyectos.canalOrigen,
      responsableId: proyectos.responsableId,
      responsableNombre: usuarios.nombre,
      createdAt: proyectos.createdAt,
      enviadoAt: proyectos.enviadoAt,
      perdidoAt: proyectos.perdidoAt,
      motivoPerdida: proyectos.motivoPerdida,
      firmadoAt: contratos.firmadoAt,
    })
    .from(proyectos)
    .leftJoin(usuarios, eq(proyectos.responsableId, usuarios.id))
    .leftJoin(contratos, eq(contratos.proyectoId, proyectos.id))
    .where(and(eq(proyectos.tenantId, tenantId), desde ? sql`${proyectos.createdAt} >= ${desde}` : undefined))

  const montos = await montosPorProyecto(tenantId)
  return filas.map((f) => ({
    ...f,
    estado: f.estado as EstadoProyecto,
    montoUsd: montos.get(f.id) ?? 0,
  }))
}

export interface ClienteResumen {
  id: string
  nombre: string
  razon_social: string | null
  cuit: string | null
  email: string | null
  telefono: string | null
  localidad: string | null
  responsable: string | null
  proyectos: number
  ganados: number
  ultimo_contacto: string | null
  proxima_accion: string | null
  proxima_fecha: string | null
}

/** Listado de clientes con su actividad, filtrable por texto y vendedor. */
export async function listarClientes(
  tenantId: string,
  filtro: { q?: string; responsableId?: string } = {},
): Promise<ClienteResumen[]> {
  const condiciones: SQL[] = [eq(clientes.tenantId, tenantId)]
  if (filtro.q) {
    const p = `%${filtro.q}%`
    condiciones.push(or(
      ilike(clientes.nombre, p), ilike(clientes.razonSocial, p), ilike(clientes.cuit, p), ilike(clientes.email, p),
    )!)
  }
  if (filtro.responsableId) condiciones.push(eq(clientes.responsableId, filtro.responsableId))

  const filas = await db
    .select({ c: clientes, responsable: usuarios.nombre })
    .from(clientes)
    .leftJoin(usuarios, eq(clientes.responsableId, usuarios.id))
    .where(and(...condiciones))
    .orderBy(asc(clientes.nombre))
  const ids = filas.map((f) => f.c.id)
  if (ids.length === 0) return []

  const [proys, ultimos, proximas] = await Promise.all([
    db.select({
      clienteId: proyectos.clienteId,
      total: sql<number>`count(*)`,
      ganados: sql<number>`count(*) filter (where ${proyectos.estado} in ('aprobado', 'produccion'))`,
    }).from(proyectos).where(inArray(proyectos.clienteId, ids)).groupBy(proyectos.clienteId),
    db.select({ clienteId: actividadesCrm.clienteId, fecha: sql<Date>`max(${actividadesCrm.fecha})` })
      .from(actividadesCrm).where(inArray(actividadesCrm.clienteId, ids)).groupBy(actividadesCrm.clienteId),
    db.select({
      clienteId: actividadesCrm.clienteId, accion: actividadesCrm.proximaAccion, fecha: actividadesCrm.proximaFecha,
    })
      .from(actividadesCrm)
      .where(and(
        inArray(actividadesCrm.clienteId, ids),
        eq(actividadesCrm.proximaHecha, false),
        sql`${actividadesCrm.proximaAccion} is not null`,
      ))
      .orderBy(asc(actividadesCrm.proximaFecha)),
  ])
  const pm = new Map(proys.map((p) => [p.clienteId, p]))
  const um = new Map(ultimos.map((u) => [u.clienteId, u.fecha]))
  const xm = new Map<string, { accion: string | null; fecha: string | null }>()
  for (const x of proximas) if (!xm.has(x.clienteId)) xm.set(x.clienteId, x)

  return filas.map(({ c, responsable }) => {
    const ult = um.get(c.id)
    return {
      id: c.id,
      nombre: c.nombre,
      razon_social: c.razonSocial,
      cuit: c.cuit,
      email: c.email,
      telefono: c.telefono,
      localidad: c.localidad,
      responsable,
      proyectos: Number(pm.get(c.id)?.total ?? 0),
      ganados: Number(pm.get(c.id)?.ganados ?? 0),
      ultimo_contacto: ult ? new Date(ult).toISOString() : null,
      proxima_accion: xm.get(c.id)?.accion ?? null,
      proxima_fecha: xm.get(c.id)?.fecha ?? null,
    }
  })
}

export interface AgendaItem {
  actividad_id: string
  cliente_id: string
  cliente: string
  proyecto_codigo: string | null
  accion: string
  fecha: string | null
  responsable: string | null
}

/** Seguimientos pendientes, los vencidos primero. */
export async function agenda(tenantId: string, usuarioId?: string): Promise<AgendaItem[]> {
  const filas = await db
    .select({
      id: actividadesCrm.id,
      clienteId: actividadesCrm.clienteId,
      cliente: clientes.nombre,
      codigo: proyectos.codigo,
      accion: actividadesCrm.proximaAccion,
      fecha: actividadesCrm.proximaFecha,
      responsable: usuarios.nombre,
    })
    .from(actividadesCrm)
    .innerJoin(clientes, eq(actividadesCrm.clienteId, clientes.id))
    .leftJoin(proyectos, eq(actividadesCrm.proyectoId, proyectos.id))
    .leftJoin(usuarios, eq(actividadesCrm.usuarioId, usuarios.id))
    .where(and(
      eq(actividadesCrm.tenantId, tenantId),
      eq(actividadesCrm.proximaHecha, false),
      sql`${actividadesCrm.proximaAccion} is not null and ${actividadesCrm.proximaAccion} <> ''`,
      usuarioId ? eq(actividadesCrm.usuarioId, usuarioId) : undefined,
    ))
    .orderBy(sql`${actividadesCrm.proximaFecha} asc nulls last`)
    .limit(200)
  return filas.map((f) => ({
    actividad_id: f.id,
    cliente_id: f.clienteId,
    cliente: f.cliente,
    proyecto_codigo: f.codigo,
    accion: f.accion ?? '',
    fecha: f.fecha,
    responsable: f.responsable,
  }))
}

export function actividadToRow(a: ActividadCrm & { usuario?: { nombre: string } | null; proyecto?: { codigo: string } | null }) {
  return {
    id: a.id,
    cliente_id: a.clienteId,
    proyecto_id: a.proyectoId,
    proyecto_codigo: a.proyecto?.codigo ?? null,
    usuario: a.usuario?.nombre ?? null,
    tipo: a.tipo,
    descripcion: a.descripcion,
    fecha: a.fecha.toISOString(),
    proxima_accion: a.proximaAccion,
    proxima_fecha: a.proximaFecha,
    proxima_hecha: a.proximaHecha,
  }
}

export function clienteToRow(c: Cliente) {
  return {
    id: c.id,
    nombre: c.nombre,
    razon_social: c.razonSocial,
    cuit: c.cuit,
    email: c.email,
    telefono: c.telefono,
    contacto: c.contacto,
    domicilio: c.domicilio,
    localidad: c.localidad,
    rubro: c.rubro,
    origen: c.origen,
    responsable_id: c.responsableId,
    notas: c.notas,
    created_at: c.createdAt.toISOString(),
  }
}

/** Ficha completa: datos, proyectos con su monto y el historial. */
export async function fichaCliente(tenantId: string, id: string) {
  const cliente = await db.query.clientes.findFirst({
    where: and(eq(clientes.id, id), eq(clientes.tenantId, tenantId)),
  })
  if (!cliente) return null
  const [proys, acts] = await Promise.all([
    db.query.proyectos.findMany({
      where: eq(proyectos.clienteId, id),
      orderBy: desc(proyectos.createdAt),
      with: { responsable: { columns: { nombre: true } } },
    }),
    db.query.actividadesCrm.findMany({
      where: eq(actividadesCrm.clienteId, id),
      orderBy: desc(actividadesCrm.fecha),
      with: { usuario: { columns: { nombre: true } }, proyecto: { columns: { codigo: true } } },
    }),
  ])
  const montos = await montosPorProyecto(tenantId, proys.map((p) => p.id))
  return {
    cliente: clienteToRow(cliente),
    proyectos: proys.map((p) => ({
      id: p.id,
      codigo: p.codigo,
      estado: p.estado,
      ubicacion: p.ubicacion,
      created_at: p.createdAt.toISOString(),
      responsable: p.responsable?.nombre ?? null,
      perdido_at: p.perdidoAt?.toISOString() ?? null,
      motivo_perdida: p.motivoPerdida,
      monto_usd: montos.get(p.id) ?? 0,
    })),
    actividades: acts.map(actividadToRow),
  }
}

/** Personal que puede tener clientes a cargo: el sector comercial y los admin. */
export async function vendedores(tenantId: string) {
  const filas = await db.query.usuarios.findMany({
    where: and(eq(usuarios.tenantId, tenantId), inArray(usuarios.rol, ['admin', 'comercial'])),
    columns: { id: true, nombre: true, email: true, rol: true, sectores: true },
    orderBy: asc(usuarios.nombre),
  })
  return filas
    .filter((u) => u.rol === 'admin' || (u.sectores ?? []).includes('comercial'))
    .map((u) => ({ id: u.id, nombre: u.nombre || u.email }))
}
