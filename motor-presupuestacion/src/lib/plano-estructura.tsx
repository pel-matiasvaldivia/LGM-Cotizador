// El plano acotado de la nave que va dentro del presupuesto del cliente.
//
// POR QUÉ UN PLANO EN EL PRESUPUESTO. Un presupuesto de nave industrial es
// una lista de rubros y un número grande. El cliente no tiene cómo saber si
// lo que le están cotizando es la nave que pidió: "25 x 48 con 9 m de alero"
// escrito en una fila de una tabla se lee sin ver nada. Un dibujo acotado se
// mira una vez y se entiende, y si las dimensiones están mal, el que las
// corrige es él, antes de firmar. Eso es más barato que corregirlo después.
//
// NO ES UN PLANO DE OBRA. Es un esquema a escala con las cotas principales:
// no lleva nudos, ni fundaciones, ni perfilería, ni se puede construir con
// él. Dice qué se está cotizando, no cómo se fabrica. El plano de
// fabricación sale del cálculo verificado, y el DXF para CAD está en
// src/lib/cad/.
//
// Se dibuja con las primitivas SVG de @react-pdf: queda vectorial dentro del
// PDF, así que se puede imprimir en A3 o hacer zoom sin que se pixele.

import React from 'react'
import { Svg, Line, Polyline, Path, Text as SvgText, View, Text } from '@react-pdf/renderer'
import type { NaveGeometria } from '@/lib/cad/geometry'

/* ─── Las cuentas ─────────────────────────────────────────────── */

export interface Caja {
  ancho: number
  alto: number
  /** Aire alrededor del dibujo, donde van las cotas. */
  margen: number
}

export interface Encuadre {
  /** Puntos de PDF por metro. */
  k: number
  /** Desplazamiento para que el dibujo quede centrado en la caja. */
  ox: number
  oy: number
}

/**
 * Lleva un objeto de `anchoM × altoM` metros al centro de la caja, a la
 * escala más grande que entre con sus márgenes.
 *
 * Una sola escala para los dos ejes: estirar el alto para "aprovechar" la
 * hoja haría que una nave de 9 m de alero se viera tan alta como una de 14, y
 * el plano pasaría de informar a engañar.
 */
export function encuadrar(anchoM: number, altoM: number, caja: Caja): Encuadre {
  // Una medida que no es un número positivo no puede llegar hasta la escala.
  // `Math.max(NaN, 0.001)` devuelve NaN, el NaN se propaga a k y de ahí a
  // cada coordenada del SVG, y el PDF sale con el dibujo vacío sin un solo
  // error: el peor final posible para un plano que firma un presupuesto.
  const sano = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0.001)
  const w = sano(anchoM)
  const h = sano(altoM)
  const utilAncho = Math.max(1, caja.ancho - caja.margen * 2)
  const utilAlto = Math.max(1, caja.alto - caja.margen * 2)
  const k = Math.min(utilAncho / w, utilAlto / h)
  return {
    k,
    ox: (caja.ancho - w * k) / 2,
    oy: (caja.alto - h * k) / 2,
  }
}

/** Una medida como la lee un cliente: coma decimal y la unidad. */
export function metros(v: number): string {
  return `${v.toFixed(2).replace('.', ',')} m`
}

/** La pendiente del techo en porcentaje, que es como se habla en obra. */
export function pendientePct(pendiente: number): string {
  return `${(pendiente * 100).toFixed(1).replace('.', ',')}%`
}

/* ─── Piezas del dibujo ───────────────────────────────────────── */

const TINTA = '#1f2937'
const COTA = '#6b7280'
const EJE = '#cbd5e1'

/**
 * Una cota: la línea con sus dos marcas y el número.
 *
 * Marcas inclinadas a 45° en vez de flechas, que es la convención de
 * arquitectura y además se lee mejor cuando el PDF se imprime chico.
 */
function Cota({ x1, y1, x2, y2, texto, lado = 'abajo' }: {
  x1: number; y1: number; x2: number; y2: number
  texto: string
  lado?: 'abajo' | 'arriba' | 'izquierda' | 'derecha'
}) {
  const vertical = lado === 'izquierda' || lado === 'derecha'
  const t = 3 // media marca
  const mx = (x1 + x2) / 2
  const my = (y1 + y2) / 2
  return (
    <>
      <Line x1={x1} y1={y1} x2={x2} y2={y2} stroke={COTA} strokeWidth={0.5} />
      <Line x1={x1 - t} y1={y1 + t} x2={x1 + t} y2={y1 - t} stroke={COTA} strokeWidth={0.7} />
      <Line x1={x2 - t} y1={y2 + t} x2={x2 + t} y2={y2 - t} stroke={COTA} strokeWidth={0.7} />
      {vertical
        // Girado para que se lea de abajo hacia arriba, como en cualquier plano.
        ? (
          <SvgText
            x={mx - 3} y={my} fill={COTA} style={{ fontSize: 7 }} textAnchor="middle"
            transform={`rotate(-90, ${mx - 3}, ${my})`}
          >
            {texto}
          </SvgText>
        )
        : (
          <SvgText x={mx} y={my - 3} fill={COTA} style={{ fontSize: 7 }} textAnchor="middle">
            {texto}
          </SvgText>
        )}
    </>
  )
}

/** Línea de referencia fina, de la pieza a su cota. */
function Auxiliar({ x1, y1, x2, y2 }: { x1: number; y1: number; x2: number; y2: number }) {
  return <Line x1={x1} y1={y1} x2={x2} y2={y2} stroke={EJE} strokeWidth={0.4} />
}

/* ─── Sección transversal del pórtico ─────────────────────────── */

export function SeccionTransversal({ geo, caja }: { geo: NaveGeometria; caja: Caja }) {
  const { ancho, altura, cumbrera, pendiente } = geo
  const { k, ox, oy } = encuadrar(ancho, cumbrera, caja)

  // Modelo (metros, Z hacia arriba) → hoja (puntos, Y hacia abajo).
  const px = (m: number) => ox + m * k
  const py = (z: number) => oy + (cumbrera - z) * k

  const izq = px(0)
  const der = px(ancho)
  const medio = px(ancho / 2)
  const suelo = py(0)
  const alero = py(altura)
  const cima = py(0 + cumbrera)

  const dAbajo = suelo + 26
  const dIzq = izq - 26
  const dDer = der + 26

  return (
    <Svg viewBox={`0 0 ${caja.ancho} ${caja.alto}`} style={{ width: caja.ancho, height: caja.alto }}>
      {/* Suelo */}
      <Line x1={izq - 14} y1={suelo} x2={der + 14} y2={suelo} stroke={TINTA} strokeWidth={1.2} />

      {/* El pórtico: columna, cabio, cabio, columna. */}
      <Polyline
        points={`${izq},${suelo} ${izq},${alero} ${medio},${cima} ${der},${alero} ${der},${suelo}`}
        stroke={TINTA} strokeWidth={1.6} fill="none"
      />

      {/* Eje de cumbrera */}
      <Line x1={medio} y1={cima - 10} x2={medio} y2={suelo + 8} stroke={EJE} strokeWidth={0.4} strokeDasharray="3 2" />

      {/* Cotas: luz abajo, alero a la izquierda, cumbrera a la derecha. */}
      <Auxiliar x1={izq} y1={suelo} x2={izq} y2={dAbajo + 4} />
      <Auxiliar x1={der} y1={suelo} x2={der} y2={dAbajo + 4} />
      <Cota x1={izq} y1={dAbajo} x2={der} y2={dAbajo} texto={`Luz ${metros(ancho)}`} />

      <Auxiliar x1={dIzq - 4} y1={alero} x2={izq} y2={alero} />
      <Auxiliar x1={dIzq - 4} y1={suelo} x2={izq} y2={suelo} />
      <Cota x1={dIzq} y1={suelo} x2={dIzq} y2={alero} texto={`Alero ${metros(altura)}`} lado="izquierda" />

      <Auxiliar x1={der} y1={cima} x2={dDer + 4} y2={cima} />
      <Auxiliar x1={der} y1={suelo} x2={dDer + 4} y2={suelo} />
      <Cota x1={dDer} y1={suelo} x2={dDer} y2={cima} texto={`Cumbrera ${metros(cumbrera)}`} lado="derecha" />

      {/* La pendiente, sobre el faldón. */}
      <SvgText
        x={(izq + medio) / 2} y={(alero + cima) / 2 - 6}
        fill={TINTA} style={{ fontSize: 7 }} textAnchor="middle"
      >
        {`pendiente ${pendientePct(pendiente)}`}
      </SvgText>
    </Svg>
  )
}

/* ─── Planta de ejes ──────────────────────────────────────────── */

export function PlantaEjes({ geo, caja }: { geo: NaveGeometria; caja: Caja }) {
  const { ancho, largo, ejesX, separacionBahia } = geo
  const { k, ox, oy } = encuadrar(largo, ancho, caja)

  const px = (m: number) => ox + m * k
  const py = (m: number) => oy + m * k

  const x0 = px(0)
  const x1 = px(largo)
  const y0 = py(0)
  const y1 = py(ancho)

  const dAbajo = y1 + 26
  const dArriba = y0 - 20
  const dIzq = x0 - 26

  return (
    <Svg viewBox={`0 0 ${caja.ancho} ${caja.alto}`} style={{ width: caja.ancho, height: caja.alto }}>
      {/* Envolvente */}
      <Path
        d={`M ${x0} ${y0} L ${x1} ${y0} L ${x1} ${y1} L ${x0} ${y1} Z`}
        stroke={TINTA} strokeWidth={1.2} fill="none"
      />

      {/* Un pórtico por eje. Los extremos ya son la envolvente. */}
      {ejesX.map((x) => (
        <Line key={x} x1={px(x)} y1={y0} x2={px(x)} y2={y1} stroke={TINTA} strokeWidth={0.9} />
      ))}

      {/* Cumbrera, que en planta es el eje longitudinal del techo. */}
      <Line
        x1={x0} y1={py(ancho / 2)} x2={x1} y2={py(ancho / 2)}
        stroke={EJE} strokeWidth={0.5} strokeDasharray="4 2"
      />

      {/* Largo abajo, luz a la izquierda, y una sola luz entre pórticos
          arriba: repetir la misma cota en los veinte vanos no agrega nada. */}
      <Auxiliar x1={x0} y1={y1} x2={x0} y2={dAbajo + 4} />
      <Auxiliar x1={x1} y1={y1} x2={x1} y2={dAbajo + 4} />
      <Cota x1={x0} y1={dAbajo} x2={x1} y2={dAbajo} texto={`Largo ${metros(largo)}`} />

      <Auxiliar x1={dIzq - 4} y1={y0} x2={x0} y2={y0} />
      <Auxiliar x1={dIzq - 4} y1={y1} x2={x0} y2={y1} />
      <Cota x1={dIzq} y1={y1} x2={dIzq} y2={y0} texto={`Luz ${metros(ancho)}`} lado="izquierda" />

      {ejesX.length > 1 && (
        <>
          <Auxiliar x1={px(ejesX[0])} y1={y0} x2={px(ejesX[0])} y2={dArriba - 4} />
          <Auxiliar x1={px(ejesX[1])} y1={y0} x2={px(ejesX[1])} y2={dArriba - 4} />
          <Cota
            x1={px(ejesX[0])} y1={dArriba} x2={px(ejesX[1])} y2={dArriba}
            // Sólo la medida del vano: el rótulo de abajo dice cuántos hay.
            // Poner "8 vanos de 6,25 m" sobre una cota que mide UN vano es
            // pedirle al lector que decida cuál de las dos cosas es la cota.
            texto={metros(separacionBahia)}
            lado="arriba"
          />
        </>
      )}
    </Svg>
  )
}

/* ─── La página ───────────────────────────────────────────────── */

export function PlanoEstructura({ geo, marca }: { geo: NaveGeometria; marca: string }) {
  const seccion: Caja = { ancho: 515, alto: 300, margen: 48 }
  const planta: Caja = { ancho: 515, alto: 300, margen: 48 }

  return (
    <View>
      <Text style={{ fontSize: 11, fontWeight: 'bold', color: marca, marginBottom: 2 }}>
        Esquema de la estructura
      </Text>
      <Text style={{ fontSize: 7, color: '#888', marginBottom: 10 }}>
        Dimensiones generales de la nave cotizada. Esquema a escala, no es plano de obra.
      </Text>

      <Text style={{ fontSize: 8, fontWeight: 'bold', marginBottom: 2 }}>Sección transversal</Text>
      <SeccionTransversal geo={geo} caja={seccion} />

      <Text style={{ fontSize: 8, fontWeight: 'bold', marginTop: 6, marginBottom: 2 }}>
        Planta de ejes
      </Text>
      <PlantaEjes geo={geo} caja={planta} />

      <Text style={{ fontSize: 7, color: '#888', marginTop: 8 }}>
        {`Nave de ${metros(geo.ancho)} de luz × ${metros(geo.largo)} de largo, `
          + `altura libre de alero ${metros(geo.altura)}, cumbrera a ${metros(geo.cumbrera)}, `
          + `techo a dos aguas con pendiente ${pendientePct(geo.pendiente)}. `
          + `${geo.ejesX.length} pórticos cada ${metros(geo.separacionBahia)}.`}
      </Text>
    </View>
  )
}
