// Prueba de conexión contra el Odoo real.
//
//   npm run odoo-probar
//
// ES EL PRIMER COMANDO QUE HAY QUE CORRER el día que el ERP esté levantado,
// antes de enganchar ninguna pantalla. El cliente de la integración está
// probado contra un Odoo simulado: eso cubre el comportamiento del código
// nuestro —que autentique, que reconozca los errores, que no reintente una
// escritura— pero no puede probar que el contrato sea el correcto, porque el
// simulado lo escribí yo. Esto sí.
//
// Va de menor a mayor: primero llegar al servidor, después autenticar,
// después permisos, y recién al final leer datos. Si falla, falla en el
// escalón más bajo posible, que es donde está el problema.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { OdooError, odooDesdeEnv } from '@/lib/odoo/cliente'
import { conciliar, maestroDeArticulos } from '@/lib/odoo/catalogo'
import { MAPA, modelosUsados } from '@/lib/odoo/mapeo'

const OK = '  ✓'
const MAL = '  ✗'
const AVISO = '  !'

let fallos = 0
let avisos = 0

function ok(texto: string) { console.log(`${OK} ${texto}`) }
function mal(texto: string) { fallos++; console.log(`${MAL} ${texto}`) }
function aviso(texto: string) { avisos++; console.log(`${AVISO} ${texto}`) }
function titulo(texto: string) { console.log(`\n${texto}`) }

function explicar(e: unknown): string {
  if (e instanceof OdooError) {
    return e.tipo ? `${e.message} [${e.tipo}]` : e.message
  }
  return e instanceof Error ? e.message : String(e)
}

/** Los perfiles del catálogo propio, para cruzarlos contra el maestro. */
function perfilesDelCatalogo(): string[] {
  try {
    const ruta = resolve(process.cwd(), 'datos/catalogos/secciones-acero.json')
    const { secciones } = JSON.parse(readFileSync(ruta, 'utf8')) as {
      secciones: Array<{ nombre: string; familia: string }>
    }
    // Las familias que efectivamente aparecen en un despiece: no tiene sentido
    // pedirle al maestro que tenga los 566 perfiles del catálogo entero.
    const deObra = /^(Perfil W|Perfil C|IPN|IPE|IPB|IPBl|UPN|Ángulo)/
    return [...new Set(secciones.filter((s) => deObra.test(s.familia)).map((s) => s.nombre))]
  } catch {
    return []
  }
}

async function main() {
  console.log('Prueba de conexión con Odoo\n' + '='.repeat(60))

  const odoo = odooDesdeEnv()
  if (!odoo) {
    console.log(
      '\nOdoo no está configurado. Faltan variables en el .env:\n'
      + '  ODOO_URL=http://odoo:8069\n'
      + '  ODOO_DB=logmetal\n'
      + '  ODOO_USUARIO=integracion\n'
      + '  ODOO_API_KEY=...\n\n'
      + 'La clave se saca de Odoo: Preferencias del usuario → Seguridad de la\n'
      + 'cuenta → Claves de API. Conviene un usuario de servicio con permisos\n'
      + 'acotados y no el admin.',
    )
    process.exit(1)
  }

  console.log(`URL      : ${process.env.ODOO_URL}`)
  console.log(`Base     : ${process.env.ODOO_DB}`)
  console.log(`Usuario  : ${process.env.ODOO_USUARIO}`)

  /* ── 1. Llegar ── */
  titulo('1. ¿Se llega al servidor?')
  let serie = ''
  try {
    const v = await odoo.version()
    serie = v.server_serie ?? v.server_version
    ok(`Odoo ${v.server_version}`)
    if (/^(1[0-7])\./.test(serie)) {
      aviso(`la versión ${serie} es vieja; este cliente se probó pensando en 18 y 19`)
    }
  } catch (e) {
    mal(explicar(e))
    console.log(
      '\n  Si dice que no se pudo llegar: el cotizador y el ERP tienen que estar\n'
      + '  en la red de Docker compartida. Revisá que exista:\n'
      + '      docker network create logmetal\n'
      + '  y que los dos compose la declaren.',
    )
    process.exit(1)
  }

  /* ── 2. Autenticar ── */
  titulo('2. ¿Las credenciales sirven?')
  let uid = 0
  try {
    uid = await odoo.autenticar()
    ok(`autenticado, usuario interno ${uid}`)
  } catch (e) {
    mal(explicar(e))
    process.exit(1)
  }

  try {
    const [yo] = await odoo.buscarLeer<{ name: string; login: string }>(
      'res.users', [['id', '=', uid]], ['name', 'login'], { limit: 1 },
    )
    if (yo) {
      ok(`es "${yo.name}" (${yo.login})`)
      if (yo.login === 'admin') {
        aviso('está usando el admin: conviene un usuario de servicio con permisos acotados')
      }
    }
  } catch (e) {
    aviso(`no se pudo leer el propio usuario: ${explicar(e)}`)
  }

  /* ── 3. Permisos ── */
  titulo('3. ¿Tiene permiso sobre los modelos que la integración usa?')
  const modelos = modelosUsados()
  const sinLectura: string[] = []
  for (const modelo of modelos) {
    try {
      // Contando registros, y no con `check_access_rights`: ese método cambió
      // de nombre entre versiones de Odoo —en 19 ya no está—, así que
      // preguntar por los permisos con él devuelve un error que parece de
      // permisos y no lo es. Contar prueba lo mismo, leyendo de verdad, y
      // funciona en todas las versiones.
      const n = await odoo.llamar<number>(modelo, 'search_count', [[]])
      ok(`${modelo}: lectura (${n} registros)`)
    } catch (e) {
      // Un modelo que no existe suele ser una aplicación de Odoo sin instalar.
      sinLectura.push(modelo)
      mal(`${modelo}: ${explicar(e)}`)
    }
  }
  if (sinLectura.length) {
    console.log(
      `\n  Faltan ${sinLectura.length}. Suele ser una de dos cosas:\n`
      + '  — la aplicación de Odoo no está instalada (Fabricación, Compras, Inventario), o\n'
      + '  — el usuario de servicio no tiene el grupo correspondiente.',
    )
  }

  /* ── 4. Datos ── */
  titulo('4. ¿Hay maestro de artículos?')
  let maestro: Awaited<ReturnType<typeof maestroDeArticulos>> = []
  try {
    const inicio = Date.now()
    maestro = await maestroDeArticulos(odoo)
    const seg = ((Date.now() - inicio) / 1000).toFixed(1)
    if (maestro.length === 0) {
      aviso('el maestro está vacío: todavía no se migraron los artículos')
    } else {
      ok(`${maestro.length} artículos almacenables, leídos en ${seg} s`)
      const conStock = maestro.filter((p) => (p.qty_available ?? 0) > 0).length
      ok(`${conStock} con existencia`)
      const reservado = maestro.filter((p) => (p.free_qty ?? 0) < (p.qty_available ?? 0)).length
      if (reservado) ok(`${reservado} con parte del stock ya reservado para otras órdenes`)
    }
  } catch (e) {
    mal(explicar(e))
  }

  /* ── 5. El cruce que importa ── */
  if (maestro.length) {
    titulo('5. ¿Los perfiles que el cálculo elige están en el maestro?')
    const perfiles = perfilesDelCatalogo()
    if (!perfiles.length) {
      aviso('no se pudo leer datos/catalogos/secciones-acero.json; se omite el cruce')
    } else {
      const r = conciliar(perfiles, maestro)
      const total = perfiles.length
      const pct = (n: number) => `${((n / total) * 100).toFixed(0)}%`
      ok(`${r.coincidencias.length} de ${total} (${pct(r.coincidencias.length)}) encontrados`)
      if (r.ambiguos.length) {
        aviso(`${r.ambiguos.length} con más de un candidato en el maestro:`)
        for (const a of r.ambiguos.slice(0, 5)) {
          console.log(`      ${a.nuestro} → ${a.candidatos.map((c) => c.default_code || c.name).join(', ')}`)
        }
      }
      if (r.faltantes.length) {
        aviso(`${r.faltantes.length} (${pct(r.faltantes.length)}) sin correspondencia`)
        console.log(`      ${r.faltantes.slice(0, 8).join(', ')}${r.faltantes.length > 8 ? ', ...' : ''}`)
        console.log(
          '\n      Esto NO es necesariamente un error: el catálogo tiene 566 secciones\n'
          + '      y ninguna empresa compra todas. Lo que importa es que estén las que\n'
          + '      el cálculo elige de verdad para las naves que se cotizan.',
        )
      }
    }
  }

  /* ── Resumen ── */
  console.log('\n' + '='.repeat(60))
  console.log(`Modelos del mapa de objetos: ${MAPA.length} conceptos, ${modelos.length} modelos de Odoo`)
  if (fallos === 0 && avisos === 0) {
    console.log('Todo en orden: la integración puede empezar a leer.')
  } else {
    console.log(`${fallos} problema(s), ${avisos} aviso(s).`)
    console.log('Los avisos no frenan nada; los problemas sí.')
  }
  process.exit(fallos ? 1 : 0)
}

main().catch((e) => {
  console.error('\nFalló la prueba:', explicar(e))
  process.exit(1)
})
