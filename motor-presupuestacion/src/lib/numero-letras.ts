// lib/numero-letras.ts — Importes en letras, como los escribe un contrato.
//
// El modelo de contrato pone cada importe dos veces: en números y en letras,
// con los centavos como fracción ("DOSCIENTOS MIL CON 00/100"). Es lo que
// hace que un cero de más no pase desapercibido.

const UNIDADES = [
  '', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE',
  'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE',
  'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS',
  'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE',
]
const DECENAS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA']
const CENTENAS = [
  '', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS',
  'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS',
]

/** 0 a 999. */
function hasta999(n: number): string {
  if (n === 0) return ''
  if (n === 100) return 'CIEN'
  if (n < 30) return UNIDADES[n]
  if (n < 100) {
    const d = Math.floor(n / 10)
    const u = n % 10
    return u === 0 ? DECENAS[d] : `${DECENAS[d]} Y ${UNIDADES[u]}`
  }
  const c = Math.floor(n / 100)
  const resto = n % 100
  return resto === 0 ? CENTENAS[c] : `${CENTENAS[c]} ${hasta999(resto)}`
}

/**
 * La parte entera en letras. Hasta 999.999.999.999, que es más de lo que
 * cualquier contrato de obra necesita.
 */
export function enteroEnLetras(n: number): string {
  const entero = Math.floor(Math.abs(n))
  if (entero === 0) return 'CERO'

  const partes: string[] = []
  const millones = Math.floor(entero / 1_000_000)
  const miles = Math.floor((entero % 1_000_000) / 1000)
  const resto = entero % 1000

  if (millones > 0) {
    // "UN MILLÓN", no "UNO MILLÓN".
    partes.push(millones === 1 ? 'UN MILLÓN' : `${enteroEnLetras(millones)} MILLONES`)
  }
  if (miles > 0) {
    partes.push(miles === 1 ? 'MIL' : `${hasta999(miles)} MIL`)
  }
  if (resto > 0) partes.push(hasta999(resto))

  // "VEINTIUNO MIL" no existe: delante de un sustantivo va apocopado.
  return partes.join(' ').replace(/VEINTIUNO (MIL|MILLONES)/g, 'VEINTIÚN $1').replace(/\bUNO MIL\b/g, 'UN MIL')
}

/**
 * Importe completo en letras, con los centavos como fracción.
 *
 *   importeEnLetras(153281.66, 'dólares')
 *   → "CIENTO CINCUENTA Y TRES MIL DOSCIENTOS OCHENTA Y UN DÓLARES CON 66/100"
 */
export function importeEnLetras(monto: number, moneda: 'pesos' | 'dólares' = 'dólares'): string {
  const valor = Math.abs(Number(monto) || 0)
  const entero = Math.floor(valor)
  // Se redondea el centavo antes de escribirlo: 0,999 es un centavo, no cero.
  const centavos = Math.round((valor - entero) * 100)
  // Si el redondeo empujó a 100, el entero sube.
  const [enteroFinal, centavosFinal] = centavos === 100 ? [entero + 1, 0] : [entero, centavos]

  const letras = enteroEnLetras(enteroFinal)
  const unidad = moneda === 'pesos'
    ? (enteroFinal === 1 ? 'PESO' : 'PESOS')
    : (enteroFinal === 1 ? 'DÓLAR' : 'DÓLARES')

  // "VEINTIÚN DÓLARES", no "VEINTIUNO DÓLARES"; lo mismo con el uno suelto.
  const concordado = letras.replace(/\bVEINTIUNO$/, 'VEINTIÚN').replace(/\bUNO$/, 'UN')

  return `${concordado} ${unidad} CON ${String(centavosFinal).padStart(2, '0')}/100`
}

/** El porcentaje en letras, para los tramos de pago: "TREINTA POR CIENTO". */
export function porcentajeEnLetras(pct: number): string {
  const n = Math.round(Number(pct) || 0)
  return `${enteroEnLetras(n)} POR CIENTO`
}
