import React from 'react'
import { Document, Page, Text, View, StyleSheet, renderToBuffer, Image } from '@react-pdf/renderer'
import type { EmisorPDF } from '@/lib/pdf-emisor'
import type { Contrato, OrdenProduccion, Proyecto } from '@/db/schema'
import type { SnapshotPresupuesto } from '@/lib/cierre'

// La orden de producción que recibe oficina técnica, y los bloques que
// comparten los documentos del cierre (encabezado, estilos, fechas).
//
// La orden sale del snapshot congelado en el contrato, nunca de un recálculo:
// un documento emitido tiene que decir siempre lo mismo.
//
// Y la firma una empresa concreta (multi-tenant): su marca y sus datos fiscales
// llegan por `emisor`.

export function estilos(emisor: EmisorPDF) {
  return StyleSheet.create({
    page: { padding: 40, fontSize: 9, fontFamily: 'Helvetica', lineHeight: 1.4 },
    header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
    emisorLinea: { fontSize: 7, color: '#666', marginTop: 1 },
    h1: { fontSize: 13, fontWeight: 'bold', color: emisor.colorMarca },
    h2: {
      fontSize: 9,
      fontWeight: 'bold',
      color: 'white',
      backgroundColor: emisor.colorMarca,
      padding: 5,
      marginTop: 14,
      marginBottom: 6,
    },
    fila: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
    celda: { padding: 4 },
    clausula: { marginBottom: 6, textAlign: 'justify' },
  })
}

export function fecha(valor: Date | string | null | undefined): string {
  if (!valor) return '—'
  const d = typeof valor === 'string' ? new Date(`${valor}T00:00:00Z`) : valor
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
}

function usd(n: number | null | undefined): string {
  return 'u$d ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function Encabezado({ emisor, titulo, numero, subtitulo }: {
  emisor: EmisorPDF
  titulo: string
  numero: string
  subtitulo: string
}) {
  const s = estilos(emisor)
  return (
    <View style={s.header}>
      <View style={{ maxWidth: 300 }}>
        {emisor.logo
          ? <Image src={emisor.logo} style={{ width: 130, height: 'auto' }} />
          : <Text style={s.h1}>{emisor.razonSocial}</Text>}
        {emisor.logo ? <Text style={{ fontSize: 9, fontWeight: 'bold', color: emisor.colorMarca, marginTop: 4 }}>{emisor.razonSocial}</Text> : null}
        {emisor.cuit ? <Text style={s.emisorLinea}>CUIT: {emisor.cuit}</Text> : null}
        {emisor.domicilio ? <Text style={s.emisorLinea}>{emisor.domicilio}</Text> : null}
        {[emisor.telefono, emisor.email, emisor.web].filter(Boolean).length > 0 ? (
          <Text style={s.emisorLinea}>{[emisor.telefono, emisor.email, emisor.web].filter(Boolean).join(' · ')}</Text>
        ) : null}
        <Text style={{ fontSize: 8, color: '#888', marginTop: 4 }}>{subtitulo}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 12, fontWeight: 'bold', color: emisor.colorMarca }}>{titulo}</Text>
        <Text style={{ fontSize: 10, fontWeight: 'bold', marginTop: 2 }}>N° {numero}</Text>
        <Text style={{ fontSize: 8, color: '#888', marginTop: 2 }}>Fecha: {fecha(new Date())}</Text>
      </View>
    </View>
  )
}

export function Dato({ k, v }: { k: string; v: string }) {
  return (
    <View style={{ flexDirection: 'row', marginBottom: 2 }}>
      <Text style={{ width: 130, color: '#666' }}>{k}</Text>
      <Text style={{ flex: 1, fontWeight: 'bold' }}>{v}</Text>
    </View>
  )
}

// El contrato de obra se arma en pdf-contrato-obra.tsx, con el modelo que
// usa la empresa. Acá queda la orden de producción y lo que comparten.

/* ─── Orden de producción ─────────────────────────────────────── */

export async function generarOrdenProduccionPDF(
  orden: OrdenProduccion,
  contrato: Contrato | null,
  proyecto: Proyecto,
  emisor: EmisorPDF,
): Promise<Buffer> {
  const s = estilos(emisor)
  const snap = (orden.snapshot ?? {}) as unknown as SnapshotPresupuesto
  const dt = (snap.datosTecnicos ?? {}) as Record<string, unknown>
  const items = snap.items ?? []

  const si = (v: unknown) => (v ? 'SÍ' : 'NO')

  // Al taller le interesa el despiece por rubro y las horas de mano de obra,
  // no el precio de venta.
  const porRubro = new Map<string, typeof items>()
  for (const item of items) {
    if (!porRubro.has(item.rubro)) porRubro.set(item.rubro, [])
    porRubro.get(item.rubro)!.push(item)
  }

  const toneladas = items
    .filter((i) => (i.unidad === 'kg' || i.unidad === 'kg/m2') && i.rubro.toLowerCase().includes('estructura'))
    .reduce((acc, i) => acc + Number(i.cantidad || 0), 0) / 1000

  const prioridades: Record<string, string> = { baja: 'BAJA', normal: 'NORMAL', alta: 'ALTA' }

  // El desglose de mano de obra en fabricación y montaje depende del catálogo:
  // si no está cargado, dos columnas en cero no le dicen nada al taller y se
  // muestra la mano de obra total.
  const haySplitMo = items.some((i) => Number(i.costoMoFabUsd || 0) > 0 || Number(i.costoMoMontajeUsd || 0) > 0)

  const doc = (
    <Document>
      <Page size="A4" style={s.page} wrap>
        <Encabezado
          emisor={emisor}
          titulo="ORDEN DE PRODUCCIÓN"
          numero={orden.numero}
          subtitulo="DOCUMENTO INTERNO — OFICINA TÉCNICA Y TALLER"
        />

        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 4 }}>
          <View style={{ flex: 1, padding: 8, backgroundColor: '#F8F9FA' }}>
            <Text style={{ fontSize: 7, color: '#888' }}>ENTREGA COMPROMETIDA</Text>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: emisor.colorAcento }}>
              {fecha(orden.fechaEntregaComprometida)}
            </Text>
          </View>
          <View style={{ flex: 1, padding: 8, backgroundColor: '#F8F9FA' }}>
            <Text style={{ fontSize: 7, color: '#888' }}>PRIORIDAD</Text>
            <Text style={{ fontSize: 12, fontWeight: 'bold' }}>{prioridades[orden.prioridad] || 'NORMAL'}</Text>
          </View>
          <View style={{ flex: 1, padding: 8, backgroundColor: '#F8F9FA' }}>
            <Text style={{ fontSize: 7, color: '#888' }}>TN ESTRUCTURA</Text>
            <Text style={{ fontSize: 12, fontWeight: 'bold' }}>
              {toneladas > 0 ? `${toneladas.toFixed(2)} tn` : 'a definir'}
            </Text>
          </View>
        </View>

        <Text style={s.h2}>OBRA Y CLIENTE</Text>
        <Dato k="Proyecto" v={proyecto.codigo} />
        <Dato k="Cliente" v={proyecto.razonSocial || proyecto.cliente} />
        <Dato k="Contacto" v={[proyecto.contacto || proyecto.cliente, proyecto.telefono, proyecto.email].filter(Boolean).join(' · ')} />
        <Dato k="Ubicación de obra" v={proyecto.ubicacion || '—'} />
        {contrato ? <Dato k="Contrato" v={`${contrato.numero} · firmado ${fecha(contrato.firmadoAt)}`} /> : null}
        {contrato ? <Dato k="Plazo contractual" v={`${contrato.plazoEntregaDias} días corridos desde ${fecha(contrato.fechaInicio)}`} /> : null}

        <Text style={s.h2}>ESPECIFICACIONES TÉCNICAS</Text>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Dato k="Tipología" v={String(dt.tipologia || '—').replace(/_/g, ' ')} />
            <Dato k="Ancho" v={`${dt.ancho || '—'} m`} />
            <Dato k="Largo" v={`${dt.largo || '—'} m`} />
            <Dato k="Altura libre" v={`${dt.alturaLibre || '—'} m`} />
            <Dato k="Superficie" v={`${Number(dt.superficie || 0).toLocaleString('es-AR')} m²`} />
          </View>
          <View style={{ flex: 1 }}>
            <Dato k="Cubierta" v={String(dt.tipoCubierta || '—').replace(/_/g, ' ')} />
            <Dato k="Cerramiento" v={String(dt.tipoCerramiento || '—').replace(/_/g, ' ')} />
            <Dato k="Portones" v={dt.incluyePortones ? `SÍ (${dt.cantidadPortones || 1})` : 'NO'} />
            <Dato k="Distancia a obra" v={dt.distanciaObraKm ? `${dt.distanciaObraKm} km` : '—'} />
          </View>
        </View>

        <Text style={s.h2}>ALCANCE SOLICITADO POR EL CLIENTE</Text>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Dato k="Fabricación" v={si(dt.incluyeFabricacion)} />
            <Dato k="Montaje en obra" v={si(dt.incluyeMontaje)} />
            <Dato k="Cubierta" v={si(dt.incluyeCubierta)} />
            <Dato k="Cerramiento lateral" v={si(dt.incluyeCerramientoLateral)} />
          </View>
          <View style={{ flex: 1 }}>
            <Dato k="Piso industrial" v={si(dt.incluyePiso)} />
            <Dato k="Instalación eléctrica" v={si(dt.incluyeElectrica)} />
            <Dato k="Instalación sanitaria" v={si(dt.incluyeSanitaria)} />
          </View>
        </View>

        {dt.especificacionesAdicionales ? (
          <>
            <Text style={s.h2}>ESPECIFICACIONES ADICIONALES DEL CLIENTE</Text>
            <Text>{String(dt.especificacionesAdicionales)}</Text>
          </>
        ) : null}

        {orden.notasTaller ? (
          <>
            <Text style={s.h2}>INDICACIONES PARA EL TALLER</Text>
            <Text>{orden.notasTaller}</Text>
          </>
        ) : null}

        <Text style={s.h2} break>DESPIECE PRESUPUESTADO — ES LO QUE SE FABRICA</Text>
        <Text style={{ marginBottom: 6, fontSize: 8, color: '#666' }}>
          Ante cualquier diferencia con el alcance solicitado, vale este despiece: es el que se
          presupuestó y el que se firmó en el contrato.
        </Text>
        <View style={[s.fila, { backgroundColor: '#E0E7F0' }]}>
          <Text style={[s.celda, { flex: 3.5, fontWeight: 'bold' }]}>Descripción</Text>
          <Text style={[s.celda, { flex: 0.8, fontWeight: 'bold' }]}>Unid.</Text>
          <Text style={[s.celda, { flex: 1.2, fontWeight: 'bold', textAlign: 'right' }]}>Cantidad</Text>
          <Text style={[s.celda, { flex: 1.2, fontWeight: 'bold', textAlign: 'right' }]}>Material</Text>
          {haySplitMo ? (
            <>
              <Text style={[s.celda, { flex: 1.2, fontWeight: 'bold', textAlign: 'right' }]}>MO fab.</Text>
              <Text style={[s.celda, { flex: 1.2, fontWeight: 'bold', textAlign: 'right' }]}>MO mont.</Text>
            </>
          ) : (
            <Text style={[s.celda, { flex: 1.2, fontWeight: 'bold', textAlign: 'right' }]}>Mano de obra</Text>
          )}
        </View>
        {[...porRubro.entries()].map(([rubro, filas]) => (
          <View key={rubro}>
            <View style={[s.fila, { backgroundColor: emisor.colorMarca }]}>
              <Text style={[s.celda, { flex: 1, color: 'white', fontWeight: 'bold' }]}>{rubro}</Text>
            </View>
            {filas.map((item, i) => (
              <View key={i} style={[s.fila, { backgroundColor: i % 2 === 0 ? 'white' : '#F8FAFB' }]}>
                <Text style={[s.celda, { flex: 3.5 }]}>{item.subrubro || item.descripcion}</Text>
                <Text style={[s.celda, { flex: 0.8 }]}>{item.unidad}</Text>
                <Text style={[s.celda, { flex: 1.2, textAlign: 'right' }]}>
                  {Number(item.cantidad || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                </Text>
                <Text style={[s.celda, { flex: 1.2, textAlign: 'right' }]}>{usd(item.costoMaterialUsd)}</Text>
                {haySplitMo ? (
                  <>
                    <Text style={[s.celda, { flex: 1.2, textAlign: 'right' }]}>{usd(item.costoMoFabUsd)}</Text>
                    <Text style={[s.celda, { flex: 1.2, textAlign: 'right' }]}>{usd(item.costoMoMontajeUsd)}</Text>
                  </>
                ) : (
                  <Text style={[s.celda, { flex: 1.2, textAlign: 'right' }]}>{usd(item.costoMoUsd)}</Text>
                )}
              </View>
            ))}
          </View>
        ))}

        <View style={{ marginTop: 14, padding: 8, backgroundColor: '#FFF7ED', borderWidth: 1, borderColor: '#FED7AA' }}>
          <Text style={{ fontSize: 7, color: '#9A3412' }}>
            DOCUMENTO INTERNO. Contiene costos de mano de obra: no se entrega al cliente.
            Emitida el {fecha(orden.createdAt)} a partir del presupuesto congelado en el contrato.
          </Text>
        </View>

        <Text
          style={{ position: 'absolute', bottom: 24, left: 40, right: 40, fontSize: 7, color: '#999', textAlign: 'center' }}
          render={({ pageNumber, totalPages }) => `${orden.numero} · ${proyecto.codigo} · Página ${pageNumber} de ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  )

  return await renderToBuffer(doc)
}
