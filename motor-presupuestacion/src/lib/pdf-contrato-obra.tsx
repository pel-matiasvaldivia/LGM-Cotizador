import React from 'react'
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from '@react-pdf/renderer'
import type { EmisorPDF } from '@/lib/pdf-emisor'
import type { Contrato, Proyecto, TramoPago } from '@/db/schema'
import type { SnapshotPresupuesto } from '@/lib/cierre'
import { enteroEnLetras, importeEnLetras } from '@/lib/numero-letras'

// Contrato de obra, con el modelo que usa la empresa (R-01).
//
// A diferencia del PDF anterior, que era un resumen de lo acordado, este es el
// contrato: comparecencia de las partes, cláusula preliminar, once cláusulas y
// el cierre con las firmas. El presupuesto va como ANEXO I, que es como lo
// referencia la cláusula PRIMERA.
//
// LO QUE NO SABEMOS VA EN PUNTEADO, no inventado. Los datos registrales del
// inmueble de garantía, la matrícula, el número de catastro: eso lo completa
// quien redacta, igual que en el Word. Un contrato con datos inventados es
// peor que uno con espacios en blanco.
//
// Los datos de quien firma por la empresa salen del tenant: el documento es el
// mismo para todas las empresas del servicio, los datos no.

function estilos(emisor: EmisorPDF) {
  return StyleSheet.create({
    page: { paddingTop: 54, paddingBottom: 54, paddingHorizontal: 54, fontSize: 9.5, fontFamily: 'Helvetica', lineHeight: 1.5 },
    titulo: { fontSize: 12, fontWeight: 'bold', textAlign: 'center', textDecoration: 'underline', marginBottom: 16 },
    parrafo: { textAlign: 'justify', marginBottom: 9 },
    clausula: { textAlign: 'justify', marginBottom: 9 },
    etiqueta: { fontWeight: 'bold' },
    anexoTitulo: {
      fontSize: 10, fontWeight: 'bold', color: 'white', backgroundColor: emisor.colorMarca,
      padding: 5, marginBottom: 8, textAlign: 'center',
    },
    fila: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
    celda: { padding: 4 },
  })
}

/** Espacio para completar a mano, como en el modelo en papel. */
const P = (largo = 20) => '.'.repeat(largo)

function usd(n: number | null | undefined): string {
  return 'USD ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fechaLarga(valor: Date | string | null | undefined): { dia: string; mes: string; anio: string } {
  const d = valor ? (typeof valor === 'string' ? new Date(`${valor}T00:00:00Z`) : valor) : new Date()
  if (Number.isNaN(d.getTime())) return { dia: P(6), mes: P(12), anio: P(4) }
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  return { dia: String(d.getUTCDate()), mes: meses[d.getUTCMonth()], anio: String(d.getUTCFullYear()) }
}

/** "CT-2026-2912" → "2912/2026", que es como se numera el contrato en papel. */
function numeroLegal(numero: string): string {
  const m = numero.match(/(\d{4})-(\d+)$/)
  return m ? `${m[2]}/${m[1]}` : numero
}

const LETRA = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']

export async function generarContratoObraPDF(
  contrato: Contrato,
  proyecto: Proyecto,
  emisor: EmisorPDF,
): Promise<Buffer> {
  const s = estilos(emisor)
  const snap = (contrato.snapshot ?? {}) as unknown as SnapshotPresupuesto
  const dt = (snap.datosTecnicos ?? {}) as Record<string, unknown>

  const comitente = proyecto.razonSocial || proyecto.cliente
  const legal = emisor.legal
  const superficie = Number(dt.superficie) || 0
  const total = Number(contrato.montoSinIvaUsd) || 0

  const tramos: TramoPago[] = Array.isArray(contrato.tramos) ? contrato.tramos : []
  const firma = fechaLarga(contrato.firmadoAt ?? contrato.createdAt)
  const jurisdiccion = legal.jurisdiccion || P(18)

  // El detalle del ANEXO I va por rubro: el comitente firma el alcance, no el
  // despiece de taller.
  const porRubro = new Map<string, number>()
  for (const item of snap.items ?? []) {
    porRubro.set(item.rubro, (porRubro.get(item.rubro) || 0) + Number(item.precioVentaUsd || 0))
  }

  const doc = (
    <Document>
      <Page size="A4" style={s.page} wrap>
        <Text style={s.titulo}>CONTRATO DE OBRA N°: {numeroLegal(contrato.numero)}</Text>

        {/* ── Comparecencia ───────────────────────────────── */}
        <Text style={s.parrafo}>
          Entre <Text style={s.etiqueta}>{comitente}</Text>
          {proyecto.dni ? `, CUIT/DNI N° ${proyecto.dni}` : `, CUIT N° ${P(22)}`}
          , con domicilio en {proyecto.ubicacion || P(34)}
          , en adelante: el <Text style={s.etiqueta}>&quot;COMITENTE&quot;</Text>, por una parte, y, por la otra,{' '}
          <Text style={s.etiqueta}>{emisor.razonSocial}</Text>
          {legal.representanteNombre
            ? <>, representada por su {legal.representanteCargo || 'representante legal'}, Sr. {legal.representanteNombre}
              {legal.representanteDni ? `, DNI N° ${legal.representanteDni}` : ''}</>
            : <>, representada por su representante legal, Sr. {P(26)}, DNI N° {P(14)}</>}
          , con domicilio especial en {legal.domicilioEspecial || emisor.domicilio || P(30)}
          , en adelante: el <Text style={s.etiqueta}>&quot;CONTRATISTA&quot;</Text>, quienes en lo sucesivo serán
          aludidas como las <Text style={s.etiqueta}>&quot;PARTES&quot;</Text>, han convenido en celebrar el presente
          contrato de obra, en adelante el <Text style={s.etiqueta}>&quot;CONTRATO&quot;</Text>, de conformidad con el
          Capítulo 6, Secciones 1 y 2 del Título IV, Libro Tercero del Código Civil y Comercial y las
          siguientes cláusulas y condiciones:
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>PRELIMINAR: </Text>
          El presente CONTRATO se celebra a la luz de las disposiciones legales citadas y, por ende,
          serán consideradas como obligaciones de hacer, esto es, el CONTRATISTA se obliga a realizar
          las obras convenidas y el COMITENTE a abonar éstas en los términos y formas convenidos en
          este contrato.
        </Text>

        {/* ── PRIMERA · objeto ────────────────────────────── */}
        <Text style={s.clausula}>
          <Text style={s.etiqueta}>PRIMERA: </Text>
          El CONTRATISTA es contratado por el COMITENTE para realizar las siguientes obras,
          determinadas en el ANEXO I (Presupuesto de Obra) que resulta ser parte integrante del
          presente. Las obras convenidas de entrega por parte de {emisor.razonSocial} de{' '}
          <Text style={s.etiqueta}>{superficie ? superficie.toLocaleString('es-AR') : P(8)} m²</Text>
          {' '}detallados en los ANEXOS II A y B (Planimetría y Vista) que resultan ser parte integrante
          del presente, con plazo estimativo de entrega estipulado en{' '}
          <Text style={s.etiqueta}>{contrato.plazoEntregaDias || P(5)} días</Text>
          {' '}a partir de la fecha en que se obtengan los permisos de obra correspondientes. La obra se
          efectuará en {proyecto.ubicacion || 'la Provincia'} según plano de ubicación del terreno del
          ANEXO II C.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>SEGUNDA: </Text>
          El COMITENTE manifiesta que no hará uso del derecho de modificar el presente contrato atento
          a las necesidades y especificidad del inmueble donde se desarrollarán las obras convenidas.
          La CONTRATISTA deberá cumplir con lo regulado en todas las leyes, ordenanzas, reglamentos y
          demás disposiciones nacionales, provinciales, municipales y de orden administrativo respecto
          de la construcción de la obra, base del presente contrato.
        </Text>

        {/* ── TERCERA · precio y forma de pago ────────────── */}
        <Text style={s.clausula}>
          <Text style={s.etiqueta}>TERCERA: </Text>
          El precio total que recibirá el CONTRATISTA será de{' '}
          <Text style={s.etiqueta}>{usd(total)} más IVA</Text> ({importeEnLetras(total)} MÁS IVA) por la
          totalidad de las obras convenidas. Esta suma será abonada por el COMITENTE al CONTRATISTA de
          la siguiente forma:
        </Text>

        {tramos.length > 0 ? (
          <View style={{ marginBottom: 9, paddingLeft: 14 }}>
            {tramos.map((t, i) => {
              const monto = (total * (Number(t.pct) || 0)) / 100
              return (
                <Text key={i} style={{ ...s.clausula, marginBottom: 6 }}>
                  <Text style={s.etiqueta}>{LETRA[i] ?? i + 1}) </Text>
                  El <Text style={s.etiqueta}>{t.pct}%</Text>, equivalente a{' '}
                  <Text style={s.etiqueta}>{usd(monto)} más IVA</Text> ({importeEnLetras(monto)} MÁS IVA),
                  {' '}{t.hito.charAt(0).toLowerCase() + t.hito.slice(1)}
                  {t.forma ? `, abonado en ${t.forma}` : ''}.
                </Text>
              )
            })}
          </View>
        ) : (
          <Text style={{ ...s.clausula, paddingLeft: 14 }}>
            a) Un adelanto del {contrato.anticipoPct || P(4)}% a la firma del presente contrato.{'\n'}
            b) El saldo {contrato.formaPago || P(40)}.
          </Text>
        )}

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>CUARTA: </Text>
          Son por cuenta y cargo del CONTRATISTA la provisión de todos los materiales y la mano de obra
          necesarios para el cumplimiento del presente contrato, pago de aportes, sueldos, seguros,
          jubilaciones, cargas sociales y demás obligaciones relacionadas con el personal que trabaja a
          su cargo en la obra, realizando las tareas objeto de este contrato, de los que el CONTRATISTA
          será única y exclusiva empleadora, en un todo de acuerdo con los ANEXOS que son parte
          integrativa del presente. Además, {emisor.razonSocial} deberá presentar la nómina del personal
          que estará prestando servicios, dejando a disposición del COMITENTE el certificado de
          cobertura de ART.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>QUINTA: </Text>
          El COMITENTE se compromete a constituir hipoteca en primer grado en favor del CONTRATISTA al
          momento de la recepción de obra por el saldo de precio que se encuentre pendiente de pago en
          relación al total del precio convenido, sobre el inmueble que se designa como Lote {P(6)}, de{' '}
          {P(10)} m², según certificado catastral número {P(14)} de fecha {P(10)}, ubicado en {P(24)}.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>SEXTA: </Text>
          El incumplimiento tanto por parte del CONTRATISTA como del COMITENTE de cualquiera de las
          obligaciones contraídas mediante el CONTRATO hará incurrir en mora de pleno derecho a la parte
          incumplidora, sin necesidad de requerimiento judicial o extrajudicial previo. Las partes
          renuncian expresamente a la teoría de la imprevisión y a las consecuencias de la fuerza mayor,
          manteniendo en todo caso vigentes las cláusulas y condiciones dispuestas en el presente
          contrato.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>SÉPTIMA: </Text>
          La tramitación de las habilitaciones y/o permisos de edificación y la presentación municipal
          de los planos del proyecto serán realizadas por la CONTRATISTA, siendo a su exclusivo cargo
          los honorarios del profesional interviniente, así como las tasas y/o cualquier otro gasto que
          se genere hasta la obtención del final de obra. Las partes convienen que la obtención de
          habilitaciones y/o permisos de edificación deberán ser obtenidas por la CONTRATISTA en un
          término de {contrato.plazoPermisosDias || 90} ({enteroEnLetras(contrato.plazoPermisosDias || 90).toLowerCase()}) días a
          partir de la firma del presente.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>OCTAVA: </Text>
          La CONTRATISTA autoriza al COMITENTE a controlar los avances de obra, por un profesional
          idóneo, las veces que el mismo lo requiera. Los honorarios de dicho profesional estarán a
          cargo del COMITENTE.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>NOVENA: </Text>
          La CONTRATISTA garantiza el cumplimiento de las obligaciones a su cargo mediante el inmueble
          ubicado en {P(24)}, lugar denominado {P(20)}, con superficie según título y según plano de
          mensura y fraccionamiento confeccionado por el ingeniero agrimensor {P(20)}, aprobado y
          archivado en la Dirección Provincial de Catastro bajo el N° {P(10)}, inscripto ante el Registro
          de la Propiedad a la matrícula {P(10)}. Asimismo, a fin de garantizar el cumplimiento de las
          obligaciones a cargo de la CONTRATISTA, ésta se compromete a no transferir el inmueble
          mencionado hasta haber dado cumplimiento a la totalidad de las obligaciones asumidas en el
          presente contrato. En el supuesto de producirse el incumplimiento de la presente cláusula por
          transferencia del inmueble referido,{' '}
          {legal.representanteNombre
            ? <>el Sr. {legal.representanteNombre}{legal.representanteDni ? `, DNI N° ${legal.representanteDni}` : ''},</>
            : <>el representante legal de la CONTRATISTA</>}
          {' '}responderá en forma solidaria con la CONTRATISTA.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>DÉCIMA: </Text>
          La CONTRATISTA podrá rescindir unilateralmente el presente contrato mediante notificación
          fehaciente al COMITENTE con una anticipación no menor de 30 (treinta) días corridos cuando
          exista incumplimiento por parte del COMITENTE a las cláusulas y condiciones de prestación del
          servicio, anexos y demás documentación integrante del presente convenio. En todos los casos
          citados en la presente cláusula, la rescisión anticipada no dará lugar a ningún tipo de
          indemnización, multa o cualquier otra penalidad a cargo de {emisor.razonSocial} y en beneficio
          del COMITENTE, debiendo determinar detalladamente la CONTRATISTA cuáles son a su criterio los
          incumplimientos en que se basa para la rescisión del presente convenio y acompañarlos
          conjuntamente con la notificación fehaciente, para que el COMITENTE pueda ejercer el derecho
          de defensa sobre los puntos que la CONTRATISTA entienda son objeto de la rescisión. En el caso
          en que fuera necesario aforar el CONTRATO, el costo del mismo será absorbido por partes
          iguales por cada una de las PARTES.
        </Text>

        <Text style={s.clausula}>
          <Text style={s.etiqueta}>UNDÉCIMA: </Text>
          Las PARTES fijan su domicilio especial en los arriba indicados, donde serán válidas cualquier
          clase de notificaciones que se cursen en el futuro, sometiéndose a la jurisdicción de los
          Tribunales Ordinarios de la Provincia de {jurisdiccion}, con competencia en la materia,
          haciendo expresa renuncia de cualquier otro fuero o jurisdicción que pudiera llegar a
          corresponder, inclusive el fuero federal.
        </Text>

        {contrato.garantiaMeses > 0 || contrato.observaciones ? (
          <Text style={s.clausula}>
            <Text style={s.etiqueta}>DUODÉCIMA: </Text>
            {contrato.garantiaMeses > 0
              ? `La CONTRATISTA garantiza la estructura y el montaje por ${contrato.garantiaMeses} meses desde la recepción de obra, contra vicios de fabricación y de montaje. `
              : ''}
            {contrato.observaciones}
          </Text>
        ) : null}

        {/* ── Cierre ──────────────────────────────────────── */}
        {/* El párrafo de cierre y las firmas viajan juntos: si no entran en
            la página, pasan los dos, y la hoja de firmas queda encabezada por
            la fórmula de conformidad en vez de con las líneas sueltas. */}
        <View wrap={false}>
        <Text style={{ ...s.clausula, marginTop: 6 }}>
          En prueba de su conformidad y previa su lectura, se firman dos ejemplares de un mismo tenor y
          a un solo efecto legal en la ciudad de {contrato.lugarFirma || legal.localidad || P(16)}
          , Provincia de {legal.provincia || P(14)}, a los {firma.dia} días del mes de {firma.mes} del
          año {firma.anio}.
        </Text>

        {contrato.firmadoAt ? (
          <View style={{ marginTop: 16, padding: 10, borderWidth: 1, borderColor: '#86EFAC', backgroundColor: '#F0FDF4' }}>
            <Text style={{ fontWeight: 'bold', color: '#15803D' }}>
              Contrato firmado {contrato.firmaMetodo === 'digital' ? 'digitalmente desde el portal del cliente' : 'en papel (ejemplar escaneado en el expediente)'}
            </Text>
            <Text style={{ marginTop: 3 }}>Firmado por: {contrato.firmadoPor}</Text>
            {contrato.firmadoEmail ? <Text>Correo: {contrato.firmadoEmail}</Text> : null}
            <Text>Fecha y hora: {new Date(contrato.firmadoAt).toLocaleString('es-AR')}</Text>
            {contrato.firmaReferencia ? (
              <Text style={{ fontSize: 7, color: '#666', marginTop: 3 }}>Constancia: {contrato.firmaReferencia}</Text>
            ) : null}
          </View>
        ) : (
          <View style={{ flexDirection: 'row', marginTop: 30, gap: 48 }}>
            <View style={{ flex: 1, borderTopWidth: 1, borderTopColor: '#555', paddingTop: 4 }}>
              <Text style={{ fontSize: 8.5, fontWeight: 'bold' }}>FIRMA PROPIETARIO</Text>
              <Text style={{ fontSize: 8, color: '#666', marginTop: 8 }}>Aclaración:</Text>
              <Text style={{ fontSize: 8, color: '#666', marginTop: 6 }}>DNI:</Text>
            </View>
            <View style={{ flex: 1, borderTopWidth: 1, borderTopColor: '#555', paddingTop: 4 }}>
              <Text style={{ fontSize: 8.5, fontWeight: 'bold' }}>FIRMA CONTRATISTA</Text>
              <Text style={{ fontSize: 8, color: '#666', marginTop: 8 }}>
                Aclaración: {legal.representanteNombre}
              </Text>
              <Text style={{ fontSize: 8, color: '#666', marginTop: 6 }}>
                DNI: {legal.representanteDni}
              </Text>
            </View>
          </View>
        )}
        </View>

        {/* ── ANEXO I ─────────────────────────────────────── */}
        <View break>
          <Text style={s.anexoTitulo}>ANEXO I · PRESUPUESTO DE OBRA</Text>
          <Text style={{ marginBottom: 8, fontSize: 8.5, color: '#555' }}>
            Parte integrante del Contrato de Obra N° {numeroLegal(contrato.numero)}. Obra: {proyecto.codigo}
            {superficie ? ` · ${superficie.toLocaleString('es-AR')} m²` : ''}
            {dt.tipologia ? ` · ${String(dt.tipologia)}` : ''}.
          </Text>

          <View style={{ ...s.fila, backgroundColor: '#F3F4F6', borderBottomWidth: 1.5, borderBottomColor: emisor.colorMarca }}>
            <Text style={{ ...s.celda, width: '70%', fontWeight: 'bold', fontSize: 8 }}>RUBRO</Text>
            <Text style={{ ...s.celda, width: '30%', fontWeight: 'bold', fontSize: 8, textAlign: 'right' }}>IMPORTE</Text>
          </View>
          {[...porRubro.entries()].map(([rubro, monto]) => (
            <View key={rubro} style={s.fila} wrap={false}>
              <Text style={{ ...s.celda, width: '70%' }}>{rubro}</Text>
              <Text style={{ ...s.celda, width: '30%', textAlign: 'right' }}>{usd(monto)}</Text>
            </View>
          ))}

          <View style={{ flexDirection: 'row', marginTop: 10, borderTopWidth: 1, borderTopColor: '#555', paddingTop: 5 }}>
            <Text style={{ width: '70%', textAlign: 'right', paddingRight: 8 }}>Total sin IVA</Text>
            <Text style={{ width: '30%', textAlign: 'right', fontWeight: 'bold' }}>{usd(total)}</Text>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <Text style={{ width: '70%', textAlign: 'right', paddingRight: 8 }}>IVA</Text>
            <Text style={{ width: '30%', textAlign: 'right' }}>{usd(contrato.ivaUsd)}</Text>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <Text style={{ width: '70%', textAlign: 'right', paddingRight: 8, fontWeight: 'bold' }}>Total con IVA</Text>
            <Text style={{ width: '30%', textAlign: 'right', fontWeight: 'bold', color: emisor.colorAcento }}>
              {usd(contrato.montoTotalUsd)}
            </Text>
          </View>

          <Text style={{ fontSize: 7.5, color: '#777', marginTop: 12 }}>
            Los importes son los del presupuesto aprobado al momento de emitir este contrato. Los ANEXOS
            II A, B y C (planimetría, vista y plano de ubicación) se adjuntan por separado.
          </Text>
        </View>

        <Text
          style={{ position: 'absolute', bottom: 26, left: 54, right: 54, fontSize: 7, color: '#999', textAlign: 'center' }}
          render={({ pageNumber, totalPages }) =>
            `Contrato de Obra N° ${numeroLegal(contrato.numero)} · ${emisor.razonSocial} · Página ${pageNumber} de ${totalPages}`}
          fixed
        />
      </Page>
    </Document>
  )

  return renderToBuffer(doc)
}
