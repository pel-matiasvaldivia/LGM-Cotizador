// Análisis de precios de un subrubro: de qué está hecho el costo por unidad.
//
//   Materiales   cantidad por unidad × (1 + desperdicio) × precio del insumo
//   Mano de obra horas por unidad × costo hora de la categoría, separadas en
//                fabricación (taller) y montaje (obra)
//
// El resultado se guarda en el ratio (precio material, MO de fabricación, MO de
// montaje y horas por unidad), así el motor de costeo no cambia: lee el ratio
// como siempre. Este archivo no toca la base y se prueba solo.

export interface LineaAnalisis {
  tipo: 'material' | 'mano_obra'
  cantidad: number
  desperdicioPct?: number
  precioUnitarioUsd?: number
  categoriaId?: string | null
  etapa?: 'fabricacion' | 'montaje'
}

export interface CategoriaCosto {
  id: string
  costoHoraUsd: number
}

export interface ResultadoAnalisis {
  materialUsd: number
  moFabUsd: number
  moMontajeUsd: number
  moUsd: number
  totalUsd: number
  hhFab: number
  hhMontaje: number
  /** Líneas de mano de obra sin categoría o con categoría sin costo hora:
   *  suman horas pero no plata, y hay que avisarlo. */
  sinCosto: number
}

const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Costo de una línea por unidad del subrubro. */
export function costoLinea(linea: LineaAnalisis, categorias: ReadonlyMap<string, number>): number {
  if (linea.tipo === 'material') {
    return num(linea.cantidad) * (1 + num(linea.desperdicioPct) / 100) * num(linea.precioUnitarioUsd)
  }
  const costoHora = linea.categoriaId ? categorias.get(linea.categoriaId) ?? 0 : 0
  return num(linea.cantidad) * costoHora
}

export function calcularAnalisis(
  lineas: readonly LineaAnalisis[],
  categorias: readonly CategoriaCosto[],
): ResultadoAnalisis {
  const costos = new Map(categorias.map((c) => [c.id, num(c.costoHoraUsd)]))
  const r: ResultadoAnalisis = {
    materialUsd: 0, moFabUsd: 0, moMontajeUsd: 0, moUsd: 0, totalUsd: 0, hhFab: 0, hhMontaje: 0, sinCosto: 0,
  }
  for (const l of lineas) {
    const costo = costoLinea(l, costos)
    if (l.tipo === 'material') {
      r.materialUsd += costo
      continue
    }
    const horas = num(l.cantidad)
    if (horas > 0 && costo === 0) r.sinCosto++
    if (l.etapa === 'montaje') {
      r.moMontajeUsd += costo
      r.hhMontaje += horas
    } else {
      r.moFabUsd += costo
      r.hhFab += horas
    }
  }
  r.moUsd = r.moFabUsd + r.moMontajeUsd
  r.totalUsd = r.materialUsd + r.moUsd
  return r
}

/** Los campos del ratio que salen del análisis. */
export function camposDelRatio(r: ResultadoAnalisis, tipoCambio: number) {
  return {
    precioMaterialUsd: r.materialUsd,
    precioMoUsd: r.moUsd,
    precioMoFabUsd: r.moFabUsd,
    precioMoMontajeUsd: r.moMontajeUsd,
    precioUnitarioUsd: r.totalUsd,
    precioUnitarioArs: r.totalUsd * (tipoCambio || 0),
    hhFabPorUnidad: r.hhFab,
    hhMontajePorUnidad: r.hhMontaje,
  }
}
