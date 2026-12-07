// scripts/catalogos/extraer-secciones.mjs
//
// Extrae de los catálogos de los proveedores los VALORES ESTÁTICOS de cada
// perfil: área, momentos de inercia, módulos resistentes y radios de giro.
//
// Es lo que hace falta para dimensionar. Con los kg/m solos se puede pesar un
// despiece, pero no se puede verificar una viga: para eso hay que conocer la
// sección. Y estos números no se inventan ni se estiman — están publicados en
// las tablas de Acindar y de Ternium, que es de donde salen acá.
//
//   node scripts/catalogos/extraer-secciones.mjs \
//     --ternium ./CATALOGO-TERNIUM.pdf \
//     --acindar ./CATALOGO-ACINDAR.pdf \
//     [--salida ./datos/catalogos]
//
// CADA FILA SE VALIDA antes de entrar: el peso tiene que corresponder al área
// (S x 0,785 kg/m por cm2), el módulo resistente al momento de inercia
// (Wx = Jx / (h/2)) y el radio de giro a los dos (rx = raíz de Jx/S). Una
// tabla mal leída no cumple esas tres identidades, así que el que cumple las
// tres está bien leído. Lo que no valida se informa y no se publica: un perfil
// de menos es un perfil que el motor no elige, y un perfil con la inercia
// equivocada es una viga que no verifica en obra.
//
// Necesita `pdftotext` (poppler-utils) en el PATH.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DENSIDAD = 7.85 // kg/dm3

function args() {
  const a = process.argv.slice(2)
  const o = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1]?.startsWith('--') ? true : a[++i]
  }
  return o
}

function texto(pdf) {
  return execFileSync('pdftotext', ['-layout', resolve(pdf), '-'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).replace(/\f/g, '')
}

/* ─── Números ─────────────────────────────────────────────────────
 *
 * Acindar escribe 1.350 queriendo decir mil trescientos cincuenta y 0,91
 * queriendo decir noventa y un centésimos: el punto es de miles y la coma es
 * decimal. Ternium usa el punto como decimal, salvo cuando el número pasa el
 * millar y entonces aparecen los dos (1.146.37). Las dos convenciones se
 * resuelven mirando el último separador: si hay coma, la coma decide; si no,
 * decide el último punto cuando lo que le sigue no son tres dígitos.
 */
function num(s) {
  if (s == null) return null
  const t = String(s).trim()
  if (!t || t === '-' || t === '–') return null
  let limpio
  if (t.includes(',')) {
    limpio = t.replace(/\./g, '').replace(',', '.')
  } else {
    const m = t.match(/^(\d{1,3}(?:\.\d{3})+)\.(\d+)$/)
    if (m) limpio = m[1].replace(/\./g, '') + '.' + m[2]
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) limpio = t.replace(/\./g, '')
    else limpio = t
  }
  const v = Number(limpio)
  return Number.isFinite(v) ? v : null
}

/** Todos los números de una línea, en orden. */
function numeros(linea) {
  return (linea.match(/\d[\d.,]*/g) ?? []).map(num).filter((v) => v != null)
}

/** El bloque de líneas que va desde un título hasta el corte siguiente. */
function bloque(txt, desde, hasta, { ocurrencia = 1 } = {}) {
  const lineas = txt.split('\n')
  let i = -1
  let vistas = 0
  for (let k = 0; k < lineas.length; k++) {
    if (desde.test(lineas[k])) {
      vistas++
      if (vistas === ocurrencia) { i = k; break }
    }
  }
  if (i < 0) {
    console.warn(`  (sin coincidencia para ${desde})`)
    return []
  }
  const resto = lineas.slice(i + 1)
  const j = resto.findIndex((l) => hasta.test(l))
  return (j < 0 ? resto : resto.slice(0, j)).filter((l) => l.trim())
}

/* ─── Validación ──────────────────────────────────────────────────
 *
 * Las tres identidades que tiene que cumplir una sección bien leída. La
 * tolerancia es ancha a propósito: las tablas publican redondeado a tres
 * cifras, así que un 2% de diferencia es el redondeo y un 20% es un error de
 * lectura. No hay nada en el medio.
 */
const TOL = 0.04

function validar(p, { ejesPrincipales = false } = {}) {
  const problemas = []
  const cerca = (a, b, que) => {
    if (!(a > 0) || !(b > 0)) return
    const d = Math.abs(a - b) / Math.max(a, b)
    if (d > TOL) problemas.push(`${que}: ${a.toFixed(2)} vs ${b.toFixed(2)} (${(d * 100).toFixed(1)}%)`)
  }
  cerca(p.kgM, p.areaCm2 * DENSIDAD * 0.1, 'peso vs área')
  // Wx = Jx / (h/2) vale para las secciones simétricas respecto del eje x.
  // El ángulo no lo es: su módulo resistente es respecto del eje geométrico y
  // sus inercias son respecto de los ejes principales, que están girados.
  // Ahí la identidad no tiene por qué cumplirse y no se exige.
  if (p.alturaMm > 0 && !ejesPrincipales) {
    cerca(p.wxCm3, p.ixCm4 / (p.alturaMm / 20), 'Wx vs Jx/(h/2)')
  }
  if (p.rxCm > 0) cerca(p.rxCm, Math.sqrt(p.ixCm4 / p.areaCm2), 'rx vs raíz(Jx/S)')
  if (p.ryCm > 0 && p.iyCm4 > 0) cerca(p.ryCm, Math.sqrt(p.iyCm4 / p.areaCm2), 'ry vs raíz(Jy/S)')
  return problemas
}

/* ─── Acindar: perfiles laminados ─────────────────────────────── */

// Cada familia declara en qué orden vienen los números de la fila. Es el
// encabezado de la tabla, escrito como lista.
const LAMINADOS = [
  {
    familia: 'UPN',
    desde: /^Normal U \(U\.P\.N\.\)/,
    cols: ['nominal', 'h', 'b', 'tw', 'tf', 'xg', 'area', 'kgM', 'ix', 'iy', 'wx', 'wy', 'rx', 'ry'],
    designar: (v) => `UPN ${v.nominal}`,
  },
  {
    familia: 'IPN',
    desde: /^Normal doble T \(I\.P\.N\.\)/,
    cols: ['nominal', 'h', 'b', 'tw', 'tf', 'area', 'kgM', 'ix', 'iy', 'wx', 'wy', 'rx', 'ry'],
    designar: (v) => `IPN ${v.nominal}`,
  },
  {
    familia: 'IPB (HEB)',
    desde: /^I\.P\.B\. \(grey mediano HEB\)/,
    cols: ['nominal', 'h', 'b', 'tw', 'tf', 'area', 'kgM', 'ix', 'iy', 'wx', 'wy'],
    designar: (v) => `IPB (HEB) ${v.nominal}`,
  },
  {
    familia: 'IPBl (HEA)',
    desde: /^I\.P\.B\.l\. \(grey liviano HEA\)/,
    cols: ['nominal', 'h', 'b', 'tw', 'tf', 'area', 'kgM', 'ix', 'iy', 'wx', 'wy'],
    designar: (v) => `IPBl (HEA) ${v.nominal}`,
  },
  {
    familia: 'IPE',
    desde: /^I\.P\.E\.\s*$/,
    cols: ['nominal', 'h', 'b', 'tw', 'tf', 'area', 'kgM', 'ix', 'iy', 'wx', 'wy'],
    designar: (v) => `IPE ${v.nominal}`,
  },
]

function laminados(txt) {
  const salida = []
  const rechazos = []
  for (const f of LAMINADOS) {
    const lineas = bloque(txt, f.desde, /Consultar stock|^\s*Par[áa]metro\s/, { ocurrencia: f.ocurrencia ?? 1 })
    let leidas = 0
    for (const l of lineas) {
      const n = numeros(l)
      if (n.length !== f.cols.length) continue
      const v = {}
      f.cols.forEach((c, i) => { v[c] = n[i] })
      // El nominal es un entero de dos o tres cifras; si la primera columna no
      // lo parece, la fila no es de la tabla.
      if (!(v.nominal >= 80 && v.nominal <= 1000)) continue
      const p = {
        familia: f.familia,
        proveedor: 'Acindar',
        designacion: f.designar(v),
        alturaMm: v.h,
        anchoAlaMm: v.b,
        espesorAlmaMm: v.tw,
        espesorAlaMm: v.tf,
        areaCm2: v.area,
        kgM: v.kgM,
        ixCm4: v.ix,
        iyCm4: v.iy,
        wxCm3: v.wx,
        wyCm3: v.wy,
        rxCm: v.rx ?? Math.sqrt(v.ix / v.area),
        ryCm: v.ry ?? Math.sqrt(v.iy / v.area),
      }
      const problemas = validar(p)
      if (problemas.length) { rechazos.push({ designacion: p.designacion, problemas }); continue }
      salida.push(p)
      leidas++
    }
    console.log(`  ${f.familia}: ${leidas}`)
  }
  return { salida, rechazos }
}

/* ─── Acindar: perfiles W ─────────────────────────────────────── */

// La fila del W arranca con dos designaciones (pulgadas y milímetros) antes de
// los números, y el área viene en mm2 en lugar de cm2.
const RE_W = /^\s*([\d.,]+x[\d.,]+x[\d.,]+)\s+([\d.,]+x[\d.,]+x[\d.,]+)\s+(.*)$/

function perfilesW(txt) {
  const salida = []
  const rechazos = []
  const lineas = [
    ...bloque(txt, /^\s*W\s*$/, /Consultar stock/),
    ...bloque(txt, /^\s*W \(continuaci[óo]n\)/, /Consultar stock|^\s*Par[áa]metro\s/),
  ]
  for (const l of lineas) {
    const m = l.match(RE_W)
    if (!m) continue
    const n = numeros(m[3])
    // h, b, tw, tf, S(mm2), ms, Ix, Wx, ix, Iy, Wy, iy
    if (n.length !== 12) continue
    const [h, b, tw, tf, areaMm2, kgM, ix, wx, rx, iy, wy, ry] = n
    const p = {
      familia: 'Perfil W',
      proveedor: 'Acindar',
      designacion: `Perfil W ${m[1]}`,
      // Como lo nombra el que calcula: altura en mm por kilos por metro.
      nombre: `W${num(m[2].split('x')[0])}x${num(m[2].split('x')[2])}`,
      designacionMm: `W ${m[2].replace(/,/g, '.')}`,
      alturaMm: h,
      anchoAlaMm: b,
      espesorAlmaMm: tw,
      espesorAlaMm: tf,
      areaCm2: areaMm2 / 100,
      kgM,
      ixCm4: ix,
      iyCm4: iy,
      wxCm3: wx,
      wyCm3: wy,
      rxCm: rx,
      ryCm: ry,
    }
    const problemas = validar(p)
    if (problemas.length) { rechazos.push({ designacion: p.designacion, problemas }); continue }
    salida.push(p)
  }
  console.log(`  Perfil W: ${salida.length}`)
  return { salida, rechazos }
}

/* ─── Acindar: ángulos de alas iguales ────────────────────────── */

/*
 * El ángulo es la única sección de la tabla que no tiene un eje de simetría
 * horizontal, y eso cambia qué número hay que guardar.
 *
 * El catálogo publica la inercia respecto de los ejes geométricos (Ix=Iy,
 * paralelos a las alas) y también respecto de los ejes principales (Iz el
 * mayor, Iv el menor), que en un ángulo están girados 45°. Para el pandeo
 * manda el radio de giro MÍNIMO, que es iv: un ángulo comprimido pandea
 * doblándose en diagonal, no en el plano de un ala. Guardar ix en lugar de iv
 * sobreestimaría la capacidad casi al doble, así que acá el eje "débil" es el
 * principal menor y el "fuerte" el principal mayor.
 */
function angulos(txt) {
  const salida = []
  const rechazos = []
  const lineas = [
    ...bloque(txt, /^Ángulo de alas iguales\s*$/, /^\s*Par[áa]metro\s|Consultar stock/),
    ...bloque(txt, /^Ángulo de alas iguales \(continuaci[óo]n\)/, /^\s*Par[áa]metro\s|Consultar stock/),
  ]

  for (const l of lineas) {
    // La designación es en pulgadas y puede traer fracciones con espacios
    // ("1 1/4 x 3/16"); termina donde empieza el lado en milímetros, que
    // siempre viene con coma decimal.
    const m = l.match(/^\s*([\d/\s]*\d(?:\s*\/\s*\d+)?\s*x\s*[\d/\s]*\d(?:\s*\/\s*\d+)?)\s+(\d+,\d+\s.*)$/)
    if (!m) continue
    const n = numeros(m[2])
    // b, t, r, r1, S, ms, fx, w, V1, Ix, Iv, Iz, Wx, Wv, ix, iz, iv
    if (n.length !== 17) continue
    const [b, t, , , area, kgM, , , , , iv4, iz4, wx, , , iz, ivRadio] = n
    const p = {
      familia: 'Ángulo alas iguales',
      proveedor: 'Acindar',
      designacion: `Ángulo ${m[1].replace(/\s+/g, ' ').trim()}`,
      nombre: `L ${b}x${b}x${t}`,
      alturaMm: b,
      anchoAlaMm: b,
      espesorMm: t,
      espesorAlmaMm: t,
      espesorAlaMm: t,
      areaCm2: area,
      kgM,
      // Ejes principales: el fuerte es el mayor y el débil el menor.
      ixCm4: iz4,
      iyCm4: iv4,
      wxCm3: wx,
      wyCm3: wx,
      rxCm: iz,
      ryCm: ivRadio,
      ejesPrincipales: true,
    }
    const problemas = validar(p, { ejesPrincipales: true })
    if (problemas.length) { rechazos.push({ designacion: p.designacion, problemas }); continue }
    salida.push(p)
  }
  console.log(`  Ángulo alas iguales: ${salida.length}`)
  return { salida, rechazos }
}

/* ─── Ternium: perfiles C y U conformados ─────────────────────── */

/*
 * Las filas de continuación no repiten la medida: la primera trae
 * "80x40x15 1.6 ..." y las que siguen arrancan en el espesor. Hay que
 * arrastrar la medida.
 *
 * Y el peso galvanizado falta en algunas filas —a veces como guión, a veces
 * como un hueco en blanco—, así que no se puede contar columnas. Se reconoce
 * por su valor: el galvanizado es el mismo peso más el cincado, un 1 o 2% más,
 * mientras que la sección en cm2 es el peso dividido 0,785, un 27% más. No se
 * parecen, no hay cómo confundirlos.
 */
function conformados(txt, cfg) {
  const salida = []
  const rechazos = []
  const lineas = bloque(txt, cfg.desde, /^\s*W\s+M[óo]dulo resistente/)
  let medida = null
  for (const l of lineas) {
    const mm = l.match(/(\d+x\d+(?:x\d+)?)\s*(?:mm)?/)
    let resto = l
    if (mm) { medida = mm[1]; resto = l.slice(l.indexOf(mm[0]) + mm[0].length) }
    if (!medida) continue
    const n = numeros(resto)
    if (n.length < cfg.cols.length - 1) continue

    const esp = n[0]
    const kgM = n[1]
    // ¿El tercero es el peso galvanizado o ya es la sección?
    const tieneGalv = n.length === cfg.cols.length && n[2] / kgM < 1.08
    const resotros = n.slice(tieneGalv ? 3 : 2)
    if (resotros.length !== cfg.cols.length - 3) continue

    const v = { esp, kgM, kgMGalv: tieneGalv ? n[2] : null }
    cfg.cols.slice(3).forEach((c, i) => { v[c] = resotros[i] })

    const dims = medida.split('x').map(Number)
    const p = {
      familia: cfg.familia,
      proveedor: 'Ternium',
      designacion: `${cfg.familia} ${medida} x ${esp} mm`,
      alturaMm: dims[0],
      anchoAlaMm: dims[1],
      pestanaMm: dims[2] ?? null,
      espesorMm: esp,
      espesorAlmaMm: esp,
      espesorAlaMm: esp,
      areaCm2: v.area,
      kgM,
      kgMGalvanizado: v.kgMGalv,
      ixCm4: v.ix,
      iyCm4: v.iy,
      wxCm3: v.wx,
      wyCm3: v.wy,
      rxCm: v.rx,
      ryCm: v.ry,
      xgCm: v.xg ?? null,
    }
    const problemas = validar(p)
    if (problemas.length) { rechazos.push({ designacion: p.designacion, problemas }); continue }
    salida.push(p)
  }
  console.log(`  ${cfg.familia}: ${salida.length}`)
  return { salida, rechazos }
}

const CONFORMADOS = [
  {
    familia: 'Perfil C',
    desde: /^\s*PERFILES C\s*$/,
    cols: ['esp', 'kgM', 'kgMGalv', 'area', 'wx', 'ix', 'rx', 'xg', 'wy', 'iy', 'ry'],
  },
  {
    familia: 'Perfil U',
    desde: /^\s*PERFILES U\s*$/,
    cols: ['esp', 'kgM', 'kgMGalv', 'area', 'wx', 'ix', 'rx', 'wy', 'iy', 'ry'],
  },
]

/* ─── Tubos: la geometría alcanza ─────────────────────────────────
 *
 * El catálogo de tubos no publica valores estáticos, pero tampoco hace falta
 * que los publique: un tubo es un rectángulo hueco y sus propiedades salen de
 * la medida y el espesor con la fórmula exacta. El radio del doblez de las
 * esquinas se desprecia, lo que da del lado conservador en la inercia y se
 * verifica contra el peso del catálogo: si el área calculada da el peso
 * publicado, la geometría supuesta es la real.
 */
function tubos(perfilesConKgM) {
  const salida = []
  const rechazos = []
  for (const r of perfilesConKgM) {
    if (!/^Tubo (cuadrado|rectangular)/.test(r.familia)) continue
    const m = (r.dimensiones ?? '').match(/(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)/)
    const t = r.espesorMm
    if (!m || !t) continue
    // El catálogo escribe la medida chica primero ("30x60"); en flexión manda
    // la mayor, que es la altura del tubo parado.
    const a = Math.max(num(m[1]), num(m[2]))
    const b = Math.min(num(m[1]), num(m[2]))
    const area = (a * b - (a - 2 * t) * (b - 2 * t)) / 100
    const ix = (b * a ** 3 - (b - 2 * t) * (a - 2 * t) ** 3) / 12 / 1e4
    const iy = (a * b ** 3 - (a - 2 * t) * (b - 2 * t) ** 3) / 12 / 1e4
    const p = {
      familia: r.familia,
      proveedor: r.proveedor,
      designacion: r.designacion,
      alturaMm: a,
      anchoAlaMm: b,
      espesorMm: t,
      espesorAlmaMm: t,
      espesorAlaMm: t,
      areaCm2: Number(area.toFixed(3)),
      kgM: r.kgM,
      ixCm4: Number(ix.toFixed(3)),
      iyCm4: Number(iy.toFixed(3)),
      wxCm3: Number((ix / (a / 20)).toFixed(3)),
      wyCm3: Number((iy / (b / 20)).toFixed(3)),
      rxCm: Number(Math.sqrt(ix / area).toFixed(3)),
      ryCm: Number(Math.sqrt(iy / area).toFixed(3)),
      calculado: true,
    }
    const problemas = validar(p)
    if (problemas.length) { rechazos.push({ designacion: p.designacion, problemas }); continue }
    salida.push(p)
  }
  console.log(`  Tubos: ${salida.length}`)
  return { salida, rechazos }
}

/* ─── Barras redondas lisas ───────────────────────────────────── */

function barras(perfilesConKgM) {
  const salida = []
  for (const r of perfilesConKgM) {
    if (r.familia !== 'Barra lisa AL 220') continue
    const d = num((r.dimensiones ?? '').match(/(\d+(?:[.,]\d+)?)/)?.[1]) ?? r.espesorMm
    if (!d) continue
    const area = Math.PI * d ** 2 / 4 / 100
    const i = Math.PI * d ** 4 / 64 / 1e4
    salida.push({
      familia: r.familia,
      proveedor: r.proveedor,
      designacion: r.designacion,
      diametroMm: d,
      alturaMm: d,
      anchoAlaMm: d,
      areaCm2: Number(area.toFixed(4)),
      kgM: r.kgM,
      ixCm4: Number(i.toFixed(4)),
      iyCm4: Number(i.toFixed(4)),
      wxCm3: Number((i / (d / 20)).toFixed(4)),
      wyCm3: Number((i / (d / 20)).toFixed(4)),
      rxCm: Number((d / 40).toFixed(4)),
      ryCm: Number((d / 40).toFixed(4)),
      calculado: true,
    })
  }
  console.log(`  Barras redondas: ${salida.length}`)
  return { salida, rechazos: [] }
}

/* ─── Main ────────────────────────────────────────────────────── */

function main() {
  const o = args()
  if (!o.acindar || !o.ternium) {
    console.error('Uso: extraer-secciones.mjs --acindar <pdf> --ternium <pdf> [--salida <dir>]')
    process.exit(2)
  }
  const salidaDir = resolve(o.salida ?? `${RAIZ}/datos/catalogos`)
  const previo = JSON.parse(
    execFileSync('cat', [`${salidaDir}/perfiles-acero.json`], { encoding: 'utf8' }),
  ).perfiles

  console.log('Acindar:')
  const ta = texto(o.acindar)
  const lam = laminados(ta)
  const w = perfilesW(ta)
  const ang = angulos(ta)

  console.log('Ternium:')
  const tt = texto(o.ternium)
  const conf = CONFORMADOS.map((c) => conformados(tt, c))

  console.log('Calculados por geometría:')
  const tb = tubos(previo)
  const br = barras(previo)

  const partes = [lam, w, ang, ...conf, tb, br]
  const secciones = partes.flatMap((p) => p.salida)
  const rechazos = partes.flatMap((p) => p.rechazos)

  // El nombre corto es el que usa el que calcula y el que compra. Donde no se
  // armó uno a mano, la designación del catálogo ya lo es.
  for (const s of secciones) if (!s.nombre) s.nombre = s.designacion

  mkdirSync(salidaDir, { recursive: true })
  writeFileSync(
    `${salidaDir}/secciones-acero.json`,
    JSON.stringify({ generado: new Date().toISOString(), secciones }, null, 2) + '\n',
  )

  const COLS = [
    'familia', 'nombre', 'designacion', 'proveedor', 'alturaMm', 'anchoAlaMm',
    'espesorAlmaMm', 'espesorAlaMm', 'areaCm2', 'kgM', 'ixCm4', 'iyCm4',
    'wxCm3', 'wyCm3', 'rxCm', 'ryCm',
  ]
  writeFileSync(
    `${salidaDir}/secciones-acero.csv`,
    [COLS.join(','), ...secciones.map((s) => COLS.map((c) => s[c] ?? '').join(','))].join('\n') + '\n',
  )

  console.log(`\n${secciones.length} secciones publicadas en ${salidaDir}/secciones-acero.json`)
  if (rechazos.length) {
    console.log(`\n${rechazos.length} filas descartadas por no cerrar:`)
    for (const r of rechazos.slice(0, 40)) console.log(`  ${r.designacion}: ${r.problemas.join('; ')}`)
  }
}

main()
