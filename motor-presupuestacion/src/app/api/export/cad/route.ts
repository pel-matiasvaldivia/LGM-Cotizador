import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { db } from '@/db'
import { datosTecnicos } from '@/db/schema'
import { requireUser } from '@/lib/auth'
import { isUuid, withErrorHandling } from '@/lib/api-helpers'
import { requireProyecto } from '@/lib/scope'
import { buildGeometria, geometriaDesdeCalculo } from '@/lib/cad/geometry'
import { geometriaToDXF } from '@/lib/cad/dxf'
import { geometriaToIFC } from '@/lib/cad/ifc'
import { modeloDesdeCalculo } from '@/lib/cad/modelo-estructural'
import { modeloToIFC } from '@/lib/cad/ifc-estructural'
import { calculoParaPlanos } from '@/lib/calculo-servicio'
import type { Calculo } from '@/lib/calculo/estructura'

// Exporta la nave para CAD y BIM.
//
//   ?formato=ifc     → Tekla Structures: el modelo pieza por pieza, con los
//                      perfiles del cálculo e identificadores estables.
//   ?formato=modelo  → lo mismo en JSON, con los avisos y qué perfiles no
//                      tienen equivalencia en el catálogo de Tekla. Es lo que
//                      conviene mirar antes de bajar el IFC.
//   ?formato=dxf     → AutoCAD: planta y sección.
//   &version=N       → una versión puntual del cálculo. Sin esto, la última
//                      verificada, o si no hay, la última en borrador.
//
// TODO SALE DEL CÁLCULO CUANDO LO HAY. Antes salía de los datos técnicos, con
// pórticos cada 6 m y una pendiente por tipología, y podía mostrar una nave
// distinta de la que verificó el ingeniero. Sin cálculo, el DXF y el IFC
// salen como antes —un esquema volumétrico— y el IFC lo dice en el nombre:
// no sirve para hacer planos de taller.
export const GET = withErrorHandling(async (req: Request) => {
  await requireUser(['comercial', 'admin'])

  const url = new URL(req.url)
  const proyectoId = url.searchParams.get('proyectoId')
  const formato = (url.searchParams.get('formato') || 'dxf').toLowerCase()
  const versionTexto = url.searchParams.get('version')

  if (!isUuid(proyectoId)) {
    return NextResponse.json({ error: 'Falta proyectoId' }, { status: 400 })
  }
  if (!['dxf', 'ifc', 'modelo'].includes(formato)) {
    return NextResponse.json({ error: 'formato debe ser dxf, ifc o modelo' }, { status: 400 })
  }
  const version = versionTexto ? Number(versionTexto) : undefined
  if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
    return NextResponse.json({ error: 'version debe ser un número entero' }, { status: 400 })
  }

  const proyecto = await requireProyecto(proyectoId)
  const dt = await db.query.datosTecnicos.findFirst({ where: eq(datosTecnicos.proyectoId, proyectoId) })
  const fila = await calculoParaPlanos(proyecto.tenantId, proyecto.id, version)

  if (version !== undefined && !fila) {
    return NextResponse.json({ error: `No existe la versión ${version} del cálculo` }, { status: 404 })
  }

  const calculo = fila ? (fila.resultado as unknown as Calculo) : null
  const meta = { codigo: proyecto.codigo, cliente: proyecto.cliente, tipologia: dt?.tipologia }

  if (formato === 'dxf') {
    const geo = calculo?.geometria
      ? geometriaDesdeCalculo(calculo.geometria, dt ?? null)
      : buildGeometria(dt ?? null)
    return new NextResponse(geometriaToDXF(geo, meta), {
      headers: {
        'Content-Type': 'application/dxf',
        'Content-Disposition': `attachment; filename=${proyecto.codigo}.dxf`,
      },
    })
  }

  if (!fila || !calculo?.elementos?.length) {
    if (formato === 'modelo') {
      return NextResponse.json({
        error: 'El proyecto no tiene cálculo estructural: no hay piezas que exportar a Tekla',
      }, { status: 409 })
    }
    // Sin cálculo: el esquema volumétrico de siempre, avisado en el nombre.
    return new NextResponse(geometriaToIFC(buildGeometria(dt ?? null), meta), {
      headers: {
        'Content-Type': 'application/x-step',
        'Content-Disposition': `attachment; filename=${proyecto.codigo}-volumetrico-sin-calculo.ifc`,
      },
    })
  }

  const modelo = modeloDesdeCalculo(calculo)
  const { ifc, resumen } = modeloToIFC(modelo, {
    proyectoId: proyecto.id,
    codigo: proyecto.codigo,
    cliente: proyecto.razonSocial || proyecto.cliente,
    calculo: {
      version: fila.version,
      estado: fila.estado,
      verificadoNombre: fila.verificadoNombre,
      verificadoMatricula: fila.verificadoMatricula,
      verificadoAt: fila.verificadoAt ? fila.verificadoAt.toISOString().slice(0, 10) : null,
    },
  })

  if (formato === 'modelo') {
    return NextResponse.json({
      calculo: { version: fila.version, estado: fila.estado, verificadoPor: fila.verificadoNombre },
      geometria: {
        luzMm: modelo.luzMm,
        largoMm: modelo.largoMm,
        alturaAleroMm: modelo.alturaAleroMm,
        alturaCumbreraMm: modelo.alturaCumbreraMm,
        separacionPorticosMm: modelo.separacionPorticosMm,
        porticos: modelo.ejesX.length,
      },
      resumen,
      avisos: modelo.avisos,
      piezas: modelo.piezas.map((p) => ({
        clave: p.clave, rol: p.rol, perfil: p.perfil.nombre, acero: p.acero,
        largoMm: p.largoMm, ubicacion: p.ubicacion,
      })),
    })
  }

  // Un borrador se puede bajar —sirve para que oficina técnica empiece a
  // modelar—, pero el nombre del archivo lo dice: lo que no firmó nadie no
  // tiene que confundirse con lo que va al taller.
  const sufijo = fila.estado === 'verificado' ? '' : `-${fila.estado.toUpperCase()}`
  return new NextResponse(ifc, {
    headers: {
      'Content-Type': 'application/x-step',
      'Content-Disposition': `attachment; filename=${proyecto.codigo}-calculo-v${fila.version}${sufijo}.ifc`,
      'X-Calculo-Version': String(fila.version),
      'X-Calculo-Estado': fila.estado,
      'X-Perfiles-Sin-Equivalencia': String(resumen.sinEquivalencia.length),
    },
  })
})
