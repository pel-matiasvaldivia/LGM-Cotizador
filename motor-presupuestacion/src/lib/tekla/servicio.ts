// Persistencia de la integración con Tekla: tokens del conector y trabajos.

import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, inArray, isNull } from 'drizzle-orm'
import { db } from '@/db'
import { proyectos, teklaTokens, teklaTrabajos, type TeklaTrabajo } from '@/db/schema'
import { AuthError } from '@/lib/errors'
import { requireTenant } from '@/lib/tenant'
import { calculoParaPlanos } from '@/lib/calculo-servicio'
import { modeloDesdeCalculo } from '@/lib/cad/modelo-estructural'
import type { Calculo } from '@/lib/calculo/estructura'
import { trabajoParaTekla, type TrabajoParaTekla } from './trabajo'

const PREFIJO = 'lgmtk_'
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** Crea un token y devuelve el valor en claro: es la única vez que se ve. */
export async function crearToken(tenantId: string, nombre: string, usuarioId: string) {
  const valor = PREFIJO + randomBytes(24).toString('base64url')
  const [fila] = await db.insert(teklaTokens).values({
    tenantId,
    nombre: nombre.trim().slice(0, 80) || 'Conector Tekla',
    tokenHash: sha256(valor),
    prefijo: valor.slice(0, PREFIJO.length + 4),
    creadoPor: usuarioId,
  }).returning()
  return { fila, valor }
}

/**
 * El conector se identifica con `Authorization: Bearer <token>`. El token es
 * de una empresa y sólo sirve en el dominio de esa empresa.
 */
export async function requireConector(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  const valor = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!valor.startsWith(PREFIJO)) throw new AuthError('Falta el token del conector', 401)
  const tenant = await requireTenant()
  const token = await db.query.teklaTokens.findFirst({
    where: and(eq(teklaTokens.tokenHash, sha256(valor)), isNull(teklaTokens.revocadoAt)),
  })
  if (!token || token.tenantId !== tenant.id) throw new AuthError('Token inválido o revocado', 401)
  await db.update(teklaTokens).set({ ultimoUsoAt: new Date() }).where(eq(teklaTokens.id, token.id))
  return { token, tenant }
}

/** Arma el trabajo con el cálculo del proyecto y lo deja pendiente. */
export async function crearTrabajo(
  tenantId: string,
  proyectoId: string,
  usuarioId: string,
  version?: number,
): Promise<TeklaTrabajo> {
  const proyecto = await db.query.proyectos.findFirst({
    where: and(eq(proyectos.id, proyectoId), eq(proyectos.tenantId, tenantId)),
  })
  if (!proyecto) throw new AuthError('Proyecto no encontrado', 404)
  const fila = await calculoParaPlanos(tenantId, proyectoId, version)
  const calculo = fila?.resultado as unknown as Calculo | undefined
  if (!fila || !calculo?.elementos?.length) {
    throw new AuthError('El proyecto no tiene cálculo estructural: no hay piezas que dibujar en Tekla', 409)
  }

  // Un pedido nuevo reemplaza a los que estaban esperando: Tekla dibuja lo último.
  await db.update(teklaTrabajos).set({ estado: 'cancelado' }).where(and(
    eq(teklaTrabajos.proyectoId, proyectoId), eq(teklaTrabajos.estado, 'pendiente'),
  ))

  const [nuevo] = await db.insert(teklaTrabajos).values({
    tenantId,
    proyectoId,
    calculoId: fila.id,
    calculoVersion: fila.version,
    modelo: {},
    solicitadoPor: usuarioId,
  }).returning()

  const modelo = trabajoParaTekla(modeloDesdeCalculo(calculo), {
    trabajoId: nuevo.id,
    proyecto: { id: proyecto.id, codigo: proyecto.codigo, cliente: proyecto.razonSocial || proyecto.cliente },
    calculo: { version: fila.version, estado: fila.estado, verificadoPor: fila.verificadoNombre ?? null },
  })
  const [listo] = await db.update(teklaTrabajos).set({ modelo }).where(eq(teklaTrabajos.id, nuevo.id)).returning()
  return listo
}

export function trabajoToRow(t: TeklaTrabajo & { proyecto?: { codigo: string } | null }) {
  const modelo = t.modelo as Partial<TrabajoParaTekla>
  return {
    id: t.id,
    proyecto_id: t.proyectoId,
    proyecto_codigo: t.proyecto?.codigo ?? modelo.proyecto?.codigo ?? null,
    calculo_version: t.calculoVersion,
    estado: t.estado,
    piezas_enviadas: modelo.piezas?.length ?? 0,
    avisos: modelo.avisos ?? [],
    created_at: t.createdAt.toISOString(),
    tomado_at: t.tomadoAt?.toISOString() ?? null,
    completado_at: t.completadoAt?.toISOString() ?? null,
    aplicado_at: t.aplicadoAt?.toISOString() ?? null,
    error: t.error,
    tekla: t.tekla,
    resumen: t.resumen,
    cambios: t.cambios,
    despiece: t.despiece,
  }
}

export async function trabajosDelProyecto(tenantId: string, proyectoId: string) {
  return db.query.teklaTrabajos.findMany({
    where: and(eq(teklaTrabajos.tenantId, tenantId), eq(teklaTrabajos.proyectoId, proyectoId)),
    orderBy: desc(teklaTrabajos.createdAt),
    limit: 20,
  })
}

/** Lo que el conector tiene para hacer: pendientes y los que quedaron a medias. */
export async function trabajosParaConector(tenantId: string) {
  return db.query.teklaTrabajos.findMany({
    where: and(eq(teklaTrabajos.tenantId, tenantId), inArray(teklaTrabajos.estado, ['pendiente', 'en_proceso'])),
    with: { proyecto: { columns: { codigo: true, cliente: true, razonSocial: true } } },
    orderBy: teklaTrabajos.createdAt,
  })
}

export async function trabajoDelTenant(id: string, tenantId: string) {
  const t = await db.query.teklaTrabajos.findFirst({
    where: and(eq(teklaTrabajos.id, id), eq(teklaTrabajos.tenantId, tenantId)),
  })
  if (!t) throw new AuthError('Trabajo no encontrado', 404)
  return t
}
