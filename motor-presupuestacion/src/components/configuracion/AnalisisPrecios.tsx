'use client'

// Análisis de precios: el catálogo de rubros y subrubros con el costo de cada
// ítem abierto en materiales, tiempos de ejecución y mano de obra.

import { Fragment, useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Clock, Hammer, Package, Plus, Trash2, Users } from 'lucide-react'

interface SubrubroRow {
  ratioId: string
  subrubroId: string
  subrubroNombre: string
  codigoFlexxus: number
  unidad: string
  ratioCantidad: number
  materialUsd: number
  moUsd: number
  moFabUsd: number
  moMontajeUsd: number
  totalUsd: number
  hhFab: number
  hhMontaje: number
  lineasAnalisis: number
  vigente: boolean
}
interface RubroGrupo {
  id: string | null
  nombre: string
  codigoFlexxus: number
  orden: number
  subrubros: SubrubroRow[]
}
interface Categoria { id: string; nombre: string; costo_hora_usd: number }
interface Linea {
  id: string
  tipo: 'material' | 'mano_obra'
  descripcion: string
  unidad: string
  cantidad: number
  desperdicio_pct: number
  precio_unitario_usd: number
  categoria_id: string | null
  etapa: 'fabricacion' | 'montaje'
}
interface Resultado {
  materialUsd: number
  moFabUsd: number
  moMontajeUsd: number
  totalUsd: number
  hhFab: number
  hhMontaje: number
  sinCosto: number
}

const usd = (n: number) => (n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ars = (n: number) => (n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })
const hs = (n: number) => (n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 })

const celda = 'p-1.5 border border-gray-200 rounded focus:ring-1 focus:ring-brand outline-none bg-white'

/** Input que guarda al salir, sin pelearse con el estado del padre mientras se escribe. */
function Campo({
  valor, onGuardar, tipo = 'number', className = '', placeholder,
}: {
  valor: string | number
  onGuardar: (v: string) => void
  tipo?: 'number' | 'text'
  className?: string
  placeholder?: string
}) {
  const [texto, setTexto] = useState(String(valor ?? ''))
  // Si el valor guardado cambia (recálculo, otra edición), el campo lo sigue.
  const [anterior, setAnterior] = useState(valor)
  if (valor !== anterior) {
    setAnterior(valor)
    setTexto(String(valor ?? ''))
  }
  return (
    <input
      type={tipo}
      step="any"
      min={tipo === 'number' ? 0 : undefined}
      placeholder={placeholder}
      className={`${celda} ${className}`}
      value={texto}
      onChange={(e) => setTexto(e.target.value)}
      onBlur={() => { if (texto !== String(valor ?? '')) onGuardar(texto) }}
    />
  )
}

export default function AnalisisPrecios() {
  const [rubros, setRubros] = useState<RubroGrupo[]>([])
  const [tipoCambio, setTipoCambio] = useState(0)
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [abierto, setAbierto] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  const [aviso, setAviso] = useState<string | null>(null)

  const cargar = useCallback(async () => {
    const [r, c] = await Promise.all([fetch('/api/ratios'), fetch('/api/analisis-precios/categorias')])
    const dr = await r.json()
    const dc = await c.json()
    setRubros(dr.rubros || [])
    setTipoCambio(Number(dr.tipoCambio) || 0)
    setCategorias(dc.categorias || [])
    setCargando(false)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar()
  }, [cargar])

  async function guardarRatio(ratioId: string, field: string, value: number | string) {
    const res = await fetch('/api/ratios', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ratioId, field, value }),
    })
    if (!res.ok) setAviso((await res.json().catch(() => ({}))).error || 'No se pudo guardar')
    await cargar()
  }

  async function agregarSubrubro(rubroId: string | null) {
    if (!rubroId) return
    const res = await fetch('/api/ratios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rubroId, nombre: 'Nuevo subrubro', unidad: 'm2' }),
    })
    if (!res.ok) { setAviso('No se pudo agregar el subrubro'); return }
    const data = await res.json()
    await cargar()
    setAbierto(data.ratioId ?? null)
  }

  async function eliminarSubrubro(ratioId: string, nombre: string) {
    if (!confirm(`¿Eliminar el subrubro "${nombre}" y su análisis?`)) return
    const res = await fetch(`/api/ratios?id=${ratioId}`, { method: 'DELETE' })
    if (!res.ok) { setAviso('No se pudo eliminar'); return }
    await cargar()
  }

  if (cargando) return <div className="p-10 text-center">Cargando análisis de precios…</div>

  return (
    <div className="max-w-7xl mx-auto p-6">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-2">
        <h1 className="text-3xl font-bold text-brand-ink">Análisis de precios</h1>
        <div className="text-sm text-slate-500 bg-slate-100 rounded-lg px-3 py-1.5">
          Tipo de cambio: <strong className="text-brand-ink">$ {ars(tipoCambio)}</strong> / USD
        </div>
      </div>
      <p className="text-sm text-gray-500 mb-6 max-w-4xl">
        Cada subrubro se abre en sus <strong>materiales</strong> (cantidad por unidad, desperdicio y precio), sus{' '}
        <strong>tiempos de ejecución</strong> en horas hombre por unidad, separados en fabricación y montaje, y el{' '}
        <strong>costo de mano de obra</strong> que sale de multiplicar esas horas por el costo hora de cada categoría.
        El costo unitario resultante es el que usa el motor en los presupuestos nuevos. Un subrubro sin análisis
        conserva el costo cargado a mano.
      </p>

      {aviso && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-lg bg-amber-50 border border-amber-200 px-4 py-2 text-sm text-amber-800">
          <span>{aviso}</span>
          <button onClick={() => setAviso(null)} className="text-amber-600 hover:text-amber-900">×</button>
        </div>
      )}

      <CategoriasManoObra categorias={categorias} onCambio={async (msg) => { if (msg) setAviso(msg); await cargar() }} />

      <div className="space-y-6">
        {rubros.map((ru) => (
          <div key={ru.id ?? ru.nombre} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-3 bg-brand-ink text-white">
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono bg-white/15 rounded px-2 py-0.5">{ru.codigoFlexxus || '—'}</span>
                <h2 className="font-bold">{ru.nombre}</h2>
                <span className="text-xs text-white/50">{ru.subrubros.length} subrubro(s)</span>
              </div>
              <button
                onClick={() => agregarSubrubro(ru.id)}
                className="text-xs font-semibold bg-brand hover:bg-brand-hover rounded-lg px-3 py-1.5 transition-colors"
              >
                + Agregar subrubro
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-gray-700">
                <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wide">
                  <tr>
                    <th className="px-3 py-2 w-8"></th>
                    <th className="px-3 py-2 text-left font-semibold min-w-[220px]">Subrubro</th>
                    <th className="px-3 py-2 text-center font-semibold">Unid.</th>
                    <th className="px-3 py-2 text-center font-semibold">Ratio</th>
                    <th className="px-3 py-2 text-right font-semibold">Material</th>
                    <th className="px-3 py-2 text-right font-semibold">M. obra</th>
                    <th className="px-3 py-2 text-right font-semibold" title="Horas hombre por unidad">HH fab.</th>
                    <th className="px-3 py-2 text-right font-semibold" title="Horas hombre por unidad">HH montaje</th>
                    <th className="px-3 py-2 text-right font-semibold">Total USD/u</th>
                    <th className="px-3 py-2 text-right font-semibold">Total ARS/u</th>
                    <th className="px-3 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {ru.subrubros.length === 0 ? (
                    <tr><td colSpan={11} className="text-center py-6 text-slate-400">Sin subrubros. Agregá el primero.</td></tr>
                  ) : ru.subrubros.map((s) => {
                    const conAnalisis = s.lineasAnalisis > 0
                    const estaAbierto = abierto === s.ratioId
                    return (
                      <Fragment key={s.ratioId}>
                        <tr className={`border-t border-gray-100 ${estaAbierto ? 'bg-brand-soft/30' : 'hover:bg-slate-50/60'}`}>
                          <td className="px-3 py-2">
                            <button
                              onClick={() => setAbierto(estaAbierto ? null : s.ratioId)}
                              title="Ver el análisis de precio"
                              className="text-slate-400 hover:text-brand"
                            >
                              {estaAbierto ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                          </td>
                          <td className="px-3 py-2">
                            <Campo
                              tipo="text"
                              className="w-full border-transparent hover:border-gray-200 font-medium text-brand-ink"
                              valor={s.subrubroNombre}
                              onGuardar={(v) => guardarRatio(s.ratioId, 'subrubro_nombre', v)}
                            />
                            {conAnalisis
                              ? <span className="ml-1.5 text-[10px] font-bold uppercase text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5">Con análisis · {s.lineasAnalisis}</span>
                              : <span className="ml-1.5 text-[10px] font-bold uppercase text-slate-400 bg-slate-100 rounded px-1.5 py-0.5">Costo a mano</span>}
                          </td>
                          <td className="px-3 py-2 text-center text-slate-400">{s.unidad}</td>
                          <td className="px-3 py-2 text-center">
                            <Campo className="w-16 text-center" valor={s.ratioCantidad}
                              onGuardar={(v) => guardarRatio(s.ratioId, 'ratio_cantidad', Number(v))} />
                          </td>
                          <td className="px-3 py-2 text-right">
                            {conAnalisis ? usd(s.materialUsd) : (
                              <Campo className="w-24 text-right" valor={s.materialUsd}
                                onGuardar={(v) => guardarRatio(s.ratioId, 'precio_material_usd', Number(v))} />
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {conAnalisis ? usd(s.moUsd) : (
                              <Campo className="w-24 text-right" valor={s.moUsd}
                                onGuardar={(v) => guardarRatio(s.ratioId, 'precio_mo_usd', Number(v))} />
                            )}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">{conAnalisis ? hs(s.hhFab) : '—'}</td>
                          <td className="px-3 py-2 text-right text-slate-500">{conAnalisis ? hs(s.hhMontaje) : '—'}</td>
                          <td className="px-3 py-2 text-right font-semibold text-brand-ink">{usd(s.totalUsd)}</td>
                          <td className="px-3 py-2 text-right text-slate-500">$ {ars(s.totalUsd * tipoCambio)}</td>
                          <td className="px-3 py-2 text-center">
                            <button
                              onClick={() => eliminarSubrubro(s.ratioId, s.subrubroNombre)}
                              title="Eliminar subrubro"
                              className="text-slate-300 hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                        {estaAbierto && (
                          <tr className="bg-brand-soft/20">
                            <td colSpan={11} className="px-6 py-4">
                              <EditorAnalisis
                                ratioId={s.ratioId}
                                unidad={s.unidad}
                                tipoCambio={tipoCambio}
                                onCambio={cargar}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ─── Costo hora por categoría ─────────────────────────────────── */

function CategoriasManoObra({
  categorias, onCambio,
}: {
  categorias: Categoria[]
  onCambio: (aviso?: string) => Promise<void>
}) {
  const [abierto, setAbierto] = useState(false)

  async function enviar(method: string, body?: object, query = '') {
    const res = await fetch(`/api/analisis-precios/categorias${query}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return onCambio(data.error || 'No se pudo guardar')
    await onCambio(data.recalculados ? `Se recalcularon ${data.recalculados} subrubro(s) con el nuevo costo hora.` : undefined)
  }

  return (
    <div className="mb-6 bg-white rounded-xl border border-gray-200 shadow-sm">
      <button onClick={() => setAbierto(!abierto)} className="w-full flex items-center justify-between px-5 py-3 text-left">
        <span className="flex items-center gap-2 font-bold text-brand-ink">
          <Users className="w-4 h-4 text-brand" /> Mano de obra: costo hora por categoría
        </span>
        <span className="text-xs text-slate-500">
          {categorias.map((c) => `${c.nombre} USD ${usd(c.costo_hora_usd)}`).join(' · ')}
          {abierto ? <ChevronDown className="inline w-4 h-4 ml-2" /> : <ChevronRight className="inline w-4 h-4 ml-2" />}
        </span>
      </button>
      {abierto && (
        <div className="px-5 pb-4">
          <p className="text-xs text-slate-500 mb-3">
            Costo empresa de una hora: jornal más cargas sociales, ART, seguros y ropa de trabajo. Al cambiarlo se
            recalculan todos los subrubros que usan esa categoría.
          </p>
          <table className="text-sm">
            <thead className="text-[11px] uppercase text-slate-400">
              <tr><th className="text-left pr-4 pb-1">Categoría</th><th className="text-right pr-4 pb-1">USD / hora</th><th></th></tr>
            </thead>
            <tbody>
              {categorias.map((c) => (
                <tr key={c.id}>
                  <td className="pr-4 py-1">
                    <Campo tipo="text" className="w-56" valor={c.nombre}
                      onGuardar={(v) => enviar('PATCH', { id: c.id, nombre: v })} />
                  </td>
                  <td className="pr-4 py-1">
                    <Campo className="w-24 text-right" valor={c.costo_hora_usd}
                      onGuardar={(v) => enviar('PATCH', { id: c.id, costo_hora_usd: Number(v) })} />
                  </td>
                  <td>
                    <button
                      onClick={() => confirm(`¿Eliminar la categoría "${c.nombre}"? Las horas que la usan quedan sin costo.`) && enviar('DELETE', undefined, `?id=${c.id}`)}
                      className="text-slate-300 hover:text-red-500"
                      title="Eliminar categoría"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            onClick={() => enviar('POST', { nombre: 'Nueva categoría', costo_hora_usd: 0 })}
            className="mt-2 text-xs font-semibold text-brand hover:underline flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Agregar categoría
          </button>
        </div>
      )}
    </div>
  )
}

/* ─── Editor del análisis de un subrubro ───────────────────────── */

function EditorAnalisis({
  ratioId, unidad, tipoCambio, onCambio,
}: {
  ratioId: string
  unidad: string
  tipoCambio: number
  onCambio: () => Promise<void>
}) {
  const [lineas, setLineas] = useState<Linea[]>([])
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [error, setError] = useState<string | null>(null)

  const aplicar = useCallback(async (res: Response) => {
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'No se pudo guardar'); return false }
    setError(null)
    setLineas(data.lineas || [])
    setCategorias(data.categorias || [])
    setResultado(data.resultado)
    return true
  }, [])

  useEffect(() => {
    void fetch(`/api/analisis-precios?ratioId=${ratioId}`).then(aplicar)
  }, [ratioId, aplicar])

  async function enviar(method: string, body?: object, query = '') {
    const ok = await aplicar(await fetch(`/api/analisis-precios${query}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }))
    if (ok) await onCambio()
  }
  const editar = (id: string, campo: string, valor: unknown) => enviar('PATCH', { id, [campo]: valor })
  const costoHora = (id: string | null) => categorias.find((c) => c.id === id)?.costo_hora_usd ?? 0

  const materiales = lineas.filter((l) => l.tipo === 'material')
  const manoObra = lineas.filter((l) => l.tipo === 'mano_obra')
  const th = 'px-2 py-1 font-semibold'

  return (
    <div className="space-y-5">
      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* Materiales */}
      <div>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
          <Package className="w-4 h-4" /> Materiales por {unidad}
        </h3>
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-400">
            <tr>
              <th className={`${th} text-left`}>Insumo</th>
              <th className={`${th} text-center`}>Unid.</th>
              <th className={`${th} text-right`}>Cantidad</th>
              <th className={`${th} text-right`}>Desperdicio %</th>
              <th className={`${th} text-right`}>Precio USD</th>
              <th className={`${th} text-right`}>Subtotal USD</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {materiales.map((l) => (
              <tr key={l.id}>
                <td className="px-2 py-1"><Campo tipo="text" className="w-full" valor={l.descripcion} onGuardar={(v) => editar(l.id, 'descripcion', v)} /></td>
                <td className="px-2 py-1 text-center"><Campo tipo="text" className="w-16 text-center" valor={l.unidad} onGuardar={(v) => editar(l.id, 'unidad', v)} /></td>
                <td className="px-2 py-1 text-right"><Campo className="w-24 text-right" valor={l.cantidad} onGuardar={(v) => editar(l.id, 'cantidad', Number(v))} /></td>
                <td className="px-2 py-1 text-right"><Campo className="w-20 text-right" valor={l.desperdicio_pct} onGuardar={(v) => editar(l.id, 'desperdicio_pct', Number(v))} /></td>
                <td className="px-2 py-1 text-right"><Campo className="w-24 text-right" valor={l.precio_unitario_usd} onGuardar={(v) => editar(l.id, 'precio_unitario_usd', Number(v))} /></td>
                <td className="px-2 py-1 text-right font-medium">{usd(l.cantidad * (1 + l.desperdicio_pct / 100) * l.precio_unitario_usd)}</td>
                <td className="px-2 py-1 text-center">
                  <button onClick={() => enviar('DELETE', undefined, `?id=${l.id}`)} className="text-slate-300 hover:text-red-500" title="Quitar">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => enviar('POST', { ratioId, tipo: 'material' })}
          className="mt-1 text-xs font-semibold text-brand hover:underline flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Agregar material
        </button>
      </div>

      {/* Tiempos y mano de obra */}
      <div>
        <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">
          <Clock className="w-4 h-4" /> Tiempos de ejecución y mano de obra por {unidad}
        </h3>
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase text-slate-400">
            <tr>
              <th className={`${th} text-left`}>Tarea</th>
              <th className={`${th} text-left`}>Categoría</th>
              <th className={`${th} text-left`}>Etapa</th>
              <th className={`${th} text-right`}>Horas / {unidad}</th>
              <th className={`${th} text-right`}>USD / hora</th>
              <th className={`${th} text-right`}>Subtotal USD</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {manoObra.map((l) => (
              <tr key={l.id}>
                <td className="px-2 py-1"><Campo tipo="text" className="w-full" valor={l.descripcion} onGuardar={(v) => editar(l.id, 'descripcion', v)} /></td>
                <td className="px-2 py-1">
                  <select className={celda} value={l.categoria_id ?? ''} onChange={(e) => editar(l.id, 'categoria_id', e.target.value || null)}>
                    <option value="">— Elegir —</option>
                    {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <select className={celda} value={l.etapa} onChange={(e) => editar(l.id, 'etapa', e.target.value)}>
                    <option value="fabricacion">Fabricación (taller)</option>
                    <option value="montaje">Montaje (obra)</option>
                  </select>
                </td>
                <td className="px-2 py-1 text-right"><Campo className="w-24 text-right" valor={l.cantidad} onGuardar={(v) => editar(l.id, 'cantidad', Number(v))} /></td>
                <td className="px-2 py-1 text-right text-slate-500">{usd(costoHora(l.categoria_id))}</td>
                <td className="px-2 py-1 text-right font-medium">{usd(l.cantidad * costoHora(l.categoria_id))}</td>
                <td className="px-2 py-1 text-center">
                  <button onClick={() => enviar('DELETE', undefined, `?id=${l.id}`)} className="text-slate-300 hover:text-red-500" title="Quitar">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => enviar('POST', { ratioId, tipo: 'mano_obra', categoria_id: categorias[0]?.id ?? null })}
          className="mt-1 text-xs font-semibold text-brand hover:underline flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Agregar tarea
        </button>
      </div>

      {/* Resultado */}
      {resultado ? (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-sm">
          <Dato titulo="Material" valor={`USD ${usd(resultado.materialUsd)}`} />
          <Dato titulo="MO fabricación" valor={`USD ${usd(resultado.moFabUsd)}`} />
          <Dato titulo="MO montaje" valor={`USD ${usd(resultado.moMontajeUsd)}`} />
          <Dato titulo={`HH / ${unidad}`} valor={`${hs(resultado.hhFab)} fab. · ${hs(resultado.hhMontaje)} mont.`} />
          <Dato titulo={`Costo / ${unidad}`} valor={`USD ${usd(resultado.totalUsd)}`} fuerte />
          <Dato titulo="En pesos" valor={`$ ${ars(resultado.totalUsd * tipoCambio)}`} />
          {resultado.sinCosto > 0 && (
            <p className="col-span-full text-xs text-amber-700 flex items-center gap-1">
              <Hammer className="w-3.5 h-3.5" />
              {resultado.sinCosto} tarea(s) sin categoría o con costo hora en cero: suman horas pero no costo.
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          Sin análisis: el subrubro usa el costo cargado a mano. Al agregar el primer material o tarea, el costo pasa a
          salir de acá.
        </p>
      )}
    </div>
  )
}

function Dato({ titulo, valor, fuerte = false }: { titulo: string; valor: string; fuerte?: boolean }) {
  return (
    <div className={`rounded-lg px-3 py-2 ${fuerte ? 'bg-brand text-white' : 'bg-white border border-gray-100'}`}>
      <p className={`text-[10px] uppercase tracking-wide ${fuerte ? 'text-white/70' : 'text-slate-400'}`}>{titulo}</p>
      <p className="font-bold">{valor}</p>
    </div>
  )
}
