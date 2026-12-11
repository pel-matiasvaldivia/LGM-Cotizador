#!/usr/bin/env node
// Simulador del conector de Tekla: habla con el cotizador exactamente como el
// conector real (mismas rutas, mismo token, mismo contrato), pero en vez de
// dibujar en Tekla devuelve las piezas tal como llegaron. Sirve para probar
// el circuito completo —pedido, toma, despiece, carga en la orden— sin una PC
// con Tekla.
//
//   COTIZADOR_URL=https://... TEKLA_TOKEN=lgmtk_... node simulador.mjs
//   ... node simulador.mjs --con-cambios   simula a oficina técnica: cambia el
//                                          perfil de una columna, saca una
//                                          diagonal y agrega chapas de unión

const url = (process.env.COTIZADOR_URL || '').replace(/\/$/, '')
const token = process.env.TEKLA_TOKEN || ''
const conCambios = process.argv.includes('--con-cambios')
if (!url || !token) {
  console.error('Faltan COTIZADOR_URL y TEKLA_TOKEN')
  process.exit(1)
}

async function api(metodo, ruta, cuerpo) {
  const res = await fetch(`${url}/${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  })
  const datos = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${res.status} ${datos.error ?? ''}`)
  return datos
}

const ping = await api('GET', 'api/tekla/conector/ping')
console.log(`Conectado a ${ping.empresa} (contrato v${ping.version})`)
const { trabajos } = await api('GET', 'api/tekla/conector/trabajos')
if (trabajos.length === 0) console.log('Nada pendiente.')

for (const t of trabajos) {
  const modelo = await api('POST', `api/tekla/conector/trabajos/${t.id}/tomar`)
  let piezas = modelo.piezas.map((p) => ({
    clave: p.clave,
    guid: `SIM-${p.clave}`,
    nombre: p.nombre,
    perfil: p.perfil,
    material: p.material,
    largoMm: p.largoMm,
    pesoKg: Math.round(p.kgM * p.largoMm) / 1000,
    conjunto: '',
  }))
  if (conCambios) {
    const col = piezas.find((p) => p.clave.startsWith('COL-'))
    if (col) { col.perfil = 'W410x46'; col.pesoKg *= 1.25 }
    const diag = piezas.findIndex((p) => p.clave.startsWith('AR-'))
    if (diag >= 0) piezas.splice(diag, 1)
    for (let i = 0; i < 8; i++) {
      piezas.push({ clave: null, guid: `SIM-PL-${i}`, nombre: 'PLATE', perfil: 'PL12*250', material: 'F-24', largoMm: 400, pesoKg: 9.42, conjunto: `A${i + 1}` })
    }
  }
  const r = await api('POST', `api/tekla/conector/trabajos/${t.id}/resultado`, {
    tekla: { version: 'simulador', modelo: `${t.proyecto} (simulado)`, creadas: modelo.piezas.length, actualizadas: 0, borradas: 0, avisos: [] },
    piezas,
  })
  console.log(`${t.proyecto}: ${piezas.length} piezas devueltas → ${r.renglones} renglones, ${r.cambios} cambios, ${r.resumen.pesoKg} kg`)
}
