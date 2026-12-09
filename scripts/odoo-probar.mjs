// Prueba de conexión con Odoo, sin instalar nada.
//
//   docker compose cp scripts/odoo-probar.mjs app:/tmp/probar.mjs
//   docker compose exec app node /tmp/probar.mjs
//
// POR QUÉ EXISTE ESTA VERSIÓN ADEMÁS DE LA OTRA. La prueba de verdad vive en
// motor-presupuestacion/scripts/odoo-probar.ts y usa el cliente real: esa es
// la que hay que correr en desarrollo, porque prueba el código que después
// va a producción. Pero necesita tsx y las dependencias instaladas, y en un
// servidor eso puede ser media hora de pelea con la versión de Node y el
// registro de npm. Esta no depende de nada: es Node pelado contra la misma
// API, y corre dentro del contenedor del cotizador, que ya está en la red
// compartida y ya tiene las variables cargadas.
//
// Lo que prueba es la instalación, no el código nuestro. Si esto pasa y el
// cotizador igual falla, el problema está en nuestro cliente. Si esto falla,
// el problema está afuera y no tiene sentido mirar el código.
//
// Va de menor a mayor: llegar, autenticar, permisos, datos. Si algo se rompe,
// se rompe en el escalón más bajo posible, que es donde está la causa.

const URL_ODOO = (process.env.ODOO_URL || '').replace(/\/+$/, '')
const BASE = process.env.ODOO_DB || ''
const USUARIO = process.env.ODOO_USUARIO || ''
const CLAVE = process.env.ODOO_API_KEY || ''
const TIEMPO = Number(process.env.ODOO_TIMEOUT_MS || 30000)

let fallos = 0
let avisos = 0
const ok = (t) => console.log(`  ✓ ${t}`)
const mal = (t) => { fallos++; console.log(`  ✗ ${t}`) }
const aviso = (t) => { avisos++; console.log(`  ! ${t}`) }
const titulo = (t) => console.log(`\n${t}`)

/**
 * Una llamada JSON-RPC.
 *
 * Odoo contesta HTTP 200 aunque haya fallado: el error viaja en el cuerpo.
 * Mirar sólo el código de estado da por buena una respuesta que es un error.
 */
async function rpc(servicio, metodo, args) {
  const corte = AbortSignal.timeout(TIEMPO)
  let respuesta
  try {
    respuesta = await fetch(`${URL_ODOO}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'call',
        params: { service: servicio, method: metodo, args },
        id: Math.floor(Math.random() * 1e9),
      }),
      signal: corte,
    })
  } catch (e) {
    throw new Error(`no se pudo llegar a ${URL_ODOO}: ${e.message}`)
  }

  if (!respuesta.ok) {
    throw new Error(`HTTP ${respuesta.status} desde ${URL_ODOO}`)
  }

  const cuerpo = await respuesta.json()
  if (cuerpo.error) {
    const datos = cuerpo.error.data || {}
    const e = new Error(datos.message || cuerpo.error.message || 'error de Odoo')
    e.tipo = datos.name || ''
    throw e
  }
  return cuerpo.result
}

const esDePermisos = (e) => /AccessError|AccessDenied/i.test(e.tipo || '')

let uid = 0
const llamar = (modelo, metodo, args = [], kwargs = {}) =>
  rpc('object', 'execute_kw', [BASE, uid, CLAVE, modelo, metodo, args, kwargs])

/**
 * Los modelos que la integración toca, uno por concepto del mapa de objetos
 * (motor-presupuestacion/src/lib/odoo/mapeo.ts). Si acá falta permiso, la
 * pantalla que use ese concepto va a fallar en producción.
 */
const MODELOS = [
  'res.partner', 'crm.lead', 'sale.order', 'sale.order.line', 'account.move',
  'product.template', 'product.product', 'mrp.bom', 'mrp.bom.line',
  'mrp.production', 'mrp.workorder', 'stock.quant', 'stock.picking',
  'purchase.order', 'mail.message',
]

async function main() {
  console.log('Prueba de conexión con Odoo')
  console.log('='.repeat(60))

  const faltan = []
  if (!URL_ODOO) faltan.push('ODOO_URL')
  if (!BASE) faltan.push('ODOO_DB')
  if (!USUARIO) faltan.push('ODOO_USUARIO')
  if (!CLAVE) faltan.push('ODOO_API_KEY')
  if (faltan.length) {
    console.log(`\nFaltan variables en el entorno: ${faltan.join(', ')}\n`)
    console.log('Van en el .env del cotizador, que el contenedor lee al arrancar:')
    console.log('  ODOO_URL=http://odoo:8069')
    console.log('  ODOO_DB=logmetal')
    console.log('  ODOO_USUARIO=integracion')
    console.log('  ODOO_API_KEY=...')
    console.log('\nLa clave se saca en Odoo: Mi perfil → Seguridad de la cuenta')
    console.log('→ Claves de API, con el usuario de servicio, no con el admin.')
    process.exit(1)
  }

  console.log(`URL      : ${URL_ODOO}`)
  console.log(`Base     : ${BASE}`)
  console.log(`Usuario  : ${USUARIO}`)

  /* ── 1. Llegar ── */
  titulo('1. ¿Se llega al servidor?')
  try {
    const v = await rpc('common', 'version', [])
    ok(`Odoo ${v.server_version}`)
  } catch (e) {
    mal(e.message)
    console.log('\n  Si dice que no se pudo llegar y la URL es http://odoo:8069,')
    console.log('  ese nombre sólo existe dentro de la red de Docker. Esto hay')
    console.log('  que correrlo adentro del contenedor del cotizador:')
    console.log('      docker compose exec app node /tmp/probar.mjs')
    process.exit(1)
  }

  /* ── 2. Autenticar ── */
  titulo('2. ¿Las credenciales sirven?')
  try {
    // Odoo devuelve `false` —no un error— cuando el usuario o la clave no
    // sirven. Tratarlo como un uid válido deja pasar el fallo hasta la
    // primera lectura, donde el mensaje ya no habla de credenciales.
    const r = await rpc('common', 'authenticate', [BASE, USUARIO, CLAVE, {}])
    if (!r) {
      mal(`la base "${BASE}" rechazó al usuario "${USUARIO}"`)
      console.log('\n  Puede ser el nombre de la base, el usuario, o una clave de API')
      console.log('  revocada. Las tres dan exactamente esta misma respuesta.')
      process.exit(1)
    }
    uid = r
    ok(`autenticado, usuario interno ${uid}`)
  } catch (e) {
    mal(e.message)
    process.exit(1)
  }

  try {
    const [yo] = await llamar('res.users', 'search_read',
      [[['id', '=', uid]]], { fields: ['name', 'login'], limit: 1 })
    if (yo) {
      ok(`es "${yo.name}" (${yo.login})`)
      if (yo.login === 'admin') {
        aviso('está usando el admin: una clave de API hereda TODOS sus permisos'
          + ' y no se puede acotar. Conviene un usuario de servicio.')
      }
    }
  } catch (e) {
    aviso(`no se pudo leer el propio usuario: ${e.message}`)
  }

  /* ── 3. Permisos ── */
  titulo('3. ¿Tiene permiso sobre los modelos que la integración usa?')
  //
  // Con `search_count` y no con `check_access_rights`: ese método cambió de
  // nombre entre versiones de Odoo, y preguntar por los permisos con un
  // método que no existe da un error que parece de permisos y no lo es.
  // Contar registros prueba lo mismo y funciona en todas las versiones.
  const sinPermiso = []
  const noExisten = []
  for (const modelo of MODELOS) {
    try {
      const n = await llamar(modelo, 'search_count', [[]])
      ok(`${modelo}: lectura (${n} registros)`)
    } catch (e) {
      if (esDePermisos(e)) {
        sinPermiso.push(modelo)
        mal(`${modelo}: SIN permiso de lectura`)
      } else {
        noExisten.push(modelo)
        mal(`${modelo}: ${e.message.split('\n')[0]}`)
      }
    }
  }
  if (sinPermiso.length) {
    console.log(`\n  Sin permiso: ${sinPermiso.join(', ')}`)
    console.log('  Al usuario de servicio le falta el grupo de esa aplicación.')
    console.log('  Ajustes → Usuarios → el usuario → nivel Usuario en esa app.')
  }
  if (noExisten.length) {
    console.log(`\n  No responden: ${noExisten.join(', ')}`)
    console.log('  Suele ser que la aplicación no está instalada. Desde erp/:')
    console.log('      ./scripts/instalar-apps.sh --listar')
  }

  /* ── 4. Datos ── */
  titulo('4. ¿Hay maestro de artículos?')
  try {
    const inicio = Date.now()
    // Paginado, no con un `limit` grande: con un tope fijo, un maestro más
    // largo que el tope se lee a medias y el número que se informa es el
    // tope, no el maestro. Parece un dato y es el límite mirándose a sí
    // mismo. Odoo además corta las respuestas muy grandes.
    const articulos = []
    for (let desde = 0; ; desde += 1000) {
      const pagina = await llamar('product.product', 'search_read',
        [[['type', 'in', ['product', 'consu']]]],
        {
          fields: ['default_code', 'name', 'uom_id', 'qty_available', 'free_qty'],
          limit: 1000, offset: desde, order: 'id',
        })
      articulos.push(...pagina)
      if (pagina.length < 1000) break
    }
    const seg = ((Date.now() - inicio) / 1000).toFixed(1)

    if (articulos.length === 0) {
      aviso('el maestro está vacío: todavía no se migraron los artículos')
      console.log('      Es lo esperado antes de la migración, no es un error.')
    } else {
      ok(`${articulos.length} artículos almacenables, leídos en ${seg} s`)
      const conStock = articulos.filter((p) => (p.qty_available ?? 0) > 0).length
      ok(`${conStock} con existencia`)
      // free_qty descuenta lo ya reservado para otras órdenes. Es el número
      // con el que se decide si hace falta comprar; qty_available miente.
      const reservado = articulos.filter((p) => (p.free_qty ?? 0) < (p.qty_available ?? 0)).length
      if (reservado) ok(`${reservado} con parte del stock reservado para otras órdenes`)
      const sinCodigo = articulos.filter((p) => !p.default_code).length
      if (sinCodigo) {
        aviso(`${sinCodigo} sin código interno`)
        console.log('      La conciliación con nuestro catálogo empieza por el código;')
        console.log('      sin él hay que caer al nombre, que es mucho más frágil.')
      }
    }
  } catch (e) {
    mal(e.message.split('\n')[0])
  }

  /* ── 5. ¿Existen los campos en los que la sincronización escribe? ──
   *
   * Esto es lo único que las pruebas automáticas NO pueden cubrir. El Odoo
   * simulado de los tests está escrito con las mismas suposiciones que el
   * código: si Odoo esperara otro nombre de campo, el simulado lo aceptaría
   * igual. Acá se le pregunta a la instancia de verdad.
   *
   * Entre 17, 18 y 19 cambiaron de nombre varios de estos. La
   * sincronización se adapta sola —descarta los campos que no existen—,
   * así que lo que esto detecta no es una falla: es qué dato va a faltar.
   */
  titulo('5. Los campos en los que escribe la sincronización')

  const ESCRITURAS = [
    ['res.partner', ['name', 'vat', 'street', 'phone', 'email', 'ref', 'company_type'], 'el cliente'],
    ['crm.lead', ['name', 'partner_id', 'type', 'description'], 'el proyecto en el embudo'],
    ['product.template', ['name', 'default_code', 'type', 'categ_id'], 'el artículo de la obra'],
    ['sale.order', ['partner_id', 'client_order_ref', 'order_line', 'note', 'state'], 'el contrato'],
    ['mrp.bom', ['product_tmpl_id', 'product_qty', 'code', 'bom_line_ids'], 'la lista de materiales'],
    ['mrp.production', ['product_id', 'product_qty', 'bom_id', 'origin', 'move_raw_ids'], 'la orden de fabricación'],
    ['ir.model.data', ['module', 'name', 'model', 'res_id', 'noupdate'], 'las referencias externas'],
  ]

  for (const [modelo, campos, para] of ESCRITURAS) {
    try {
      const definicion = await llamar(modelo, 'fields_get', [[], ['type']])
      const faltan = campos.filter((c) => !(c in definicion))
      if (faltan.length === 0) ok(`${modelo} — ${para}`)
      else mal(`${modelo} no tiene ${faltan.join(', ')} (${para})`)
    } catch (e) {
      if (/doesn't exist|does not exist|KeyError/i.test(e.message)) {
        aviso(`${modelo} no existe: falta instalar el módulo que lo trae (${para})`)
      } else {
        mal(`${modelo}: ${e.message.split('\n')[0]}`)
      }
    }
  }

  // El par que cambió entre versiones y decide cómo se crea el artículo.
  try {
    const plantilla = await llamar('product.template', 'fields_get', [[], ['type']])
    ok('is_storable' in plantilla
      ? 'Odoo 18 o 19: el artículo de la obra se crea con type=consu + is_storable'
      : 'Odoo 17 o anterior: el artículo de la obra se crea con type=product')
  } catch { /* ya se informó arriba */ }

  // La moneda, que es el error caro: un contrato en dólares cargado en pesos.
  try {
    const empresas = await llamar('res.company', 'search_read', [[]], {
      fields: ['name', 'currency_id'], limit: 1, order: 'id',
    })
    const moneda = empresas[0]?.currency_id?.[1] || '?'
    if (moneda === 'USD') {
      ok('La contabilidad de Odoo lleva dólares: los importes van tal cual')
    } else {
      const listas = await llamar('product.pricelist', 'search_read',
        [[['currency_id.name', '=', 'USD']]], { fields: ['name'], limit: 1 })
      if (listas.length) {
        ok(`Contabilidad en ${moneda}, con lista de precios en dólares ("${listas[0].name}")`)
      } else {
        aviso(`Contabilidad en ${moneda} y sin lista de precios en dólares`)
        console.log('      Los contratos se van a cargar convertidos con el tipo de cambio')
        console.log('      congelado en cada contrato. Si preferís que Odoo use el suyo,')
        console.log('      creá una lista de precios en USD.')
      }
    }
  } catch (e) {
    mal(`No se pudo ver la moneda de la empresa: ${e.message.split('\n')[0]}`)
  }

  // La localización argentina: sin ella el CUIT queda sin tipo.
  try {
    const tipos = await llamar('l10n_latam.identification.type', 'search_read',
      [[['l10n_ar_afip_code', 'in', ['80', '96']]]], { fields: ['name'] })
    if (tipos.length) ok(`Localización argentina: ${tipos.map((t) => t.name).join(', ')}`)
    else aviso('Hay localización latam pero no se encontraron los tipos CUIT/DNI')
  } catch {
    aviso('Sin localización argentina (l10n_ar): el CUIT entra en `vat` sin tipo')
    console.log('      Alcanza para operar, pero la factura electrónica lo va a pedir.')
  }

  /* ── Resumen ── */
  console.log('\n' + '='.repeat(60))
  if (fallos === 0 && avisos === 0) {
    console.log('Todo en orden: la integración puede empezar a leer.')
  } else {
    console.log(`${fallos} problema(s), ${avisos} aviso(s).`)
    console.log('Los avisos no frenan nada; los problemas sí.')
  }
  process.exit(fallos ? 1 : 0)
}

main().catch((e) => {
  console.error('\nFalló la prueba:', e.message)
  process.exit(1)
})
