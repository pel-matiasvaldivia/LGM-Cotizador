// Integración con Tekla Structures: lo que viaja en cada sentido.
//
//   cotizador → Tekla   el modelo a dibujar: pieza por pieza, con su llave
//                       estable, perfil, acero, extremos y orientación.
//   Tekla → cotizador   las piezas que quedaron en el modelo después de que
//                       oficina técnica lo trabajó: perfil, material, largo y
//                       peso reales, incluidas las que agregó (chapas,
//                       rigidizadores, conexiones).
//
// Tekla no tiene una API web: su API (.NET) sólo corre en la PC donde Tekla
// está abierto. Por eso del otro lado hay un conector (conector-tekla/) que
// toma los trabajos pendientes, dibuja en el modelo abierto y devuelve el
// despiece. Este archivo es el contrato entre los dos y no toca la base.

import type { ModeloEstructural, Pieza } from '@/lib/cad/modelo-estructural'
import { nombreTekla } from '@/lib/cad/ifc-estructural'

/** Versión del contrato. El conector se niega a trabajar con otra. */
export const VERSION_CONTRATO = 1

/** Clase de Tekla por rol (el color en el modelo). Se puede cambiar en el conector. */
const CLASE_POR_ROL: Record<string, string> = {
  'Columna de pórtico': '2',
  'Dintel de pórtico': '3',
  'Correa de cubierta': '4',
  'Correa de cierre lateral': '5',
  'Diagonal de cruz de San Andrés': '6',
}

export interface PiezaParaTekla {
  clave: string
  nombre: string
  subconjunto: string
  ubicacion: string
  /** Nombre en el catálogo de Tekla si hay equivalencia; si no, el del cotizador. */
  perfil: string
  perfilCotizador: string
  /** Si `perfil` es una equivalencia confirmada del catálogo del entorno. */
  perfilDeCatalogo: boolean
  /** Las medidas, para que el conector arme un perfil paramétrico si Tekla no reconoce el nombre. */
  forma: Pieza['perfil']['forma']
  medidas: { altura: number; ancho: number; alma: number; ala: number; pestana: number; diametro: number }
  kgM: number
  material: string
  clase: string
  inicio: [number, number, number]
  fin: [number, number, number]
  /** Hacia dónde apunta la altura de la sección (unitario). */
  canto: [number, number, number]
  largoMm: number
}

export interface TrabajoParaTekla {
  version: number
  trabajoId: string
  proyecto: { id: string; codigo: string; cliente: string }
  calculo: { version: number; estado: string; verificadoPor: string | null }
  unidades: 'mm'
  grilla: { ejesX: number[]; luzMm: number; largoMm: number; alturaAleroMm: number; alturaCumbreraMm: number }
  piezas: PiezaParaTekla[]
  avisos: string[]
}

const v3 = (v: { x: number; y: number; z: number }): [number, number, number] =>
  [Math.round(v.x * 10) / 10, Math.round(v.y * 10) / 10, Math.round(v.z * 10) / 10]

export function trabajoParaTekla(
  modelo: ModeloEstructural,
  datos: Pick<TrabajoParaTekla, 'trabajoId' | 'proyecto' | 'calculo'>,
  equivalencias?: Record<string, string>,
): TrabajoParaTekla {
  const sinEquivalencia = new Set<string>()
  const piezas = modelo.piezas.map((p): PiezaParaTekla => {
    const eq = nombreTekla(p.perfil, equivalencias)
    if (!eq) sinEquivalencia.add(p.perfil.nombre)
    return {
      clave: p.clave,
      nombre: p.rol,
      subconjunto: p.subconjunto,
      ubicacion: p.ubicacion,
      perfil: eq ?? p.perfil.nombre,
      perfilCotizador: p.perfil.nombre,
      perfilDeCatalogo: !!eq,
      forma: p.perfil.forma,
      medidas: {
        altura: p.perfil.alturaMm,
        ancho: p.perfil.anchoMm,
        alma: p.perfil.espesorAlmaMm,
        ala: p.perfil.espesorAlaMm,
        pestana: p.perfil.pestanaMm,
        diametro: p.perfil.diametroMm,
      },
      kgM: p.perfil.kgM,
      material: p.acero,
      clase: CLASE_POR_ROL[p.rol] ?? '1',
      inicio: v3(p.a),
      fin: v3(p.b),
      canto: [p.canto.x, p.canto.y, p.canto.z],
      largoMm: p.largoMm,
    }
  })
  const avisos = [...modelo.avisos]
  if (sinEquivalencia.size > 0) {
    avisos.push(
      `Sin equivalencia en el catálogo de Tekla: ${[...sinEquivalencia].join(', ')}. `
      + 'El conector intenta con el nombre del cotizador y, si Tekla no lo reconoce, arma el perfil paramétrico con sus medidas.',
    )
  }
  return {
    version: VERSION_CONTRATO,
    ...datos,
    unidades: 'mm',
    grilla: {
      ejesX: modelo.ejesX,
      luzMm: modelo.luzMm,
      largoMm: modelo.largoMm,
      alturaAleroMm: modelo.alturaAleroMm,
      alturaCumbreraMm: modelo.alturaCumbreraMm,
    },
    piezas,
    avisos,
  }
}

/* ─── Lo que vuelve de Tekla ──────────────────────────────────── */

export interface PiezaDeTekla {
  /** La llave del cotizador, si la pieza la tiene (atributo de usuario). */
  clave: string | null
  guid: string
  nombre: string
  perfil: string
  material: string
  largoMm: number
  pesoKg: number
  conjunto: string
}

export const SUBCONJUNTO_AGREGADAS = 'AGREGADO EN TEKLA'
const MAX_PIEZAS = 20_000

const texto = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const numero = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Valida lo que manda el conector. Devuelve las piezas o el motivo del rechazo. */
export function validarPiezas(entrada: unknown): { piezas: PiezaDeTekla[] } | { error: string } {
  if (!Array.isArray(entrada)) return { error: 'piezas tiene que ser una lista' }
  if (entrada.length === 0) return { error: 'El modelo de Tekla no tiene piezas' }
  if (entrada.length > MAX_PIEZAS) return { error: `Demasiadas piezas (máximo ${MAX_PIEZAS})` }
  const piezas: PiezaDeTekla[] = []
  for (const [i, e] of entrada.entries()) {
    const o = (e ?? {}) as Record<string, unknown>
    const largo = numero(o.largoMm)
    const peso = numero(o.pesoKg)
    const perfil = texto(o.perfil)
    if (!perfil || largo === null || peso === null) {
      return { error: `Pieza ${i + 1}: falta el perfil, el largo o el peso` }
    }
    piezas.push({
      clave: texto(o.clave, 80) || null,
      guid: texto(o.guid, 64),
      nombre: texto(o.nombre),
      perfil,
      material: texto(o.material, 40),
      largoMm: largo,
      pesoKg: peso,
      conjunto: texto(o.conjunto, 40),
    })
  }
  return { piezas }
}

export interface LineaTekla {
  subconjunto: string
  codigo: string
  descripcion: string
  unidad: string
  cantidad: number
  largoMm: number
  pesoUnitarioKg: number
}

export interface CambioTekla {
  clave: string
  ubicacion: string
  tipo: 'perfil' | 'material' | 'largo' | 'quitada'
  antes: string
  despues: string
}

export interface ResultadoTekla {
  lineas: LineaTekla[]
  resumen: {
    piezas: number
    pesoKg: number
    pesoCotizadoKg: number
    /** Diferencia de peso Tekla vs cotizado, en proporción (0.05 = +5 %). */
    diferenciaPeso: number | null
    agregadas: number
    quitadas: number
    porSubconjunto: Array<{ subconjunto: string; piezas: number; pesoKg: number }>
  }
  cambios: CambioTekla[]
}

/**
 * Arma el despiece con lo que quedó en Tekla y lo compara con lo que se
 * mandó. Las piezas con llave caen en el subconjunto del cotizador (así
 * reemplazan al despiece del cálculo); las que agregó oficina técnica, en
 * AGREGADO EN TEKLA.
 */
export function procesarResultado(piezas: PiezaDeTekla[], enviado: TrabajoParaTekla): ResultadoTekla {
  const porClave = new Map(enviado.piezas.map((p) => [p.clave, p]))
  const grupos = new Map<string, LineaTekla>()
  const cambios: CambioTekla[] = []
  const vistas = new Set<string>()
  let agregadas = 0

  for (const p of piezas) {
    const original = p.clave ? porClave.get(p.clave) : undefined
    if (original) {
      vistas.add(original.clave)
      const cotizado = new Set([original.perfil, original.perfilCotizador].map((s) => s.toUpperCase()))
      if (!cotizado.has(p.perfil.toUpperCase())) {
        cambios.push({ clave: original.clave, ubicacion: original.ubicacion, tipo: 'perfil', antes: original.perfil, despues: p.perfil })
      }
      if (p.material && original.material && p.material.toUpperCase() !== original.material.toUpperCase()) {
        cambios.push({ clave: original.clave, ubicacion: original.ubicacion, tipo: 'material', antes: original.material, despues: p.material })
      }
      // Más de 2 cm de diferencia ya no es redondeo: es otra pieza.
      if (Math.abs(p.largoMm - original.largoMm) > 20) {
        cambios.push({
          clave: original.clave, ubicacion: original.ubicacion, tipo: 'largo',
          antes: `${Math.round(original.largoMm)} mm`, despues: `${Math.round(p.largoMm)} mm`,
        })
      }
    } else {
      agregadas++
    }

    const subconjunto = original?.subconjunto ?? SUBCONJUNTO_AGREGADAS
    const largo = Math.round(p.largoMm)
    const llave = [subconjunto, p.perfil, p.material, largo].join('|')
    const nombre = original?.nombre ?? (p.nombre || 'Pieza')
    const linea = grupos.get(llave)
    if (linea) {
      linea.pesoUnitarioKg = (linea.pesoUnitarioKg * linea.cantidad + p.pesoKg) / (linea.cantidad + 1)
      linea.cantidad++
    } else {
      grupos.set(llave, {
        subconjunto,
        codigo: p.perfil,
        descripcion: `${nombre} — ${p.perfil}${p.material ? ` ${p.material}` : ''} — largo ${(largo / 1000).toFixed(2)} m`,
        unidad: 'u',
        cantidad: 1,
        largoMm: largo,
        pesoUnitarioKg: p.pesoKg,
      })
    }
  }

  for (const p of enviado.piezas) {
    if (!vistas.has(p.clave)) {
      cambios.push({ clave: p.clave, ubicacion: p.ubicacion, tipo: 'quitada', antes: p.perfil, despues: '—' })
    }
  }

  const lineas = [...grupos.values()]
    .map((l) => ({ ...l, pesoUnitarioKg: Math.round(l.pesoUnitarioKg * 100) / 100 }))
    .sort((a, b) => a.subconjunto.localeCompare(b.subconjunto) || a.codigo.localeCompare(b.codigo) || b.largoMm - a.largoMm)

  const subs = new Map<string, { piezas: number; pesoKg: number }>()
  for (const p of piezas) {
    const s = (p.clave && porClave.get(p.clave)?.subconjunto) || SUBCONJUNTO_AGREGADAS
    const g = subs.get(s) ?? { piezas: 0, pesoKg: 0 }
    g.piezas++
    g.pesoKg += p.pesoKg
    subs.set(s, g)
  }

  const pesoKg = piezas.reduce((s, p) => s + p.pesoKg, 0)
  const pesoCotizadoKg = enviado.piezas.reduce((s, p) => s + (p.kgM * p.largoMm) / 1000, 0)
  return {
    lineas,
    resumen: {
      piezas: piezas.length,
      pesoKg: Math.round(pesoKg * 10) / 10,
      pesoCotizadoKg: Math.round(pesoCotizadoKg * 10) / 10,
      diferenciaPeso: pesoCotizadoKg > 0 ? pesoKg / pesoCotizadoKg - 1 : null,
      agregadas,
      quitadas: cambios.filter((c) => c.tipo === 'quitada').length,
      porSubconjunto: [...subs.entries()]
        .map(([subconjunto, g]) => ({ subconjunto, piezas: g.piezas, pesoKg: Math.round(g.pesoKg * 10) / 10 }))
        .sort((a, b) => b.pesoKg - a.pesoKg),
    },
    cambios,
  }
}
