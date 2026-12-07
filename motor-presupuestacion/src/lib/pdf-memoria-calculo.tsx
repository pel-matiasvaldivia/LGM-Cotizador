import React from 'react'
import { join } from 'node:path'
import { Document, Font, Page, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { Dato, Encabezado, estilos, fecha } from '@/lib/pdf-cierre'
import type { EmisorPDF } from '@/lib/pdf-emisor'
import type { CalculoEstructura, Proyecto } from '@/db/schema'
import type { Calculo, ElementoDimensionado } from '@/lib/calculo/estructura'

// La memoria de cálculo.
//
// ES EL DOCUMENTO QUE SE FIRMA, y por eso tiene que poder seguirse de punta a
// punta: los datos del sitio, las cargas con la expresión de la que salen,
// las combinaciones verificadas, y después, barra por barra, cada
// verificación con su artículo del reglamento y su relación demanda sobre
// capacidad. Un listado de perfiles no es una memoria; una memoria es la
// cadena que lleva de la velocidad del viento hasta el perfil.
//
// Lo que el motor supuso va IMPRESO, no en una nota al pie: si el cálculo se
// hizo con las correas tomadas como simplemente apoyadas o con un factor de
// viento de 1,6, eso forma parte de lo que se está firmando.
//
// Y lo que el motor NO verificó también va impreso. Las uniones, las placas
// de base y las fundaciones quedan fuera, y un documento que no lo dijera
// estaría induciendo a error a quien lo lea.

/*
 * La memoria usa notación de ingeniería —λc, φb·Mn, θ, ≤, →— y la Helvetica
 * que trae react-pdf no tiene esos glifos: los dibuja mal o los come. Con una
 * fuente que sí los tiene, el documento dice lo que la fórmula dice.
 *
 * La fuente está vendorada en el repo, no tomada del sistema, porque la
 * imagen de Docker puede no tener ninguna instalada y un PDF que sale bien en
 * desarrollo y mal en producción se descubre cuando ya salió al cliente.
 */
const FUENTES = join(process.cwd(), 'src', 'lib', 'fonts')
let registrada = false

function registrarFuente() {
  if (registrada) return
  Font.register({
    family: 'DejaVu',
    fonts: [
      { src: join(FUENTES, 'DejaVuSans.ttf') },
      { src: join(FUENTES, 'DejaVuSans-Bold.ttf'), fontWeight: 'bold' },
    ],
  })
  registrada = true
}

const SIN_VERIFICAR = [
  'Las uniones: soldaduras, bulones, chapas de nudo y placas de base (CIRSOC 301, capítulo J).',
  'La rotura en la sección neta de las barras traccionadas, que depende del detalle del empalme.',
  'El pandeo local de secciones no compactas por el Apéndice F del CIRSOC 301.',
  'La sección efectiva de los perfiles conformados en frío según el CIRSOC 303.',
  'Las acciones sísmicas del INPRES-CIRSOC 103.',
  'Las fundaciones y la interacción con el suelo.',
  'El arriostramiento provisorio de montaje.',
]

function Linea({ texto }: { texto: string }) {
  return <Text style={{ marginBottom: 2 }}>• {texto}</Text>
}

function Elemento({ e, s }: { e: ElementoDimensionado; s: ReturnType<typeof estilos> }) {
  return (
    <View style={{ marginBottom: 10 }} wrap={false}>
      <View style={{ flexDirection: 'row', backgroundColor: '#F3F4F6', padding: 4 }}>
        <Text style={{ flex: 1, fontWeight: 'bold' }}>
          {e.rol} — {e.seccion.nombre}
          {e.impuesto ? ' (perfil impuesto por el verificador)' : ''}
        </Text>
        <Text style={{ fontWeight: 'bold' }}>
          {e.cantidad} u · {(e.largoMm / 1000).toFixed(2)} m · {e.pesoKg.toLocaleString('es-AR')} kg
        </Text>
      </View>

      <Text style={{ fontSize: 7, color: '#666', marginTop: 3, marginBottom: 3 }}>
        {e.funcion} Acero {e.acero.nombre} (Fy = {e.acero.fy} MPa).
        Gobierna {e.determinante} con la combinación {e.combinacion}.
      </Text>

      <View style={{ ...s.fila, backgroundColor: '#FAFAFA' }}>
        <Text style={{ ...s.celda, width: 110, fontWeight: 'bold', fontSize: 7 }}>Verificación</Text>
        <Text style={{ ...s.celda, width: 95, fontWeight: 'bold', fontSize: 7 }}>Artículo</Text>
        <Text style={{ ...s.celda, flex: 1, fontWeight: 'bold', fontSize: 7 }}>Desarrollo</Text>
        <Text style={{ ...s.celda, width: 62, fontWeight: 'bold', fontSize: 7, textAlign: 'right' }}>Demanda</Text>
        <Text style={{ ...s.celda, width: 62, fontWeight: 'bold', fontSize: 7, textAlign: 'right' }}>Capacidad</Text>
        <Text style={{ ...s.celda, width: 30, fontWeight: 'bold', fontSize: 7, textAlign: 'right' }}>D/C</Text>
      </View>

      {e.verificaciones.map((v, i) => (
        <View key={i} style={s.fila}>
          <Text style={{ ...s.celda, width: 110, fontSize: 7 }}>{v.concepto}</Text>
          <Text style={{ ...s.celda, width: 95, fontSize: 7, color: '#666' }}>{v.articulo}</Text>
          <Text style={{ ...s.celda, flex: 1, fontSize: 6.5, color: '#444' }}>{v.detalle}</Text>
          <Text style={{ ...s.celda, width: 62, fontSize: 7, textAlign: 'right' }}>
            {v.demanda.toLocaleString('es-AR', { maximumFractionDigits: 2 })} {v.unidad}
          </Text>
          <Text style={{ ...s.celda, width: 62, fontSize: 7, textAlign: 'right' }}>
            {v.capacidad.toLocaleString('es-AR', { maximumFractionDigits: 2 })} {v.unidad}
          </Text>
          <Text style={{
            ...s.celda, width: 30, fontSize: 7, textAlign: 'right', fontWeight: 'bold',
            color: v.verifica ? '#15803D' : '#DC2626',
          }}>
            {v.relacion.toFixed(2)}
          </Text>
        </View>
      ))}
    </View>
  )
}

export async function generarMemoriaCalculoPDF(
  fila: CalculoEstructura,
  proyecto: Proyecto,
  emisor: EmisorPDF,
): Promise<Buffer> {
  registrarFuente()
  const base = estilos(emisor)
  const s = { ...base, page: { ...base.page, fontFamily: 'DejaVu' } }
  const c = fila.resultado as unknown as Calculo
  const g = c.geometria
  const o = c.opciones
  const sitio = o.sitio

  const doc = (
    <Document title={`Memoria de cálculo ${proyecto.codigo} v${fila.version}`}>
      <Page size="A4" style={s.page}>
        <Encabezado
          emisor={emisor}
          titulo="MEMORIA DE CÁLCULO ESTRUCTURAL"
          numero={`${proyecto.codigo} · versión ${fila.version}`}
          subtitulo={fila.estado === 'verificado'
            ? `Verificada el ${fecha(fila.verificadoAt)}`
            : 'BORRADOR — sin verificación técnica'}
        />

        {fila.estado !== 'verificado' && (
          <View style={{ backgroundColor: '#FEF2F2', padding: 6, marginBottom: 10 }}>
            <Text style={{ color: '#991B1B', fontWeight: 'bold' }}>
              Documento sin verificar. Es una propuesta del motor de cálculo y no está
              revisada ni firmada por un profesional: no debe usarse para fabricar.
            </Text>
          </View>
        )}

        <Text style={s.h2}>1 · LA OBRA</Text>
        <Dato k="Proyecto" v={`${proyecto.codigo} — ${proyecto.cliente}`} />
        <Dato k="Ubicación" v={proyecto.ubicacion ?? '—'} />
        <Dato k="Tipología" v={o.tipologia} />
        <Dato k="Luz entre columnas" v={`${g.luz.toFixed(2)} m`} />
        <Dato k="Largo" v={`${g.largo.toFixed(2)} m`} />
        <Dato k="Altura al alero" v={`${g.alturaAlero.toFixed(2)} m`} />
        <Dato k="Altura a cumbrera" v={`${g.alturaCumbrera.toFixed(2)} m`} />
        <Dato k="Pendiente de cubierta" v={`${o.geometria.pendientePct}% (${g.theta.toFixed(2)}°)`} />
        <Dato k="Superficie cubierta" v={`${(g.luz * g.largo).toFixed(2)} m²`} />
        <Dato k="Separación de pórticos" v={`${g.separacionPorticos.toFixed(2)} m (${g.cantidadPorticos} pórticos)`} />
        <Dato k="Base de columna" v={o.baseEmpotrada ? 'Empotrada' : 'Articulada'} />

        <Text style={s.h2}>2 · EL SITIO Y LAS ACCIONES ADOPTADAS</Text>
        <Dato k="Localidad / provincia" v={`${sitio.localidad || '—'} — ${sitio.provincia}`} />
        <Dato k="Velocidad básica del viento" v={`${sitio.velocidadViento} m/s (CIRSOC 102, Figura 1)`} />
        <Dato k="Categoría de exposición" v={sitio.exposicion} />
        <Dato k="Factor topográfico Kzt" v={String(sitio.kzt)} />
        <Dato k="Categoría de la construcción" v={sitio.categoriaConstruccion} />
        <Dato k="Cerramiento" v={sitio.cerramiento.replace(/_/g, ' ')} />
        <Dato k="Nieve en el terreno" v={`${sitio.nieveTerreno.toFixed(2)} kN/m² (CIRSOC 104)`} />
        <Dato k="Factor de mayoración del viento" v={o.factorViento.toFixed(2).replace('.', ',')} />

        <Text style={{ marginTop: 8, marginBottom: 3, fontWeight: 'bold' }}>Cargas gravitatorias</Text>
        {c.cargas.detalle.map((d, i) => <Linea key={i} texto={d} />)}

        <Text style={{ marginTop: 8, marginBottom: 3, fontWeight: 'bold' }}>Acción del viento</Text>
        {c.viento.detalle.map((d, i) => <Linea key={i} texto={d} />)}

        <Text style={s.h2}>3 · COMBINACIONES DE ACCIONES VERIFICADAS</Text>
        {c.combinaciones.map((k, i) => (
          <Text key={i} style={{ marginBottom: 2 }}>
            <Text style={{ fontWeight: 'bold' }}>{k.nombre}</Text>
            <Text style={{ color: '#666' }}> — {k.porque}</Text>
          </Text>
        ))}
        <Text style={{ marginTop: 5, fontSize: 7, color: '#666' }}>
          Cada combinación con viento se resolvió además con las dos presiones internas,
          saliente y entrante, y cada barra se dimensionó para la envolvente.
        </Text>
      </Page>

      <Page size="A4" style={s.page}>
        <Text style={s.h2}>4 · VERIFICACIÓN DE LOS ELEMENTOS</Text>
        <Text style={{ fontSize: 7, color: '#666', marginBottom: 8 }}>
          La relación D/C es la demanda dividida la capacidad de diseño: uno es el límite.
          El análisis del pórtico se resolvió por el método directo de rigidez, con las
          barras de la columna y el dintel, y convergió en {c.iteraciones}{' '}
          {c.iteraciones === 1 ? 'iteración' : 'iteraciones'} realimentando el peso propio.
        </Text>
        {c.elementos.map((e) => <Elemento key={e.rol} e={e} s={s} />)}

        <View style={{ flexDirection: 'row', marginTop: 6, backgroundColor: '#F3F4F6', padding: 5 }}>
          <Text style={{ flex: 1, fontWeight: 'bold' }}>TOTAL DE ACERO ESTRUCTURAL</Text>
          <Text style={{ fontWeight: 'bold' }}>
            {c.pesoEstructuraKg.toLocaleString('es-AR')} kg · {c.kgPorM2} kg/m²
          </Text>
        </View>
      </Page>

      <Page size="A4" style={s.page}>
        <Text style={s.h2}>5 · HIPÓTESIS Y SUPUESTOS DEL CÁLCULO</Text>
        {c.supuestos.map((x, i) => <Linea key={i} texto={x} />)}

        {c.advertencias.length > 0 && (
          <>
            <Text style={s.h2}>6 · ADVERTENCIAS</Text>
            {c.advertencias.map((x, i) => (
              <Text key={i} style={{ marginBottom: 3, color: '#991B1B' }}>• {x}</Text>
            ))}
          </>
        )}

        <Text style={s.h2}>{c.advertencias.length > 0 ? '7' : '6'} · ALCANCE: LO QUE ESTA MEMORIA NO VERIFICA</Text>
        <Text style={{ marginBottom: 5 }}>
          El dimensionado de esta memoria abarca las barras del pórtico, las correas y el
          arriostramiento. Quedan expresamente fuera de su alcance, y deben verificarse por
          separado:
        </Text>
        {SIN_VERIFICAR.map((x, i) => <Linea key={i} texto={x} />)}

        {fila.correcciones.length > 0 && (
          <>
            <Text style={s.h2}>PERFILES IMPUESTOS POR EL VERIFICADOR</Text>
            {fila.correcciones.map((x, i) => (
              <Text key={i} style={{ marginBottom: 3 }}>
                • <Text style={{ fontWeight: 'bold' }}>{x.rol}: {x.perfil}</Text> — {x.motivo}
              </Text>
            ))}
          </>
        )}

        <View wrap={false} style={{ marginTop: 24 }}>
          <Text style={s.h2}>COMPROBACIÓN TÉCNICA</Text>
          {fila.estado === 'verificado' ? (
            <>
              <Dato k="Verificada por" v={fila.verificadoNombre} />
              <Dato k="Matrícula profesional" v={fila.verificadoMatricula} />
              <Dato k="Fecha" v={fecha(fila.verificadoAt)} />
              {fila.observaciones ? <Dato k="Observaciones" v={fila.observaciones} /> : null}
              <View style={{ marginTop: 40, flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ width: 220 }}>
                  <View style={{ borderTopWidth: 1, borderTopColor: '#333', paddingTop: 4 }}>
                    <Text style={{ fontSize: 8 }}>{fila.verificadoNombre}</Text>
                    <Text style={{ fontSize: 7, color: '#666' }}>
                      Matrícula {fila.verificadoMatricula}
                    </Text>
                  </View>
                </View>
                <View style={{ width: 180 }}>
                  <View style={{ borderTopWidth: 1, borderTopColor: '#333', paddingTop: 4 }}>
                    <Text style={{ fontSize: 7, color: '#666' }}>Sello y firma</Text>
                  </View>
                </View>
              </View>
            </>
          ) : (
            <Text style={{ color: '#991B1B' }}>
              Esta versión no fue verificada. El cálculo que se ejecute o se construya tiene
              que contar con la revisión y la firma de un profesional matriculado.
            </Text>
          )}
        </View>

        <Text style={{ marginTop: 20, fontSize: 6.5, color: '#999' }}>
          Memoria generada por el motor de cálculo de la plataforma a partir de los datos de
          la cotización y de los parámetros del sitio cargados para esta obra. Los valores
          estáticos de los perfiles corresponden a las tablas publicadas por los fabricantes.
          Emitida el {fecha(fila.createdAt)}.
        </Text>
      </Page>
    </Document>
  )

  return await renderToBuffer(doc)
}
