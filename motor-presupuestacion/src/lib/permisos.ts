// Qué ve cada persona de la empresa, según los sectores a los que pertenece.
//
// El rol separa al personal ('admin', 'comercial') de los clientes. Dentro del
// personal, el SECTOR decide qué parte del sistema le corresponde:
//
//   comercial         cotiza, ve costos, márgenes y precios, cierra la venta
//   oficina_tecnica   ve los proyectos (sin precios), el cálculo y los planos,
//                     y carga el despiece del circuito
//   abastecimiento    el circuito de producción: stock, compras e ingresos
//   taller            el circuito de producción: fabricación
//   logistica         el circuito de producción: despacho y llegada a obra
//
// Una persona puede estar en varios sectores y ve la suma. El admin de la
// empresa ve todo. Este archivo no toca la base: lo usan tanto las rutas como
// las páginas, y se prueba solo.

import type { Sector } from '@/db/schema'

/** Las partes del sistema que se habilitan por sector. */
export const VISTAS = ['proyectos', 'ventas', 'calculo', 'produccion'] as const
export type Vista = (typeof VISTAS)[number]

//   proyectos    el listado de obras y los datos técnicos de cada una
//   ventas       costos, precios, márgenes, parámetros, contrato y cierre
//   calculo      el cálculo estructural, la memoria y la exportación a CAD/Tekla
//   produccion   el tablero y el circuito de la orden de producción
const POR_SECTOR: Record<Sector, readonly Vista[]> = {
  comercial: ['proyectos', 'ventas', 'calculo', 'produccion'],
  oficina_tecnica: ['proyectos', 'calculo', 'produccion'],
  abastecimiento: ['produccion'],
  taller: ['produccion'],
  logistica: ['produccion'],
}

export const NOMBRE_VISTA: Record<Vista, string> = {
  proyectos: 'Proyectos',
  ventas: 'Precios y ventas',
  calculo: 'Cálculo y planos',
  produccion: 'Producción',
}

interface ConPerfil {
  rol: 'admin' | 'comercial' | 'cliente'
  sectores?: readonly string[] | null
}

/** Las vistas habilitadas para el usuario, en el orden de VISTAS. */
export function vistasDe(usuario: ConPerfil): Vista[] {
  if (usuario.rol === 'admin') return [...VISTAS]
  if (usuario.rol !== 'comercial') return []
  const habilitadas = new Set<Vista>()
  for (const sector of usuario.sectores ?? []) {
    for (const vista of POR_SECTOR[sector as Sector] ?? []) habilitadas.add(vista)
  }
  return VISTAS.filter((v) => habilitadas.has(v))
}

export function puedeVer(usuario: ConPerfil, vista: Vista): boolean {
  return vistasDe(usuario).includes(vista)
}

/** Alguna de las vistas que dan acceso a la ficha de un proyecto. */
export function puedeVerProyecto(usuario: ConPerfil): boolean {
  const vistas = vistasDe(usuario)
  return vistas.includes('proyectos') || vistas.includes('produccion')
}

/** A dónde entra cada uno al loguearse: la primera pantalla que le toca. */
export function inicioDe(usuario: ConPerfil): string {
  if (usuario.rol === 'cliente') return '/mi-proyecto'
  const vistas = vistasDe(usuario)
  if (vistas.includes('proyectos')) return '/proyectos'
  if (vistas.includes('produccion')) return '/produccion'
  return '/sin-sector'
}

/** Qué vistas suma cada sector, para mostrarlo en el gestor de usuarios. */
export function vistasDelSector(sector: Sector): readonly Vista[] {
  return POR_SECTOR[sector]
}
