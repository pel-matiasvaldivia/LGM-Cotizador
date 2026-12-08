// ¿El acero que el cálculo elige se puede comprar contra el maestro de Odoo?
//
//   docker compose cp scripts/odoo-cruzar-perfiles.mjs app:/tmp/cruzar.mjs
//   docker compose exec app node /tmp/cruzar.mjs
//   docker compose exec app node /tmp/cruzar.mjs --salida /tmp/cobertura.csv
//
// PARA QUÉ SIRVE. El motor estructural elige la sección más liviana que
// verifica, de un catálogo de 566. El maestro de la empresa tiene las que de
// verdad se compran, que son muchas menos. Cuando el cálculo elige una que no
// está en el maestro, el despiece queda lindo y la orden de compra no se
// puede emitir: alguien en compras lo descubre y reemplaza a ojo por "lo más
// parecido", que es exactamente la decisión que el cálculo acababa de tomar
// con criterio.
//
// Esto cruza las dos listas y dice cuáles faltan, ANTES de que pase.
//
// LO QUE NO ES. No es un control de calidad del maestro: que una sección no
// esté no significa que haya un error. Una empresa no compra las 566, y hay
// secciones del catálogo que nadie usaría nunca. Lo que importa es la
// cobertura de las medidas que el cálculo elige de verdad para las naves que
// se cotizan, y eso se mira por familia, no en el total.
//
// OPCIONES
//   --catalogo <ruta>  el JSON de secciones, si no está donde se lo espera
//   --salida <csv>     escribe el detalle completo
//   --todas            cruza las 566 secciones y no sólo las que el cálculo usa
//   --faltantes N      cuántas faltantes listar por familia (por defecto 8)

import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const ARG = process.argv.slice(2)
const bandera = (n) => ARG.includes(`--${n}`)
const valor = (n, pordefecto = null) => {
  const i = ARG.indexOf(`--${n}`)
  return i >= 0 && ARG[i + 1] && !ARG[i + 1].startsWith('--') ? ARG[i + 1] : pordefecto
}
const SALIDA = valor('salida')
const TODAS = bandera('todas')
const CUANTAS = Number(valor('faltantes', 8))

/**
 * Las familias que el motor puede elegir, que son las de
 * FAMILIAS_POR_TIPOLOGIA más la de las correas, en
 * src/lib/calculo/estructura.ts. Cruzar las 566 del catálogo contra el
 * maestro da un número grande y sin sentido: nadie compra tubos redondos de
 * uso general para un pórtico.
 */
const FAMILIAS_DEL_CALCULO = [
  'Perfil C',               // correas, y pórtico reticulado y alveolar
  'Perfil W',               // pórtico de alma llena y alveolar
  'IPE', 'IPN',             // pórtico
  'IPB (HEB)', 'IPBl (HEA)',
  'Ángulo alas iguales',    // reticulado
  'Tubo cuadrado estructural',
]

/* ───────────────────── Odoo ───────────────────── */

const URL_ODOO = (process.env.ODOO_URL || '').replace(/\/+$/, '')
const BASE = process.env.ODOO_DB || ''
const USUARIO = process.env.ODOO_USUARIO || ''
const CLAVE = process.env.ODOO_API_KEY || ''
let uid = 0

async function rpc(servicio, metodo, args) {
  let r
  try {
    r = await fetch(`${URL_ODOO}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', method: 'call',
        params: { service: servicio, method: metodo, args },
        id: Math.floor(Math.random() * 1e9),
      }),
      signal: AbortSignal.timeout(Number(process.env.ODOO_TIMEOUT_MS || 60000)),
    })
  } catch (e) {
    throw new Error(`no se pudo llegar a ${URL_ODOO}: ${e.message}`)
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} desde ${URL_ODOO}`)
  const cuerpo = await r.json()
  if (cuerpo.error) {
    const d = cuerpo.error.data || {}
    throw new Error((d.message || cuerpo.error.message || 'error de Odoo').split('\n')[0])
  }
  return cuerpo.result
}

const llamar = (modelo, metodo, args = [], kwargs = {}) =>
  rpc('object', 'execute_kw', [BASE, uid, CLAVE, modelo, metodo, args, kwargs])

/* ───────────────────── La llave común ───────────────────── */
//
// Las dos listas nombran lo mismo de maneras distintas. El catálogo dice
// "Perfil C 140x60x20 x 3.2 mm"; el maestro, "PERFIL C GALVANIZADO 140 X 60 X
// 20 X 3.2 (7.44 KG/M)". Comparar textos no sirve. Lo que sí identifica una
// sección es su familia y sus medidas, así que de cada lado se arma la misma
// llave —"C|140x60x20x3.2"— y se comparan las llaves.

const redondear = (n) => Number(n.toFixed(2))

/** Los números de un texto, con la coma decimal argentina contemplada. */
function numeros(texto) {
  return (texto.match(/\d+(?:[.,]\d+)?/g) ?? [])
    .map((n) => Number(n.replace(',', '.')))
    .filter((n) => Number.isFinite(n))
}

/**
 * Pulgadas a milímetros, que es como están los ángulos.
 *
 * El catálogo de Ternium los publica en milímetros —L 15.9x15.9x3.2— y el
 * maestro los nombra en pulgadas —ÁNGULO 5/8" X 1/8"—, porque así los pide el
 * taller. Son el mismo material: 5/8" son 15,875 mm.
 */
function pulgadasAMm(texto) {
  const tokens = texto.match(/\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?/g) ?? []
  return tokens.map((t) => {
    const mixto = t.match(/^(\d+)\s+(\d+)\/(\d+)$/)
    if (mixto) return Number(mixto[1]) + Number(mixto[2]) / Number(mixto[3])
    const frac = t.match(/^(\d+)\/(\d+)$/)
    if (frac) return Number(frac[1]) / Number(frac[2])
    return Number(t.replace(',', '.'))
    // Redondeo a un decimal con epsilon, y no con toFixed(1).
    //
    // 1/4" son 6,35 mm, que en binario es 6,34999…, así que toFixed(1) da
    // "6.3" y el ángulo no coincide con el "L …x6.4" del catálogo. El error
    // es de medio micrón y mandaba a comprar un perfil que ya estaba.
  }).map((p) => Math.round(p * 25.4 * 10 + 1e-9) / 10)
}

const llave = (fam, nums) => `${fam}|${nums.map(redondear).join('x')}`

/** La llave de una sección del catálogo, a partir de su familia y nombre. */
function llaveDeSeccion(s) {
  const n = numeros(s.nombre)
  switch (s.familia) {
    case 'Perfil C': return llave('C', n.slice(0, 4))
    case 'Perfil U': return llave('U', n.slice(0, 3))
    case 'Perfil W': return llave('W', n.slice(0, 2))
    case 'IPE': return llave('IPE', n.slice(0, 1))
    case 'IPN': return llave('IPN', n.slice(0, 1))
    case 'UPN': return llave('UPN', n.slice(0, 1))
    // "IPB (HEB) 100" trae el 100 al final, detrás del paréntesis.
    case 'IPB (HEB)': return llave('IPB', n.slice(-1))
    case 'IPBl (HEA)': return llave('IPBL', n.slice(-1))
    case 'Ángulo alas iguales': return llave('L', n.slice(0, 3))
    case 'Tubo cuadrado estructural':
    case 'Tubo cuadrado uso general': return llave('TC', n.slice(0, 3))
    default: return null
  }
}

/** La llave de un artículo del maestro, a partir de su descripción. */
function llaveDeArticulo(nombre) {
  const crudo = nombre.toUpperCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  // EL PERFIL W VA PRIMERO Y SIN LIMPIAR, porque en él el peso NO es un
  // agregado al nombre: es parte de la designación. Un W 150x13.5 se llama
  // así por sus 13,5 kg/m, y el maestro lo escribe "PERFIL W 150X13.5 KG/M".
  // Si se borra el peso como en las demás familias queda "PERFIL W 150X" y
  // el perfil no se reconoce — que es lo que pasaba, y daba 6 de 62.
  if (/\bPERFIL\s*W\b|\bW\s*\d{3}\s*X/.test(crudo)) {
    const n = numeros(crudo)
    if (!n.length) return null
    // El kilaje es el número que está pegado al KG/M; si no lo dice, el
    // segundo. Así entra tanto "W 150X13.5 KG/M" como "W 200 X165 X 35.9
    // KG/M", donde el 165 es el ancho del ala y no la designación.
    const m = crudo.match(/(\d+(?:[.,]\d+)?)\s*K[GH]\s*\/?\s*M/)
    const kg = m ? Number(m[1].replace(',', '.')) : n[1]
    return kg === undefined ? null : llave('W', [n[0], kg])
  }

  // Para el resto, el peso entre paréntesis o detrás de una X sí sobra.
  const t = crudo
    .replace(/\(?\s*[\d.,]+\s*KG\s*\/\s*M[T]?S?\.?\s*\)?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (/\bANGULO\b/.test(t)) {
    const mm = pulgadasAMm(t.replace(/\bANGULO\b/, ''))
    if (mm.length < 2) return null
    // El ala primero y el espesor último; el ángulo de alas iguales repite
    // el ala, que es como lo nombra el catálogo.
    return llave('L', [mm[0], mm[0], mm[mm.length - 1]])
  }
  if (/TUBO.*CUADRAD|CUADRAD.*TUBO/.test(t)) {
    const n = numeros(t)
    return n.length >= 3 ? llave('TC', n.slice(0, 3)) : null
  }
  if (/\bPERFIL\s*C\b|\bPERFIL\s*C\d/.test(t)) {
    const n = numeros(t)
    return n.length >= 4 ? llave('C', n.slice(0, 4)) : null
  }
  if (/\bPERFIL\s*U\b/.test(t)) {
    const n = numeros(t)
    return n.length >= 3 ? llave('U', n.slice(0, 3)) : null
  }
  for (const [re, fam] of [
    [/\bIPB\s*L\b|\bIPBL\b|\bHEA\b/, 'IPBL'],
    [/\bIPB\b|\bHEB\b/, 'IPB'],
    [/\bIPE\b/, 'IPE'],
    [/\bIPN\b/, 'IPN'],
    [/\bUPN\b/, 'UPN'],
  ]) {
    if (re.test(t)) {
      const n = numeros(t)
      return n.length ? llave(fam, n.slice(0, 1)) : null
    }
  }
  return null
}

/* ───────────────────── Principal ───────────────────── */

function catalogo() {
  const dado = valor('catalogo')
  const candidatos = dado ? [dado] : [
    'datos/catalogos/secciones-acero.json',
    '/app/datos/catalogos/secciones-acero.json',
    'motor-presupuestacion/datos/catalogos/secciones-acero.json',
  ]
  for (const ruta of candidatos) {
    if (existsSync(ruta)) return { ruta, secciones: JSON.parse(readFileSync(ruta, 'utf8')).secciones }
  }
  console.log('No se encontró el catálogo de secciones. Buscado en:')
  for (const r of candidatos) console.log(`  ${r}`)
  console.log('\nIndicalo con --catalogo <ruta>.')
  process.exit(2)
}

async function main() {
  const faltan = ['ODOO_URL', 'ODOO_DB', 'ODOO_USUARIO', 'ODOO_API_KEY'].filter((v) => !process.env[v])
  if (faltan.length) {
    console.log(`Faltan variables en el entorno: ${faltan.join(', ')}`)
    process.exit(2)
  }

  const { ruta, secciones } = catalogo()
  console.log('Cobertura del catálogo en el maestro de Odoo')
  console.log('='.repeat(64))
  console.log(`Catálogo : ${ruta} (${secciones.length} secciones)`)

  uid = await rpc('common', 'authenticate', [BASE, USUARIO, CLAVE, {}])
  if (!uid) { console.log(`\nLa base "${BASE}" rechazó al usuario "${USUARIO}".`); process.exit(1) }

  const articulos = []
  for (let desde = 0; ; desde += 1000) {
    const pagina = await llamar('product.product', 'search_read', [[]],
      { fields: ['default_code', 'name'], limit: 1000, offset: desde, order: 'id' })
    articulos.push(...pagina)
    if (pagina.length < 1000) break
  }
  console.log(`Maestro  : ${articulos.length} artículos en Odoo`)

  // Un mismo perfil suele estar varias veces en el maestro: negro y
  // galvanizado, o en dos largos. Todos valen para cubrir la sección.
  const porLlave = new Map()
  let reconocidos = 0
  for (const a of articulos) {
    const k = llaveDeArticulo(a.name || '')
    if (!k) continue
    reconocidos++
    if (!porLlave.has(k)) porLlave.set(k, [])
    porLlave.get(k).push(a)
  }
  console.log(`           ${reconocidos} se reconocen como perfil de alguna de las familias`)

  const objetivo = TODAS ? secciones
    : secciones.filter((s) => FAMILIAS_DEL_CALCULO.includes(s.familia))

  // El catálogo repite secciones que publican dos proveedores.
  const unicas = new Map()
  for (const s of objetivo) {
    const k = llaveDeSeccion(s)
    if (k && !unicas.has(k)) unicas.set(k, s)
  }

  /**
   * Un artículo que es la misma sección con el último número apenas
   * distinto.
   *
   * El catálogo pide W200x46.1 y el maestro tiene "PERFIL W 200X46.0". No
   * falta el perfil: está, con otro nombre. Distinguir los dos casos importa
   * porque la acción es opuesta: uno se compra, el otro se corrige
   * escribiendo. Sin esta distinción, una lista de faltantes manda a comprar
   * material que ya está en el galpón.
   */
  const partes = (k) => {
    const [fam, dims] = k.split('|')
    return { fam, nums: dims.split('x').map(Number) }
  }
  const llavesMaestro = [...porLlave.keys()].map((k) => ({ k, ...partes(k) }))
  function casiIgual(k) {
    const { fam, nums } = partes(k)
    const cabeza = nums.slice(0, -1).join('x')
    const ultimo = nums[nums.length - 1]
    return llavesMaestro.find((o) => o.fam === fam
      && o.nums.length === nums.length
      && o.nums.slice(0, -1).join('x') === cabeza
      && Math.abs(o.nums[o.nums.length - 1] - ultimo) / ultimo <= 0.02)
  }

  const filas = []
  const porFamilia = new Map()
  for (const [k, s] of unicas) {
    const hallados = porLlave.get(k) ?? []
    if (!porFamilia.has(s.familia)) {
      porFamilia.set(s.familia, { total: 0, cubiertas: 0, faltan: [], casi: [] })
    }
    const f = porFamilia.get(s.familia)
    f.total++
    let parecido = null
    if (hallados.length) {
      f.cubiertas++
    } else {
      parecido = casiIgual(k)
      if (parecido) f.casi.push({ seccion: s.nombre, articulo: porLlave.get(parecido.k)[0] })
      else f.faltan.push(s.nombre)
    }
    filas.push({
      familia: s.familia, seccion: s.nombre, kgM: s.kgM, llave: k,
      enMaestro: hallados.length,
      estado: hallados.length ? 'en el maestro' : parecido ? 'nombre distinto' : 'falta',
      codigos: (hallados.length ? hallados : parecido ? porLlave.get(parecido.k) : [])
        .map((a) => a.default_code).filter(Boolean).join(' '),
      articulos: (hallados.length ? hallados : parecido ? porLlave.get(parecido.k) : [])
        .map((a) => a.name).join(' | '),
    })
  }

  console.log(`\n${TODAS ? 'Todas las familias' : 'Familias que el cálculo puede elegir'}\n`)
  let total = 0
  let cubiertas = 0
  for (const [familia, f] of [...porFamilia].sort((a, b) => b[1].total - a[1].total)) {
    total += f.total
    cubiertas += f.cubiertas
    const pct = ((f.cubiertas / f.total) * 100).toFixed(0)
    console.log(`  ${familia.padEnd(26)} ${String(f.cubiertas).padStart(3)}/${String(f.total).padEnd(3)}  ${pct.padStart(3)}%`)
  }
  console.log(`  ${'TOTAL'.padEnd(26)} ${String(cubiertas).padStart(3)}/${String(total).padEnd(3)}  ${((cubiertas / total) * 100).toFixed(0).padStart(3)}%`)

  const conCasi = [...porFamilia].filter(([, f]) => f.casi.length)
  if (conCasi.length) {
    console.log('\nEstán, pero con otro nombre — se corrigen escribiendo, no comprando:')
    for (const [familia, f] of conCasi) {
      console.log(`\n  ${familia} (${f.casi.length})`)
      for (const c of f.casi.slice(0, CUANTAS)) {
        console.log(`    ${c.seccion}  →  [${c.articulo.default_code}] ${c.articulo.name.trim()}`)
      }
      if (f.casi.length > CUANTAS) console.log(`    … y ${f.casi.length - CUANTAS} más`)
    }
  }

  const conFaltantes = [...porFamilia].filter(([, f]) => f.faltan.length)
  if (conFaltantes.length) {
    console.log('\nNo están en el maestro:')
    for (const [familia, f] of conFaltantes) {
      console.log(`\n  ${familia} (${f.faltan.length})`)
      console.log(`    ${f.faltan.slice(0, CUANTAS).join(', ')}${f.faltan.length > CUANTAS ? ', …' : ''}`)
    }
  }

  if (SALIDA) {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = ['familia,seccion,kg_m,en_maestro,codigos,articulos']
      .concat(filas.map((r) => [r.familia, r.seccion, r.kgM, r.enMaestro, r.codigos, r.articulos].map(esc).join(',')))
      .join('\n')
    writeFileSync(SALIDA, csv + '\n')
    console.log(`\nDetalle completo en ${SALIDA}`)
  }

  console.log('\n' + '='.repeat(64))
  console.log('Una sección que falta NO es un error del maestro: ninguna empresa')
  console.log('compra las 566. Lo que importa es que estén las que el cálculo')
  console.log('elige para las naves que se cotizan de verdad.')
}

main().catch((e) => { console.error(`\nFalló el cruce: ${e.message}`); process.exit(1) })
