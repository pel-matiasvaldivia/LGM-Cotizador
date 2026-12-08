// Importa el maestro de artículos a Odoo, desde la exportación del ERP viejo.
//
//   # ensayo: no escribe nada, dice qué haría
//   docker compose cp scripts/odoo-importar-maestro.mjs app:/tmp/importar.mjs
//   docker compose cp Listado.csv app:/tmp/maestro.csv
//   docker compose exec app node /tmp/importar.mjs --maestro /tmp/maestro.csv
//
//   # aplicar
//   docker compose exec app node /tmp/importar.mjs --maestro /tmp/maestro.csv --aplicar
//
// SIN DEPENDENCIAS, a propósito: corre dentro del contenedor del cotizador,
// que ya está en la red de Docker compartida y ya tiene las variables del
// .env cargadas. Mismo criterio que scripts/odoo-probar.mjs.
//
// POR QUÉ UN SCRIPT Y NO EL ASISTENTE DE IMPORTACIÓN DE ODOO. Porque esto no
// se hace una sola vez. Se corre en una base de prueba, se miran los desvíos,
// se corrige el maestro viejo y se vuelve a correr; y meses después, cuando
// alguien agregue cincuenta artículos en el sistema que todavía esté vivo,
// hay que poder sincronizar sin duplicar nada. Este script es idempotente: la
// llave es el código interno del artículo, crea lo que falta, actualiza lo
// que cambió y no toca lo que ya está bien. El asistente de Odoo, subido dos
// veces, duplica el maestro entero.
//
// OPCIONES
//   --maestro <csv>    la exportación del ERP viejo (obligatorio)
//   --aplicar          escribe en Odoo; sin esto, ensayo
//   --sin-categorias   no crea ni asigna categorías de producto
//   --con-costos       trae el costo unitario como costo inicial
//   --con-stock        carga las existencias (LEER EL AVISO)
//   --col clave=COLUMNA   forzar una columna: --col codigo="COD. ARTICULO"
//   --lote N           artículos por llamada (por defecto 100)
//   --limite N         procesar sólo los primeros N (para probar)

import { readFileSync } from 'node:fs'

/* ───────────────────────── Argumentos ───────────────────────── */

const ARG = process.argv.slice(2)
const bandera = (n) => ARG.includes(`--${n}`)
const valor = (n, pordefecto = null) => {
  const i = ARG.indexOf(`--${n}`)
  return i >= 0 && ARG[i + 1] && !ARG[i + 1].startsWith('--') ? ARG[i + 1] : pordefecto
}
const forzadas = {}
for (let i = 0; i < ARG.length; i++) {
  if (ARG[i] === '--col' && ARG[i + 1]) {
    const [k, ...resto] = ARG[++i].split('=')
    forzadas[k.trim()] = resto.join('=').trim()
  }
}

const RUTA = valor('maestro')
const APLICAR = bandera('aplicar')
const CATEGORIAS = !bandera('sin-categorias')
const COSTOS = bandera('con-costos')
const STOCK = bandera('con-stock')
const LOTE = Number(valor('lote', 100))
const LIMITE = Number(valor('limite', 0))

/* ───────────────────────── Odoo ───────────────────────── */

const URL_ODOO = (process.env.ODOO_URL || '').replace(/\/+$/, '')
const BASE = process.env.ODOO_DB || ''
const USUARIO = process.env.ODOO_USUARIO || ''
const CLAVE = process.env.ODOO_API_KEY || ''
const TIEMPO = Number(process.env.ODOO_TIMEOUT_MS || 120000)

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
      signal: AbortSignal.timeout(TIEMPO),
    })
  } catch (e) {
    throw new Error(`no se pudo llegar a ${URL_ODOO}: ${e.message}`)
  }
  if (!r.ok) throw new Error(`HTTP ${r.status} desde ${URL_ODOO}`)
  // Odoo contesta 200 aunque haya fallado: el error viaja en el cuerpo.
  const cuerpo = await r.json()
  if (cuerpo.error) {
    const d = cuerpo.error.data || {}
    const e = new Error((d.message || cuerpo.error.message || 'error de Odoo').split('\n')[0])
    e.tipo = d.name || ''
    throw e
  }
  return cuerpo.result
}

const llamar = (modelo, metodo, args = [], kwargs = {}) =>
  rpc('object', 'execute_kw', [BASE, uid, CLAVE, modelo, metodo, args, kwargs])

/* ───────────────────────── Lectura del CSV ───────────────────────── */
//
// El maestro se exporta en Windows-1252 y con cada celda como fórmula de
// Excel (="00232"), para que no se coman los ceros a la izquierda. Las dos
// cosas se contemplan acá; es el mismo lector que usa cruzar-maestro.mjs.

function decodificar(datos) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(datos)
  } catch {
    return new TextDecoder('windows-1252').decode(datos)
  }
}

/**
 * El .XLS de Flexxus, que es un Excel 4.0 (BIFF4) crudo.
 *
 * NO CONVERTIRLO CON LIBREOFFICE. Su lector de BIFF4 arruina el texto: cada
 * "L" sale duplicada y cada celda queda envuelta en L...L, así que "LOG
 * METAL" se convierte en "LLOG METALL" y "ÁNGULO" en "ÁNGULLO". El archivo
 * está bien; el conversor no. Y el daño es silencioso: parece texto.
 *
 * Leerlo directo es simple porque Flexxus escribe todo como texto: la
 * planilla es una sucesión de registros LABEL (0x0204) con fila, columna y
 * los bytes en Windows-1252. No hay números ni fórmulas que interpretar.
 */
function filasXls(datos) {
  const d = new DataView(datos.buffer, datos.byteOffset, datos.byteLength)
  const texto = new TextDecoder('windows-1252')
  const porFila = new Map()
  let maxCol = 0
  let i = 0
  while (i + 4 <= datos.length) {
    const id = d.getUint16(i, true)
    const largo = d.getUint16(i + 2, true)
    const cuerpo = datos.subarray(i + 4, i + 4 + largo)
    i += 4 + largo
    if (id !== 0x0204 || cuerpo.length < 8) continue
    const vista = new DataView(cuerpo.buffer, cuerpo.byteOffset, cuerpo.byteLength)
    const fila = vista.getUint16(0, true)
    const col = vista.getUint16(2, true)
    const cch = vista.getUint16(6, true)
    if (!porFila.has(fila)) porFila.set(fila, new Map())
    porFila.get(fila).set(col, texto.decode(cuerpo.subarray(8, 8 + cch)).trim())
    if (col > maxCol) maxCol = col
  }
  return [...porFila.keys()].sort((a, b) => a - b)
    .map((n) => Array.from({ length: maxCol + 1 }, (_, c) => porFila.get(n).get(c) ?? ''))
}

/** Reconoce el formato por el contenido, no por la extensión. */
function leerPlanilla(ruta) {
  const datos = readFileSync(ruta)
  // 0x0409 es el BOF de BIFF4; 0x0809 el de BIFF5/8 dentro de un OLE2.
  const esBiff = datos.length > 4 && datos[0] === 0x09 && (datos[1] === 0x04 || datos[1] === 0x08)
  if (esBiff && datos[1] === 0x08) {
    throw new Error('es un Excel 5/97 (BIFF8), y este lector sólo entiende el Excel 4.0 que exporta Flexxus')
  }
  return esBiff ? filasXls(datos) : filasCsv(decodificar(datos))
}

function filasCsv(texto) {
  const limpio = texto.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const cab = limpio.split('\n').find((l) => l.trim() !== '') ?? ''
  const sep = [';', '\t', ','].map((s) => ({ s, n: cab.split(s).length }))
    .sort((a, b) => b.n - a.n)[0].s

  const filas = []
  let campo = ''
  let fila = []
  let comillas = false
  const cierra = (i) => {
    const sig = limpio[i + 1]
    return sig === undefined || sig === sep || sig === '\n'
  }
  for (let i = 0; i < limpio.length; i++) {
    const c = limpio[i]
    if (comillas) {
      if (c === '"' && limpio[i + 1] === '"') { campo += '"'; i++ }
      else if (c === '"' && cierra(i)) comillas = false
      else campo += c
      continue
    }
    if (c === '"' && (campo === '' || campo === '=')) { campo = ''; comillas = true }
    else if (c === sep) { fila.push(campo); campo = '' }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = '' }
    else campo += c
  }
  if (campo !== '' || fila.length > 0) { fila.push(campo); filas.push(fila) }
  return filas
}

/** Sin acentos, sin puntuación, en mayúsculas: para comparar encabezados. */
const normalizar = (s) => String(s ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()

const numero = (s) => {
  const t = String(s ?? '').trim()
  if (!t) return null
  // "1.234,56" es argentino; "1234.56" es inglés. El que tenga coma manda.
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : null
}

/* ───────────────────────── Columnas ───────────────────────── */
//
// Los nombres de columna del ERP viejo no están garantizados, así que en vez
// de suponerlos se buscan por sinónimos y SE IMPRIME EL MAPEO ENCONTRADO. Si
// alguno sale mal, se corrige con --col sin tocar el script.
const SINONIMOS = {
  codigo: ['CODIGO', 'COD', 'CODIGO ARTICULO', 'COD ARTICULO', 'CODIGO DE ARTICULO', 'ARTICULO', 'CODIGO INTERNO'],
  descripcion: ['DESCRIPCION', 'DESCRIPCION ARTICULO', 'DETALLE', 'NOMBRE', 'ARTICULO DESCRIPCION'],
  unidad: ['UNIDAD', 'UM', 'U M', 'UNIDAD DE MEDIDA', 'UNIDAD MEDIDA', 'MEDIDA'],
  rubro: ['RUBRO', 'CODIGO RUBRO', 'COD RUBRO', 'DESCRIPCION RUBRO'],
  subrubro: ['SUBRUBRO', 'CODIGO SUBRUBRO', 'COD SUBRUBRO', 'DESCRIPCION SUBRUBRO'],
  costo: ['COSTO', 'PRECIO COSTO', 'ULTIMO COSTO', 'COSTO UNITARIO', 'PRECIO DE COSTO', 'PRECIO'],
  stock: ['STOCK', 'EXISTENCIA', 'EXISTENCIAS', 'CANTIDAD', 'SALDO'],
}

function mapearColumnas(encabezado) {
  const cols = encabezado.map(normalizar)
  const mapa = {}
  const usadas = new Set()

  // Una columna forzada que no está en ESTA fila no es un error todavía: el
  // encabezado se busca fila por fila, y las primeras suelen ser el título y
  // la fecha de la exportación. Se devuelve null y se sigue buscando.
  for (const [clave, forzada] of Object.entries(forzadas)) {
    const i = cols.indexOf(normalizar(forzada))
    if (i < 0) return null
    mapa[clave] = i
    usadas.add(i)
  }

  for (const [clave, nombres] of Object.entries(SINONIMOS)) {
    if (mapa[clave] !== undefined) continue
    // Primero el nombre exacto; sólo después "empieza con", que es más laxo
    // y puede confundir CODIGO con CODIGO RUBRO si se prueba al revés.
    let i = cols.findIndex((c, j) => !usadas.has(j) && nombres.includes(c))
    if (i < 0) i = cols.findIndex((c, j) => !usadas.has(j) && c && nombres.some((n) => c.startsWith(n)))
    if (i >= 0) { mapa[clave] = i; usadas.add(i) }
  }
  return mapa
}

/* ───────────────────────── Unidades ───────────────────────── */
//
// Lo que el ERP viejo escribe, y los nombres con los que se puede llamar la
// misma unidad en Odoo según el idioma de la base. Lo que no se reconoce NO
// se adivina: se informa y el artículo va con la unidad por defecto.
const UNIDADES = {
  'UN': ['Unidades', 'Units', 'Unidad', 'Unit(s)'],
  'U': ['Unidades', 'Units', 'Unidad', 'Unit(s)'],
  'UNIDAD': ['Unidades', 'Units', 'Unidad', 'Unit(s)'],
  'C U': ['Unidades', 'Units', 'Unidad'],
  'KG': ['kg', 'Kg', 'Kilogramos', 'Kilograms'],
  'KGS': ['kg', 'Kg', 'Kilogramos'],
  'TN': ['t', 'Toneladas', 'Tonnes', 'Tons'],
  'MT': ['m', 'Metros', 'Meters'],
  'M': ['m', 'Metros', 'Meters'],
  'ML': ['m', 'Metros', 'Meters'],
  'METRO': ['m', 'Metros'],
  'M2': ['m²', 'm2', 'Metros cuadrados', 'Square meters'],
  'M3': ['m³', 'm3', 'Metros cúbicos', 'Cubic meters'],
  'LT': ['L', 'l', 'Litros', 'Liters'],
  'LTS': ['L', 'l', 'Litros'],
  'HS': ['Horas', 'Hours'],
  'HR': ['Horas', 'Hours'],
  'GL': ['Unidades', 'Units'],
}

/* ───────────────────────── Principal ───────────────────────── */

async function main() {
  if (!RUTA) {
    console.log('Uso: node odoo-importar-maestro.mjs --maestro <csv> [--aplicar]')
    console.log('Ver el encabezado de este archivo para las demás opciones.')
    process.exit(2)
  }
  const faltan = ['ODOO_URL', 'ODOO_DB', 'ODOO_USUARIO', 'ODOO_API_KEY']
    .filter((v) => !process.env[v])
  if (faltan.length) {
    console.log(`Faltan variables en el entorno: ${faltan.join(', ')}`)
    console.log('Van en el .env del cotizador, que el contenedor lee al arrancar.')
    process.exit(2)
  }

  console.log(APLICAR ? 'IMPORTACIÓN — se va a escribir en Odoo' : 'ENSAYO — no se escribe nada')
  console.log('='.repeat(64))

  /* ── El archivo ── */
  const filas = leerPlanilla(RUTA)
  // El encabezado no siempre es la primera fila: las exportaciones suelen
  // traer un título y la fecha arriba. Es la primera fila donde se reconocen
  // al menos el código y la descripción.
  let iCab = -1
  let mapa = {}
  for (let i = 0; i < Math.min(filas.length, 30); i++) {
    const m = mapearColumnas(filas[i])
    if (m && m.codigo !== undefined && m.descripcion !== undefined) { iCab = i; mapa = m; break }
  }
  if (iCab < 0) {
    console.log('\nNo se reconoció el encabezado: hace falta al menos código y descripción.')
    if (Object.keys(forzadas).length) {
      console.log('Ninguna fila tiene a la vez todas las columnas forzadas con --col:')
      for (const [k, v] of Object.entries(forzadas)) console.log(`  ${k} = "${v}"`)
    }
    console.log('Primeras filas del archivo:')
    for (const f of filas.slice(0, 6)) console.log(`  ${f.filter(Boolean).join(' | ')}`)
    console.log('\nForzá las columnas:  --col codigo="..." --col descripcion="..."')
    process.exit(2)
  }

  console.log('\nColumnas reconocidas:')
  for (const [clave, i] of Object.entries(mapa)) {
    console.log(`  ${clave.padEnd(12)} → "${filas[iCab][i]}"`)
  }
  const sinUsar = filas[iCab]
    .map((c, i) => ({ c, i }))
    .filter(({ c, i }) => c && !Object.values(mapa).includes(i))
    .map(({ c }) => c)
  if (sinUsar.length) console.log(`  (sin usar: ${sinUsar.join(', ')})`)
  for (const pedido of ['unidad', 'rubro', 'costo', 'stock']) {
    if (mapa[pedido] === undefined) console.log(`  ! no hay columna de ${pedido}`)
  }

  /* ── Los artículos ── */
  const campo = (f, clave) => mapa[clave] === undefined ? '' : String(f[mapa[clave]] ?? '').trim()

  // Un listado paginado repite el encabezado y mete un pie en cada página.
  // Sin sacarlos, el encabezado entra como un artículo de código "Código" y
  // el pie como uno con la fecha de emisión: 86 páginas, 86 artículos de
  // mentira, y el error no se nota hasta que alguien los ve en el ERP.
  const encabezado = normalizar(filas[iCab].join('|'))
  const esPie = (f) => f.some((c) => /^p[áa]g(ina)?\.?\s*\d+|^page\s+\d+\s+of\s+\d+/i.test(String(c).trim()))
  const descartadas = { encabezados: 0, pies: 0 }
  const utiles = filas.slice(iCab + 1).filter((f) => {
    if (normalizar(f.join('|')) === encabezado) { descartadas.encabezados++; return false }
    if (esPie(f)) { descartadas.pies++; return false }
    return true
  })

  let articulos = utiles
    .map((f) => ({
      codigo: campo(f, 'codigo').replace(/^['=]+/, ''),
      nombre: campo(f, 'descripcion').replace(/\s+/g, ' '),
      unidad: campo(f, 'unidad'),
      rubro: campo(f, 'rubro'),
      subrubro: campo(f, 'subrubro'),
      costo: numero(campo(f, 'costo')),
      stock: numero(campo(f, 'stock')),
    }))
    .filter((a) => a.codigo || a.nombre)

  const sinCodigo = articulos.filter((a) => !a.codigo)
  const sinNombre = articulos.filter((a) => a.codigo && !a.nombre)
  articulos = articulos.filter((a) => a.codigo && a.nombre)

  // Un código repetido no se puede importar: la llave de la sincronización es
  // justamente ésa. Si entran los dos, el segundo pisa al primero y nadie se
  // entera; si entra uno solo, falta un artículo. Se informan y se saltean.
  const vistos = new Map()
  const repetidos = []
  for (const a of articulos) {
    if (vistos.has(a.codigo)) repetidos.push(a)
    else vistos.set(a.codigo, a)
  }
  articulos = [...vistos.values()]
  if (LIMITE > 0) articulos = articulos.slice(0, LIMITE)

  console.log('\nArtículos en el archivo')
  console.log(`  ${articulos.length} con código y descripción`)
  if (descartadas.encabezados || descartadas.pies) {
    console.log(`  ${descartadas.encabezados} encabezados repetidos y ${descartadas.pies}`
      + ' pies de página descartados (el listado viene paginado)')
  }
  if (sinCodigo.length) console.log(`  ! ${sinCodigo.length} SIN código interno: se saltean`)
  if (sinNombre.length) console.log(`  ! ${sinNombre.length} sin descripción: se saltean`)
  if (repetidos.length) {
    console.log(`  ! ${repetidos.length} con código repetido: se queda el primero`)
    for (const a of repetidos.slice(0, 5)) console.log(`      ${a.codigo}  ${a.nombre.slice(0, 50)}`)
  }

  // Un código con espacios suele ser una descripción puesta donde va el
  // código. Se importan igual —no es inválido— pero son los que después no
  // concilian contra el despiece, así que conviene verlos antes y no cuando
  // falten en una orden de compra.
  const codigoRaro = articulos.filter((a) => /\s/.test(a.codigo))
  if (codigoRaro.length) {
    console.log(`  ! ${codigoRaro.length} con un código que parece una descripción`)
    for (const a of codigoRaro.slice(0, 4)) {
      console.log(`      "${a.codigo}"  →  ${a.nombre.slice(0, 40)}`)
    }
  }
  if (!articulos.length) process.exit(1)

  /* ── Conexión ── */
  const v = await rpc('common', 'version', [])
  uid = await rpc('common', 'authenticate', [BASE, USUARIO, CLAVE, {}])
  if (!uid) {
    console.log(`\nLa base "${BASE}" rechazó al usuario "${USUARIO}".`)
    process.exit(1)
  }
  console.log(`\nOdoo ${v.server_version}, base ${BASE}, usuario interno ${uid}`)

  // Odoo 18 partió el viejo type='product' en type='consu' + is_storable. Se
  // consulta en vez de suponerlo: el mismo script tiene que servir para la
  // base de prueba de hoy y para la versión que haya el año que viene.
  const campos = await llamar('product.template', 'fields_get',
    [['type', 'is_storable']], { attributes: ['type'] })
  const nuevoEsquema = Boolean(campos.is_storable)
  const almacenable = nuevoEsquema ? { type: 'consu', is_storable: true } : { type: 'product' }
  console.log(`  artículos almacenables: ${JSON.stringify(almacenable)}`)

  /* ── Unidades ── */
  const unidadDe = new Map()
  const unidadesRaras = new Map()
  if (mapa.unidad !== undefined) {
    let uoms = []
    try {
      uoms = await llamar('uom.uom', 'search_read', [[]], { fields: ['name'] })
    } catch (e) {
      console.log(`  ! no se pudieron leer las unidades de medida: ${e.message}`)
    }
    const porNombre = new Map(uoms.map((u) => [normalizar(u.name), u.id]))
    for (const a of articulos) {
      if (!a.unidad) continue
      const clave = normalizar(a.unidad)
      if (unidadDe.has(clave) || unidadesRaras.has(clave)) continue
      const candidatos = UNIDADES[clave] ?? [a.unidad]
      const id = candidatos.map((c) => porNombre.get(normalizar(c))).find(Boolean)
      if (id) unidadDe.set(clave, id)
      else unidadesRaras.set(clave, a.unidad)
    }
    console.log(`\nUnidades: ${unidadDe.size} reconocidas`)
    if (unidadesRaras.size) {
      console.log(`  ! sin equivalencia en Odoo: ${[...unidadesRaras.values()].join(', ')}`)
      console.log('    Esos artículos van con la unidad por defecto. Para arreglarlo,')
      console.log('    creá la unidad en Odoo (Inventario → Configuración → Unidades)')
      console.log('    o agregá la equivalencia en la tabla UNIDADES de este script.')
    }
  }

  /* ── Categorías ── */
  const categoriaDe = new Map()
  let categoriasACrear = []
  if (CATEGORIAS && mapa.rubro !== undefined) {
    const existentes = await llamar('product.category', 'search_read', [[]],
      { fields: ['name', 'parent_id'] })
    const clave = (nombre, padre) => `${padre ?? 0}|${normalizar(nombre)}`
    const porClave = new Map(existentes.map((c) => [clave(c.name, c.parent_id ? c.parent_id[0] : 0), c.id]))

    const usadas = new Map()
    for (const a of articulos) {
      if (!a.rubro) continue
      const k = `${a.rubro}||${a.subrubro}`
      if (!usadas.has(k)) usadas.set(k, { rubro: a.rubro, subrubro: a.subrubro, n: 0 })
      usadas.get(k).n++
    }
    categoriasACrear = [...usadas.values()]
      .filter((c) => !porClave.has(clave(c.rubro, 0))
        || (c.subrubro && !porClave.has(clave(c.subrubro, porClave.get(clave(c.rubro, 0))))))
    console.log(`\nCategorías: ${usadas.size} combinaciones de rubro/subrubro en el archivo`)
    console.log(`  ${usadas.size - categoriasACrear.length} ya existen en Odoo`)

    if (APLICAR) {
      for (const { rubro, subrubro } of usadas.values()) {
        let idRubro = porClave.get(clave(rubro, 0))
        if (!idRubro) {
          idRubro = await llamar('product.category', 'create', [{ name: rubro }])
          porClave.set(clave(rubro, 0), idRubro)
        }
        let id = idRubro
        if (subrubro) {
          id = porClave.get(clave(subrubro, idRubro))
          if (!id) {
            id = await llamar('product.category', 'create', [{ name: subrubro, parent_id: idRubro }])
            porClave.set(clave(subrubro, idRubro), id)
          }
        }
        categoriaDe.set(`${rubro}||${subrubro}`, id)
      }
      console.log(`  ${categoriasACrear.length} creadas`)
    }
  }

  /* ── Qué hay ya en Odoo ── */
  const codigos = articulos.map((a) => a.codigo)
  const yaEstan = new Map()
  for (let i = 0; i < codigos.length; i += 500) {
    const trozo = codigos.slice(i, i + 500)
    const r = await llamar('product.template', 'search_read',
      [[['default_code', 'in', trozo]]],
      { fields: ['default_code', 'name', 'standard_price'] })
    for (const p of r) yaEstan.set(p.default_code, p)
  }

  const aCrear = []
  const aActualizar = []
  for (const a of articulos) {
    const campos = {
      name: a.nombre,
      default_code: a.codigo,
      purchase_ok: true,
      ...almacenable,
    }
    const idUnidad = a.unidad ? unidadDe.get(normalizar(a.unidad)) : null
    if (idUnidad) { campos.uom_id = idUnidad; campos.uom_po_id = idUnidad }
    const idCat = categoriaDe.get(`${a.rubro}||${a.subrubro}`)
    if (idCat) campos.categ_id = idCat
    if (COSTOS && a.costo != null) campos.standard_price = a.costo

    const existente = yaEstan.get(a.codigo)
    if (!existente) { aCrear.push({ a, campos }); continue }

    // Sólo lo que de verdad cambió: escribir todo en cada corrida ensucia el
    // historial de Odoo y dispara recálculos que no hacen falta.
    const cambios = {}
    if (existente.name !== a.nombre) cambios.name = a.nombre
    if (COSTOS && a.costo != null && Number(existente.standard_price) !== a.costo) {
      cambios.standard_price = a.costo
    }
    if (Object.keys(cambios).length) aActualizar.push({ a, id: existente.id, cambios })
  }

  console.log('\nPlan')
  console.log(`  crear       ${aCrear.length}`)
  console.log(`  actualizar  ${aActualizar.length}`)
  console.log(`  sin cambios ${articulos.length - aCrear.length - aActualizar.length}`)
  for (const { a } of aCrear.slice(0, 5)) console.log(`      + ${a.codigo}  ${a.nombre.slice(0, 55)}`)
  for (const { a, cambios } of aActualizar.slice(0, 5)) {
    console.log(`      ~ ${a.codigo}  ${Object.keys(cambios).join(', ')}`)
  }

  if (!APLICAR) {
    console.log('\n' + '='.repeat(64))
    console.log('Ensayo: no se escribió nada. Para aplicarlo, repetir con --aplicar.')
    console.log('Antes de aplicar, conviene correrlo contra una base de prueba.')
    process.exit(0)
  }

  /* ── Escribir ── */
  let creados = 0
  for (let i = 0; i < aCrear.length; i += LOTE) {
    const lote = aCrear.slice(i, i + LOTE).map((x) => x.campos)
    const ids = await llamar('product.template', 'create', [lote])
    creados += Array.isArray(ids) ? ids.length : 1
    process.stdout.write(`\r  creando... ${creados}/${aCrear.length}`)
  }
  if (aCrear.length) console.log('')

  let actualizados = 0
  for (const { id, cambios } of aActualizar) {
    await llamar('product.template', 'write', [[id], cambios])
    actualizados++
    process.stdout.write(`\r  actualizando... ${actualizados}/${aActualizar.length}`)
  }
  if (aActualizar.length) console.log('')

  console.log(`\n  ${creados} creados, ${actualizados} actualizados`)

  /* ── Stock ── */
  if (STOCK) {
    if (mapa.stock === undefined) {
      console.log('\n--con-stock: el archivo no tiene columna de existencias.')
    } else {
      console.log('\nExistencias')
      console.log('  Esto escribe un ajuste de inventario con fecha de hoy. A partir')
      console.log('  de acá, cualquier diferencia contra el conteo físico queda como')
      console.log('  un faltante de LOG METAL y no como un dato que vino del sistema')
      console.log('  viejo. Es el motivo por el que lo habitual es contar, no migrar.')

      const [almacen] = await llamar('stock.warehouse', 'search_read', [[]],
        { fields: ['lot_stock_id'], limit: 1 })
      if (!almacen) {
        console.log('  ! no hay ningún almacén configurado en Odoo')
      } else {
        const ubicacion = almacen.lot_stock_id[0]
        const conStock = articulos.filter((a) => a.stock != null && a.stock !== 0)
        const porCodigo = new Map()
        for (let i = 0; i < codigos.length; i += 500) {
          const r = await llamar('product.product', 'search_read',
            [[['default_code', 'in', codigos.slice(i, i + 500)]]], { fields: ['default_code'] })
          for (const p of r) porCodigo.set(p.default_code, p.id)
        }

        const quants = []
        for (const a of conStock) {
          const idProd = porCodigo.get(a.codigo)
          if (idProd) {
            quants.push({ product_id: idProd, location_id: ubicacion, inventory_quantity: a.stock })
          }
        }
        console.log(`  ${quants.length} artículos con existencia a cargar`)
        let hechos = 0
        for (let i = 0; i < quants.length; i += LOTE) {
          const ids = await llamar('stock.quant', 'create', [quants.slice(i, i + LOTE)])
          await llamar('stock.quant', 'action_apply_inventory', [Array.isArray(ids) ? ids : [ids]])
          hechos += Array.isArray(ids) ? ids.length : 1
          process.stdout.write(`\r  aplicando... ${hechos}/${quants.length}`)
        }
        if (quants.length) console.log('')
      }
    }
  }

  console.log('\n' + '='.repeat(64))
  console.log('Listo. Comprobalo con la prueba de conexión:')
  console.log('  docker compose exec app node /tmp/probar.mjs')
}

main().catch((e) => {
  console.error(`\nFalló la importación: ${e.message}`)
  console.error('Lo ya escrito queda escrito; el script es idempotente, así que')
  console.error('se puede volver a correr y sigue desde donde quedó.')
  process.exit(1)
})
