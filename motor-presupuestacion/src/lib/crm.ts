// CRM: la ficha del cliente y su vínculo con los proyectos.
//
// Cada consulta nueva se engancha sola con la ficha del cliente si ya existe:
// se lo reconoce por el CUIT/DNI, si no por el email, si no por el nombre.
// La migración 0020 usa la misma regla, en SQL, para armar las fichas de los
// proyectos que ya había: si se cambia acá, hay que cambiarla allá.

import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/db'
import { clientes, proyectos, type Cliente, type Proyecto } from '@/db/schema'

export interface DatosIdentidad {
  dni?: string | null
  email?: string | null
  razonSocial?: string | null
  cliente?: string | null
}

/** Clave con la que se reconoce al mismo cliente entre consultas. */
export function claveCliente(d: DatosIdentidad): string {
  const doc = (d.dni ?? '').replace(/\D/g, '')
  if (doc.length >= 7) return `doc:${doc}`
  const mail = (d.email ?? '').trim().toLowerCase()
  if (mail) return `mail:${mail}`
  return `nom:${(d.razonSocial?.trim() || d.cliente || '').trim().toLowerCase()}`
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db

/** Lo que el proyecto trae y a la ficha le falta (nunca pisa un dato cargado). */
export function completarFicha(ficha: Cliente, p: Proyecto): Partial<Cliente> {
  const faltan: Partial<Cliente> = {}
  if (!ficha.razonSocial && p.razonSocial) faltan.razonSocial = p.razonSocial
  if (!ficha.cuit && p.dni) faltan.cuit = p.dni
  if (!ficha.email && p.email) faltan.email = p.email
  if (!ficha.telefono && p.telefono) faltan.telefono = p.telefono
  if (!ficha.contacto && p.contacto) faltan.contacto = p.contacto
  if (!ficha.domicilio && p.domicilioFiscal) faltan.domicilio = p.domicilioFiscal
  return faltan
}

/**
 * Engancha el proyecto con la ficha de su cliente, creándola si no existe, y
 * le asigna el vendedor: el que lo cargó o, si entró por la web, el que
 * atiende a ese cliente.
 */
export async function vincularCliente(tx: Tx, p: Proyecto, responsableId?: string | null): Promise<Cliente> {
  const clave = claveCliente({ dni: p.dni, email: p.email, razonSocial: p.razonSocial, cliente: p.cliente })
  const buscar = () => tx.query.clientes.findFirst({
    where: and(eq(clientes.tenantId, p.tenantId), eq(clientes.clave, clave)),
  })

  let ficha = await buscar()
  if (!ficha) {
    await tx.insert(clientes).values({
      tenantId: p.tenantId,
      clave,
      nombre: p.cliente,
      razonSocial: p.razonSocial,
      cuit: p.dni,
      email: p.email,
      telefono: p.telefono,
      contacto: p.contacto,
      domicilio: p.domicilioFiscal,
      origen: p.canalOrigen,
      responsableId: responsableId ?? null,
    }).onConflictDoNothing()
    ficha = (await buscar())!
  } else {
    const faltan = completarFicha(ficha, p)
    if (!ficha.responsableId && responsableId) faltan.responsableId = responsableId
    if (Object.keys(faltan).length > 0) {
      await tx.update(clientes).set(faltan).where(eq(clientes.id, ficha.id))
      ficha = { ...ficha, ...faltan }
    }
  }

  await tx.update(proyectos)
    .set({ clienteId: ficha.id, responsableId: responsableId ?? ficha.responsableId ?? null })
    .where(and(eq(proyectos.id, p.id), isNull(proyectos.clienteId)))
  return ficha
}

/** Motivos de pérdida para elegir (más uno libre). */
export const MOTIVOS_PERDIDA = [
  'Precio',
  'Plazo de entrega',
  'Eligió a la competencia',
  'Postergó o canceló la obra',
  'Sin respuesta del cliente',
  'Financiación',
  'Otro',
] as const
