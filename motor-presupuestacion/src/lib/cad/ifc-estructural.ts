// El modelo estructural en IFC 2x3, para importar en Tekla Structures.
//
// QUÉ CAMBIA RESPECTO DEL IFC ANTERIOR (ifc.ts). Aquel describía cada barra
// como una caja de 30 × 30 cm con un identificador al azar. En Tekla entraba
// como un volumen que había que redibujar entero, y cada exportación nueva se
// veía como una nave distinta. Éste describe:
//
// - **La sección real**, como perfil paramétrico de IFC (doble T, C, U, L,
//   tubo, barra) con sus medidas en milímetros, y con el nombre de perfil que
//   Tekla busca en su catálogo.
// - **Un identificador que no cambia entre versiones**, derivado del proyecto
//   y de la llave de la pieza (`COL-3-A`). Es lo que permite que Tekla compare
//   la versión 2 contra la 1 y marque qué piezas cambiaron.
// - **De dónde sale cada pieza**: llave, rol, perfil del cotizador, acero,
//   ubicación, y la versión del cálculo con quién la verificó. Se lee en Tekla
//   en las propiedades de la pieza.
//
// Se escribe STEP (ISO-10303-21) a mano, como el anterior: no hay ninguna
// librería de IFC en JavaScript que valga la dependencia para esto.

import { createHash } from 'node:crypto'
import equivalencias from '../../../datos/catalogos/perfiles-tekla.json'
import type { ModeloEstructural, Perfil, Pieza, Vec } from './modelo-estructural'

/* ─── Identificadores ─────────────────────────────────────────── */

const IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'

/**
 * Comprime 128 bits al GUID de 22 caracteres de IFC.
 *
 * El primer carácter lleva sólo 2 bits —va de '0' a '3'— y los otros 21
 * llevan 6 cada uno. El exportador anterior ponía 22 caracteres al azar, que
 * no es un GUID de IFC válido: un primer carácter mayor que '3' representa un
 * número de más de 128 bits.
 */
export function comprimirGuid(bytes: Uint8Array): string {
  if (bytes.length < 16) throw new Error('Un GUID de IFC necesita 16 bytes')
  // Se leen los 128 bits de a trozos, de izquierda a derecha: 2 bits para el
  // primer carácter y 6 para cada uno de los otros 21.
  const bit = (i: number) => (bytes[i >> 3] >> (7 - (i & 7))) & 1
  let s = ''
  let pos = 0
  for (const ancho of [2, ...Array<number>(21).fill(6)]) {
    let v = 0
    for (let k = 0; k < ancho; k++) v = (v << 1) | bit(pos++)
    s += IFC64[v]
  }
  return s
}

/**
 * El GUID de una pieza: siempre el mismo para el mismo proyecto y la misma llave.
 *
 * Se deriva de un hash y no se guarda en ningún lado: no hay tabla que
 * mantener ni que se pueda desincronizar. La semilla es el id del proyecto,
 * no el del cálculo, para que la versión 2 del cálculo dé los mismos GUID que
 * la 1.
 */
export function guidEstable(semilla: string, llave: string): string {
  const hash = createHash('sha256').update(`lgm-cotizador:${semilla}:${llave}`).digest()
  return comprimirGuid(hash.subarray(0, 16))
}

/* ─── Equivalencias con el catálogo de Tekla ──────────────────── */

const TABLA = (equivalencias as { equivalencias?: Record<string, string> }).equivalencias ?? {}

/** El nombre del perfil en el catálogo de Tekla, si se conoce la equivalencia. */
export function nombreTekla(perfil: Perfil, tabla: Record<string, string> = TABLA): string | null {
  return tabla[perfil.nombre] ?? null
}

/* ─── STEP ────────────────────────────────────────────────────── */

function real(v: number): string {
  const x = Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0
  return Number.isInteger(x) ? `${x}.` : `${x}`
}

function texto(v: string): string {
  // STEP escapa la comilla simple duplicándola. Los acentos se codifican con
  // \X2\…\X0\, que es como los espera un lector estricto de ISO-10303-21.
  let s = ''
  for (const ch of (v ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''")) {
    const cp = ch.codePointAt(0)!
    s += cp < 128 ? ch : `\\X2\\${cp.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`
  }
  return `'${s}'`
}

class Step {
  private lineas: string[] = []
  private n = 0
  private cache = new Map<string, string>()

  add(cuerpo: string): string {
    const ref = `#${++this.n}`
    this.lineas.push(`${ref}= ${cuerpo};`)
    return ref
  }

  /** Igual que `add`, pero una entidad idéntica se escribe una sola vez. */
  una(cuerpo: string): string {
    let ref = this.cache.get(cuerpo)
    if (!ref) { ref = this.add(cuerpo); this.cache.set(cuerpo, ref) }
    return ref
  }

  punto(v: Vec): string {
    return this.add(`IFCCARTESIANPOINT((${real(v.x)},${real(v.y)},${real(v.z)}))`)
  }

  dir(v: Vec): string {
    return this.una(`IFCDIRECTION((${real(v.x)},${real(v.y)},${real(v.z)}))`)
  }

  cuerpo(): string {
    return this.lineas.join('\n')
  }
}

/* ─── Geometría ───────────────────────────────────────────────── */

const unitario = (v: Vec): Vec => {
  const l = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / l, y: v.y / l, z: v.z / l }
}
const cruz = (a: Vec, b: Vec): Vec => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})

/**
 * Los ejes locales de una pieza: Z a lo largo, X tal que la altura de la
 * sección (el eje Y del perfil) quede apuntando a `canto`.
 *
 * En IFC el perfil se dibuja en el plano XY local y se extruye en Z; su eje Y
 * es Z × X. Para que ese eje Y sea `canto`, X tiene que ser canto × Z.
 */
function ejesLocales(p: Pieza): { z: Vec; x: Vec } {
  const z = unitario({ x: p.b.x - p.a.x, y: p.b.y - p.a.y, z: p.b.z - p.a.z })
  let x = cruz(p.canto, z)
  if (Math.hypot(x.x, x.y, x.z) < 1e-6) {
    // Canto paralelo a la pieza: no define nada. Se toma cualquier
    // perpendicular, y la sección queda orientada de una manera arbitraria
    // pero válida. No pasa con las piezas que arma el modelo.
    x = cruz(Math.abs(z.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }, z)
  }
  return { z, x: unitario(x) }
}

/* ─── Las secciones ───────────────────────────────────────────── */

function seccionIfc(s: Step, perfil: Perfil, nombre: string, origen2d: string): string {
  const n = texto(nombre)
  const p = perfil
  switch (p.forma) {
    case 'I':
      return s.una(`IFCISHAPEPROFILEDEF(.AREA.,${n},${origen2d},${real(p.anchoMm)},${real(p.alturaMm)},`
        + `${real(p.espesorAlmaMm)},${real(p.espesorAlaMm)},$)`)
    case 'C':
      return s.una(`IFCCSHAPEPROFILEDEF(.AREA.,${n},${origen2d},${real(p.alturaMm)},${real(p.anchoMm)},`
        + `${real(p.espesorAlmaMm)},${real(p.pestanaMm)},$,$)`)
    case 'U':
      return s.una(`IFCUSHAPEPROFILEDEF(.AREA.,${n},${origen2d},${real(p.alturaMm)},${real(p.anchoMm)},`
        + `${real(p.espesorAlmaMm)},${real(p.espesorAlaMm)},$,$,$,$)`)
    case 'L':
      return s.una(`IFCLSHAPEPROFILEDEF(.AREA.,${n},${origen2d},${real(p.alturaMm)},${real(p.anchoMm)},`
        + `${real(p.espesorAlaMm)},$,$,$,$,$)`)
    case 'tubo':
      return s.una(`IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,${n},${origen2d},${real(p.anchoMm)},`
        + `${real(p.alturaMm)},${real(p.espesorAlmaMm)},$,$)`)
    case 'barra':
      return s.una(`IFCCIRCLEPROFILEDEF(.AREA.,${n},${origen2d},${real((p.diametroMm || p.alturaMm) / 2)})`)
  }
}

/* ─── Clases de IFC y nombres de pieza ────────────────────────── */

const CLASE: Record<string, 'IFCCOLUMN' | 'IFCBEAM' | 'IFCMEMBER'> = {
  'Columna de pórtico': 'IFCCOLUMN',
  'Dintel de pórtico': 'IFCBEAM',
  'Correa de cubierta': 'IFCBEAM',
  'Correa de cierre lateral': 'IFCBEAM',
  'Diagonal de cruz de San Andrés': 'IFCMEMBER',
}

/** El nombre de pieza en Tekla, que es el que aparece en los planos. */
const NOMBRE: Record<string, string> = {
  'Columna de pórtico': 'COLUMNA',
  'Dintel de pórtico': 'DINTEL',
  'Correa de cubierta': 'CORREA',
  'Correa de cierre lateral': 'CORREA LATERAL',
  'Diagonal de cruz de San Andrés': 'DIAGONAL',
}

/* ─── El archivo ──────────────────────────────────────────────── */

export interface MetaIfc {
  /** El id del proyecto: es la semilla de todos los GUID. */
  proyectoId: string
  codigo: string
  cliente: string
  calculo: {
    version: number
    estado: string
    verificadoNombre?: string
    verificadoMatricula?: string
    verificadoAt?: string | null
  }
}

export interface ResumenIfc {
  piezas: number
  perfiles: Array<{ nombre: string; tekla: string | null; piezas: number }>
  /** Los perfiles que viajan con nuestro nombre porque falta la equivalencia. */
  sinEquivalencia: string[]
}

export function modeloToIFC(
  modelo: ModeloEstructural,
  meta: MetaIfc,
  opciones: { equivalencias?: Record<string, string>; ahora?: Date } = {},
): { ifc: string; resumen: ResumenIfc } {
  const s = new Step()
  const guid = (llave: string) => guidEstable(meta.proyectoId, llave)
  const tabla = opciones.equivalencias ?? TABLA
  const ahora = opciones.ahora ?? new Date()

  /* ── Encabezado de propietario ── */
  const persona = s.add(`IFCPERSON($,$,${texto('LGM')},$,$,$,$,$)`)
  const org = s.add(`IFCORGANIZATION($,${texto('LGM Cotizador')},$,$,$)`)
  const personaOrg = s.add(`IFCPERSONANDORGANIZATION(${persona},${org},$)`)
  const app = s.add(`IFCAPPLICATION(${org},'2.0',${texto('LGM Cotizador')},'LGM-COT')`)
  const owner = s.add(
    `IFCOWNERHISTORY(${personaOrg},${app},$,.ADDED.,$,$,$,${Math.floor(ahora.getTime() / 1000)})`,
  )

  /* ── Unidades: milímetros, como Tekla y como los perfiles ── */
  const uLargo = s.add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)')
  const uArea = s.add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)')
  const uVol = s.add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)')
  const uAng = s.add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')
  const unidades = s.add(`IFCUNITASSIGNMENT((${uLargo},${uArea},${uVol},${uAng}))`)

  /* ── Contexto ── */
  const origen = s.punto({ x: 0, y: 0, z: 0 })
  const ejeZ = s.dir({ x: 0, y: 0, z: 1 })
  const ejeX = s.dir({ x: 1, y: 0, z: 0 })
  const mundo = s.add(`IFCAXIS2PLACEMENT3D(${origen},${ejeZ},${ejeX})`)
  const ctx = s.add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${mundo},$)`)

  const identidad = s.add(`IFCAXIS2PLACEMENT3D(${origen},$,$)`)
  const lpSitio = s.add(`IFCLOCALPLACEMENT($,${identidad})`)
  const lpEdificio = s.add(`IFCLOCALPLACEMENT(${lpSitio},${identidad})`)
  const lpNivel = s.add(`IFCLOCALPLACEMENT(${lpEdificio},${identidad})`)

  /* ── Jerarquía espacial, con GUID estables también ── */
  const proyecto = s.add(`IFCPROJECT('${guid('#proyecto')}',${owner},${texto(meta.codigo)},`
    + `${texto(`Cálculo v${meta.calculo.version} (${meta.calculo.estado})`)},$,$,$,(${ctx}),${unidades})`)
  const sitio = s.add(`IFCSITE('${guid('#sitio')}',${owner},${texto('Sitio')},$,$,${lpSitio},$,$,.ELEMENT.,$,$,$,$,$)`)
  const edificio = s.add(`IFCBUILDING('${guid('#edificio')}',${owner},${texto(meta.cliente)},$,$,${lpEdificio},$,$,.ELEMENT.,$,$,$)`)
  const nivel = s.add(`IFCBUILDINGSTOREY('${guid('#nivel')}',${owner},${texto('Nivel 0')},$,$,${lpNivel},$,$,.ELEMENT.,0.)`)
  s.add(`IFCRELAGGREGATES('${guid('#rel-proyecto')}',${owner},$,$,${proyecto},(${sitio}))`)
  s.add(`IFCRELAGGREGATES('${guid('#rel-sitio')}',${owner},$,$,${sitio},(${edificio}))`)
  s.add(`IFCRELAGGREGATES('${guid('#rel-edificio')}',${owner},$,$,${edificio},(${nivel}))`)

  /* ── Las piezas ── */
  const origen2d = s.una(`IFCAXIS2PLACEMENT2D(${s.una('IFCCARTESIANPOINT((0.,0.))')},$)`)
  const posSolido = s.una(`IFCAXIS2PLACEMENT3D(${s.una('IFCCARTESIANPOINT((0.,0.,0.))')},$,$)`)

  const elementos: string[] = []
  const porAcero = new Map<string, string[]>()
  const usoPerfil = new Map<string, number>()

  for (const p of modelo.piezas) {
    const equivalente = nombreTekla(p.perfil, tabla)
    usoPerfil.set(p.perfil.nombre, (usoPerfil.get(p.perfil.nombre) ?? 0) + 1)

    const { z, x } = ejesLocales(p)
    const colocacion = s.add(`IFCAXIS2PLACEMENT3D(${s.punto(p.a)},${s.dir(z)},${s.dir(x)})`)
    const lp = s.add(`IFCLOCALPLACEMENT(${lpNivel},${colocacion})`)

    const seccion = seccionIfc(s, p.perfil, equivalente ?? p.perfil.nombre, origen2d)
    const solido = s.add(`IFCEXTRUDEDAREASOLID(${seccion},${posSolido},${ejeZ},${real(p.largoMm)})`)
    const rep = s.add(`IFCSHAPEREPRESENTATION(${ctx},'Body','SweptSolid',(${solido}))`)
    const forma = s.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`)

    const clase = CLASE[p.rol] ?? 'IFCMEMBER'
    const ref = s.add(`${clase}('${guid(p.clave)}',${owner},${texto(NOMBRE[p.rol] ?? p.rol.toUpperCase())},`
      + `${texto(p.ubicacion)},${texto(p.rol)},${lp},${forma},${texto(p.clave)})`)
    elementos.push(ref)

    const lista = porAcero.get(p.acero) ?? []
    lista.push(ref)
    porAcero.set(p.acero, lista)

    // Lo que dice de dónde salió la pieza, en sus propiedades.
    const props = [
      propiedad(s, 'Clave', p.clave),
      propiedad(s, 'Rol', p.rol),
      propiedad(s, 'Subconjunto', p.subconjunto),
      propiedad(s, 'PerfilCotizador', p.perfil.nombre),
      propiedad(s, 'PerfilTekla', equivalente ?? ''),
      propiedad(s, 'Acero', p.acero),
      propiedad(s, 'Ubicacion', p.ubicacion),
    ]
    const pset = s.add(`IFCPROPERTYSET('${guid(`${p.clave}#pset`)}',${owner},'LGM_Pieza',$,(${props.join(',')}))`)
    s.add(`IFCRELDEFINESBYPROPERTIES('${guid(`${p.clave}#relpset`)}',${owner},$,$,(${ref}),${pset})`)
  }

  /* ── El cálculo del que sale todo, una vez para todas las piezas ── */
  const c = meta.calculo
  const propsCalculo = [
    propiedad(s, 'Proyecto', meta.codigo),
    propiedad(s, 'VersionCalculo', String(c.version)),
    propiedad(s, 'Estado', c.estado),
    propiedad(s, 'VerificadoPor', c.verificadoNombre ?? ''),
    propiedad(s, 'Matricula', c.verificadoMatricula ?? ''),
    propiedad(s, 'VerificadoEl', c.verificadoAt ?? ''),
  ]
  if (elementos.length) {
    const psetCalc = s.add(`IFCPROPERTYSET('${guid(`#calculo-v${c.version}`)}',${owner},'LGM_Calculo',$,(${propsCalculo.join(',')}))`)
    s.add(`IFCRELDEFINESBYPROPERTIES('${guid(`#relcalculo-v${c.version}`)}',${owner},$,$,(${elementos.join(',')}),${psetCalc})`)
  }

  /* ── Materiales ── */
  for (const [acero, refs] of porAcero) {
    const material = s.add(`IFCMATERIAL(${texto(acero)})`)
    s.add(`IFCRELASSOCIATESMATERIAL('${guid(`#material-${acero}`)}',${owner},$,$,(${refs.join(',')}),${material})`)
  }

  if (elementos.length) {
    s.add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid('#contenido')}',${owner},$,$,(${elementos.join(',')}),${nivel})`)
  }

  const perfiles = [...usoPerfil].map(([nombre, piezas]) => ({
    nombre, piezas, tekla: tabla[nombre] ?? null,
  }))

  return {
    ifc: ensamblar(s.cuerpo(), meta, ahora),
    resumen: {
      piezas: modelo.piezas.length,
      perfiles,
      sinEquivalencia: perfiles.filter((p) => !p.tekla).map((p) => p.nombre),
    },
  }
}

function propiedad(s: Step, nombre: string, valor: string): string {
  return s.add(`IFCPROPERTYSINGLEVALUE(${texto(nombre)},$,IFCLABEL(${texto(valor)}),$)`)
}

function ensamblar(datos: string, meta: MetaIfc, ahora: Date): string {
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');",
    `FILE_NAME(${texto(`${meta.codigo}-calculo-v${meta.calculo.version}.ifc`)},'${ahora.toISOString().slice(0, 19)}',(''),(''),'LGM Cotizador','LGM Cotizador','');`,
    "FILE_SCHEMA(('IFC2X3'));",
    'ENDSEC;',
    'DATA;',
    datos,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n')
}
