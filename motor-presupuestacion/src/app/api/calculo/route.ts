import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireTenant } from '@/lib/tenant'
import {
  armarEntrada, correrYGuardar, historial, ultimoCalculo,
  type PedidoCalculo, type SitioPedido,
} from '@/lib/calculo-servicio'
import { calcular } from '@/lib/calculo/estructura'
import { familias } from '@/lib/calculo/secciones'

// El cálculo estructural del proyecto.
//
//   GET  ?proyectoId=…             el último cálculo guardado y el historial
//   GET  ?proyectoId=…&vista=previa  corre el cálculo SIN guardarlo
//   POST                           corre y guarda una versión nueva
//
// La vista previa existe porque el ingeniero necesita probar: cambiar la
// separación de pórticos, ver qué pasa, probar con las bases empotradas. Si
// cada prueba dejara una versión, el expediente se llenaría de tanteos y la
// versión que importa quedaría enterrada entre quince que no importan.

function pedidoDesde(fuente: URLSearchParams | Record<string, unknown>): PedidoCalculo {
  const leer = (k: string): unknown =>
    fuente instanceof URLSearchParams ? fuente.get(k) : fuente[k]
  const num = (k: string): number | undefined => {
    const v = leer(k)
    if (v === null || v === undefined || v === '') return undefined
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  const bool = (k: string): boolean | undefined => {
    const v = leer(k)
    if (v === null || v === undefined || v === '') return undefined
    return v === true || v === 'true'
  }
  const texto = (k: string): string | undefined => {
    const v = leer(k)
    return typeof v === 'string' && v.trim() ? v.trim() : undefined
  }
  const lista = (k: string): string[] | undefined => {
    const v = leer(k)
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string')
    if (typeof v === 'string' && v.trim()) return v.split(',').map((s) => s.trim()).filter(Boolean)
    return undefined
  }

  const unaDe = <T extends string>(k: string, validos: readonly T[]): T | undefined => {
    const v = texto(k)
    return v && (validos as readonly string[]).includes(v) ? (v as T) : undefined
  }

  const sitioCrudo = fuente instanceof URLSearchParams ? null : fuente.sitio
  const sitio: SitioPedido = sitioCrudo && typeof sitioCrudo === 'object'
    ? sitioCrudo as SitioPedido
    : {
      provincia: texto('provincia'),
      localidad: texto('localidad'),
      velocidadViento: num('velocidadViento'),
      exposicion: unaDe('exposicion', ['A', 'B', 'C', 'D'] as const),
      kzt: num('kzt'),
      categoriaConstruccion: unaDe('categoriaConstruccion', ['I', 'II', 'III', 'IV'] as const),
      nieveTerreno: num('nieveTerreno'),
      cerramiento: unaDe('cerramiento', ['cerrado', 'parcialmente_cerrado'] as const),
    }

  const limitesCrudo = fuente instanceof URLSearchParams ? null : fuente.limites
  const correccionesCrudo = fuente instanceof URLSearchParams ? null : fuente.correcciones

  return {
    sitio,
    pendientePct: num('pendientePct'),
    separacionPorticos: num('separacionPorticos'),
    baseEmpotrada: bool('baseEmpotrada'),
    separacionCorreasCubierta: num('separacionCorreasCubierta'),
    separacionCorreasLateral: num('separacionCorreasLateral'),
    tensoresPorTramo: num('tensoresPorTramo'),
    familiasPortico: lista('familiasPortico'),
    familiasCorrea: lista('familiasCorrea'),
    aceroPortico: texto('aceroPortico'),
    aceroCorrea: texto('aceroCorrea'),
    factorViento: num('factorViento'),
    colgado: num('colgado'),
    limites: limitesCrudo && typeof limitesCrudo === 'object'
      ? limitesCrudo as PedidoCalculo['limites']
      : undefined,
    correcciones: Array.isArray(correccionesCrudo)
      ? correccionesCrudo as PedidoCalculo['correcciones']
      : undefined,
  }
}

export const GET = withErrorHandling(async (req: Request) => {
  // Sin exigir oficina técnica: el comercial cotiza con el cálculo, y lo que
  // queda reservado al ingeniero es firmarlo. Ver correrYGuardar.
  const user = await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')
  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }

  if (url.searchParams.get('vista') === 'previa') {
    const { opciones, avisos } = await armarEntrada(
      tenant.id, proyectoId, pedidoDesde(url.searchParams),
    )
    const calculo = calcular(opciones)
    return NextResponse.json({ previa: true, calculo, avisos, familias: familias() })
  }

  const [ultimo, todas] = await Promise.all([
    ultimoCalculo(tenant.id, proyectoId),
    historial(tenant.id, proyectoId),
  ])

  return NextResponse.json({
    ultimo: ultimo ?? null,
    historial: todas.map((c) => ({
      id: c.id,
      version: c.version,
      estado: c.estado,
      verifica: c.verifica,
      peso_estructura_kg: c.pesoEstructuraKg,
      kg_por_m2: c.kgPorM2,
      verificado_nombre: c.verificadoNombre,
      verificado_matricula: c.verificadoMatricula,
      verificado_at: c.verificadoAt,
      observaciones: c.observaciones,
      correcciones: c.correcciones,
      created_at: c.createdAt,
    })),
    familias: familias(),
  })
})

export const POST = withErrorHandling(async (req: Request) => {
  const user = await requireUser(['admin', 'comercial'])
  const tenant = await requireTenant()

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  if (!isUuid(body.proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }

  const { fila, calculo, avisos } = await correrYGuardar(
    tenant.id, String(body.proyectoId), user, pedidoDesde(body),
  )

  return NextResponse.json({
    success: true,
    id: fila.id,
    version: fila.version,
    estado: fila.estado,
    verifica: fila.verifica,
    peso_estructura_kg: fila.pesoEstructuraKg,
    kg_por_m2: fila.kgPorM2,
    calculo,
    avisos,
  })
})
