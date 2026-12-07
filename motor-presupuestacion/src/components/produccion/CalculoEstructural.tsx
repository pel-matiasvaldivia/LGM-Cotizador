'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle, Calculator, CheckCircle2, ChevronDown, ChevronRight,
  FileText, Loader2, ShieldCheck, Sliders, XCircle,
} from 'lucide-react'
import { cantidad, input, label } from './tipos'

// El cálculo estructural de la obra.
//
// QUÉ SE MUESTRA PRIMERO. No los perfiles: los datos de los que salieron. Un
// perfil sin la carga que lo determinó no se puede revisar, y el que tiene
// que firmar este cálculo necesita ver la velocidad del viento del sitio, la
// categoría de exposición y el factor de mayoración antes que el resultado.
// Si alguno de esos tres está mal, el resto no importa.
//
// LA RELACIÓN DEMANDA/CAPACIDAD es el número que se lee de un golpe: 0,89
// quiere decir que la barra usa el 89% de lo que resiste. Por encima de 1 no
// verifica. Se muestra en cada elemento y, abriéndolo, se ve de qué
// verificación salió y con qué artículo del reglamento.

interface Verificacion {
  concepto: string
  articulo: string
  demanda: number
  capacidad: number
  unidad: string
  relacion: number
  verifica: boolean
  detalle: string
}

interface Elemento {
  rol: string
  funcion: string
  cantidad: number
  largoMm: number
  seccion: { nombre: string; designacion: string; kgM: number; familia: string }
  acero: { nombre: string; fy: number }
  verificaciones: Verificacion[]
  relacionMaxima: number
  verifica: boolean
  determinante: string
  combinacion: string
  pesoKg: number
  impuesto: boolean
}

interface Calculo {
  geometria: {
    luz: number; largo: number; alturaAlero: number; alturaCumbrera: number
    theta: number; separacionPorticos: number; cantidadPorticos: number
    largoFaldon: number
  }
  opciones: {
    tipologia: string
    baseEmpotrada: boolean
    separacionCorreasCubierta: number
    tensoresPorTramo: number
    factorViento: number
    aceroPortico: string
    sitio: {
      provincia: string; localidad: string; velocidadViento: number
      exposicion: string; kzt: number; categoriaConstruccion: string
      nieveTerreno: number; cerramiento: string
    }
    limites: Record<string, number>
  }
  cargas: {
    permanenteCubierta: number; sobrecargaCubierta: number
    nieve: number; permanenteLateral: number; detalle: string[]
  }
  viento: { qh: number; detalle: string[]; cp: { fuente: string } }
  combinaciones: Array<{ nombre: string; porque: string }>
  elementos: Elemento[]
  despiece: Array<{
    subconjunto: string; descripcion: string; perfil: string
    cantidad: number; largoMm: number; pesoTotalKg: number
  }>
  pesoEstructuraKg: number
  kgPorM2: number
  iteraciones: number
  advertencias: string[]
  supuestos: string[]
  verifica: boolean
}

interface FilaHistorial {
  id: string
  version: number
  estado: 'borrador' | 'verificado' | 'rechazado'
  verifica: boolean
  peso_estructura_kg: number
  kg_por_m2: number
  verificado_nombre: string
  verificado_matricula: string
  verificado_at: string | null
  observaciones: string
  correcciones: Array<{ rol: string; perfil: string; motivo: string }>
  created_at: string
}

interface Guardado {
  id: string
  version: number
  estado: string
  verifica: boolean
  resultado: Calculo
  verificadoNombre: string
  verificadoMatricula: string
  verificadoAt: string | null
  observaciones: string
}

const PROVINCIAS = [
  'Mendoza', 'San Juan', 'San Luis', 'Córdoba', 'Santa Fe', 'Buenos Aires', 'CABA',
  'Entre Ríos', 'Corrientes', 'Misiones', 'Chaco', 'Formosa', 'Santiago del Estero',
  'Tucumán', 'Salta', 'Jujuy', 'Catamarca', 'La Rioja', 'La Pampa', 'Neuquén',
  'Río Negro', 'Chubut', 'Santa Cruz', 'Tierra del Fuego',
]

const EXPOSICIONES = [
  ['C', 'C — campo abierto, parque industrial'],
  ['B', 'B — zona urbana o suburbana, con obstrucciones'],
  ['D', 'D — plano y expuesto, sobre agua'],
  ['A', 'A — centro de ciudad con edificios altos'],
]

function colorRelacion(r: number): string {
  if (r > 1) return 'text-red-600'
  if (r > 0.95) return 'text-amber-600'
  return 'text-emerald-700'
}

export default function CalculoEstructural({ proyectoId, onCambio }: {
  proyectoId: string
  onCambio: () => void
}) {
  const [guardado, setGuardado] = useState<Guardado | null>(null)
  const [historial, setHistorial] = useState<FilaHistorial[]>([])
  const [previa, setPrevia] = useState<Calculo | null>(null)
  const [avisos, setAvisos] = useState<string[]>([])
  const [cargando, setCargando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [verDatos, setVerDatos] = useState(false)

  // Datos del sitio y decisiones de proyecto.
  const [provincia, setProvincia] = useState('')
  const [velocidad, setVelocidad] = useState('')
  const [exposicion, setExposicion] = useState('C')
  const [nieve, setNieve] = useState('')
  const [pendiente, setPendiente] = useState('10')
  const [separacion, setSeparacion] = useState('')
  const [empotrada, setEmpotrada] = useState(false)
  const [tensores, setTensores] = useState('1')
  const [factorViento, setFactorViento] = useState('1.6')

  // Firma y correcciones.
  const [firmaNombre, setFirmaNombre] = useState('')
  const [firmaMatricula, setFirmaMatricula] = useState('')
  const [firmaObs, setFirmaObs] = useState('')
  const [correcciones, setCorrecciones] = useState<Array<{ rol: string; perfil: string; motivo: string }>>([])

  const cargar = useCallback(async () => {
    try {
      const res = await fetch(`/api/calculo?proyectoId=${proyectoId}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo leer el cálculo')
      setHistorial(data.historial ?? [])
      if (data.ultimo) {
        const u = data.ultimo
        setGuardado({
          id: u.id, version: u.version, estado: u.estado, verifica: u.verifica,
          resultado: u.resultado, verificadoNombre: u.verificadoNombre ?? '',
          verificadoMatricula: u.verificadoMatricula ?? '',
          verificadoAt: u.verificadoAt ?? null, observaciones: u.observaciones ?? '',
        })
        const o = u.resultado?.opciones
        if (o?.sitio) {
          setProvincia(o.sitio.provincia ?? '')
          setVelocidad(String(o.sitio.velocidadViento ?? ''))
          setExposicion(o.sitio.exposicion ?? 'C')
          setNieve(String(o.sitio.nieveTerreno ?? 0))
        }
        if (o) {
          setPendiente(String(o.geometria?.pendientePct ?? 10))
          setSeparacion(String(o.geometria?.separacionPorticos ?? ''))
          setEmpotrada(!!o.baseEmpotrada)
          setTensores(String(o.tensoresPorTramo ?? 1))
          setFactorViento(String(o.factorViento ?? 1.6))
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    }
  }, [proyectoId])

  useEffect(() => { void cargar() }, [cargar])

  const calcularPrevia = useCallback(async () => {
    const p = new URLSearchParams({ proyectoId, vista: 'previa' })
    if (provincia) p.set('provincia', provincia)
    if (velocidad) p.set('velocidadViento', velocidad)
    if (exposicion) p.set('exposicion', exposicion)
    if (nieve) p.set('nieveTerreno', nieve)
    if (pendiente) p.set('pendientePct', pendiente)
    if (separacion) p.set('separacionPorticos', separacion)
    p.set('baseEmpotrada', String(empotrada))
    if (tensores) p.set('tensoresPorTramo', tensores)
    if (factorViento) p.set('factorViento', factorViento)

    setCargando(true)
    setError(null)
    try {
      const res = await fetch(`/api/calculo?${p.toString()}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo calcular')
      setPrevia(data.calculo)
      setAvisos(data.avisos ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
      setPrevia(null)
    } finally {
      setCargando(false)
    }
  }, [proyectoId, provincia, velocidad, exposicion, nieve, pendiente, separacion, empotrada, tensores, factorViento])

  async function guardarVersion() {
    setGuardando(true)
    setError(null)
    try {
      const res = await fetch('/api/calculo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proyectoId,
          sitio: {
            provincia: provincia || undefined,
            velocidadViento: velocidad ? Number(velocidad) : undefined,
            exposicion: exposicion || undefined,
            nieveTerreno: nieve ? Number(nieve) : undefined,
          },
          pendientePct: pendiente ? Number(pendiente) : undefined,
          separacionPorticos: separacion ? Number(separacion) : undefined,
          baseEmpotrada: empotrada,
          tensoresPorTramo: tensores ? Number(tensores) : undefined,
          factorViento: factorViento ? Number(factorViento) : undefined,
          correcciones: correcciones.filter((c) => c.rol && c.perfil),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar')
      setPrevia(null)
      await cargar()
      onCambio()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      setGuardando(false)
    }
  }

  async function firmar(rechazo = false) {
    if (!guardado) return
    setGuardando(true)
    setError(null)
    try {
      const res = await fetch('/api/calculo/verificar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rechazo
          ? { calculoId: guardado.id, rechazar: true, motivo: firmaObs }
          : {
            calculoId: guardado.id, nombre: firmaNombre,
            matricula: firmaMatricula, observaciones: firmaObs,
          }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo verificar')
      await cargar()
      onCambio()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      setGuardando(false)
    }
  }

  async function generarDespiece() {
    setGuardando(true)
    setError(null)
    try {
      const res = await fetch('/api/calculo/despiece', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proyectoId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo generar el despiece')
      onCambio()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error')
    } finally {
      setGuardando(false)
    }
  }

  const mostrado = previa ?? guardado?.resultado ?? null
  const esPrevia = !!previa

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-bold text-base text-brand-ink">
            <Calculator className="h-5 w-5 text-brand" />
            Cálculo estructural
          </h3>
          <p className="mt-1 text-slate-500 text-xs">
            Dimensionado del pórtico, las correas y el arriostramiento según el
            Reglamento CIRSOC, con los perfiles del catálogo de los proveedores.
          </p>
        </div>
        {guardado && (
          <div className="text-right">
            <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold text-xs ${
              guardado.estado === 'verificado' ? 'bg-emerald-50 text-emerald-700'
                : guardado.estado === 'rechazado' ? 'bg-red-50 text-red-700'
                : 'bg-amber-50 text-amber-700'
            }`}>
              {guardado.estado === 'verificado' ? <ShieldCheck className="h-3.5 w-3.5" />
                : guardado.estado === 'rechazado' ? <XCircle className="h-3.5 w-3.5" />
                : <AlertTriangle className="h-3.5 w-3.5" />}
              v{guardado.version} · {guardado.estado}
            </span>
            {guardado.estado === 'verificado' && (
              <p className="mt-1 text-slate-500 text-xs">
                {guardado.verificadoNombre} · matrícula {guardado.verificadoMatricula}
              </p>
            )}
          </div>
        )}
      </header>

      {error && (
        <p className="mb-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-red-700 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}
        </p>
      )}

      {/* ── Los datos de los que sale el cálculo ── */}
      <button
        type="button"
        onClick={() => setVerDatos(!verDatos)}
        className="mb-3 flex w-full items-center gap-2 rounded-lg bg-slate-50 p-3 text-left font-semibold text-brand-ink text-sm hover:bg-slate-100"
      >
        <Sliders className="h-4 w-4 text-slate-400" />
        Sitio de la obra y decisiones de proyecto
        {verDatos ? <ChevronDown className="ml-auto h-4 w-4" /> : <ChevronRight className="ml-auto h-4 w-4" />}
      </button>

      {verDatos && (
        <div className="mb-4 rounded-xl border border-slate-200 p-4">
          <p className="mb-3 text-slate-500 text-xs">
            Estos son los datos que cambian el resultado. La velocidad del viento se lee
            del mapa de isotacas del CIRSOC 102 en la ubicación real de la obra; la de la
            provincia es sólo un punto de partida.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={label}>Provincia</label>
              <select className={input} value={provincia} onChange={(e) => setProvincia(e.target.value)}>
                <option value="">(deducir de la ubicación)</option>
                {PROVINCIAS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Velocidad del viento (m/s)</label>
              <input className={input} type="number" step="0.5" value={velocidad}
                onChange={(e) => setVelocidad(e.target.value)} placeholder="del mapa" />
            </div>
            <div>
              <label className={label}>Categoría de exposición</label>
              <select className={input} value={exposicion} onChange={(e) => setExposicion(e.target.value)}>
                {EXPOSICIONES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>Nieve en el terreno (kN/m²)</label>
              <input className={input} type="number" step="0.1" value={nieve}
                onChange={(e) => setNieve(e.target.value)} placeholder="0" />
            </div>
            <div>
              <label className={label}>Pendiente de cubierta (%)</label>
              <input className={input} type="number" step="1" value={pendiente}
                onChange={(e) => setPendiente(e.target.value)} />
            </div>
            <div>
              <label className={label}>Separación de pórticos (m)</label>
              <input className={input} type="number" step="0.5" value={separacion}
                onChange={(e) => setSeparacion(e.target.value)} placeholder="sugerida" />
            </div>
            <div>
              <label className={label}>Tensores de correa por tramo</label>
              <select className={input} value={tensores} onChange={(e) => setTensores(e.target.value)}>
                <option value="0">ninguno</option>
                <option value="1">uno, al medio</option>
                <option value="2">dos, a los tercios</option>
              </select>
            </div>
            <div>
              <label className={label}>Factor de mayoración del viento</label>
              <input className={input} type="number" step="0.1" value={factorViento}
                onChange={(e) => setFactorViento(e.target.value)} />
              <p className="mt-1 text-slate-400 text-xs">
                Confirmalo contra la edición del reglamento que estés aplicando.
              </p>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={empotrada} onChange={(e) => setEmpotrada(e.target.checked)} />
                Bases empotradas
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void calcularPrevia()}
            disabled={cargando}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 font-semibold text-sm text-white disabled:opacity-50"
          >
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calculator className="h-4 w-4" />}
            Calcular sin guardar
          </button>
        </div>
      )}

      {avisos.length > 0 && (
        <ul className="mb-4 space-y-1 rounded-lg bg-amber-50 p-3 text-amber-800 text-xs">
          {avisos.map((a, i) => <li key={i}>• {a}</li>)}
        </ul>
      )}

      {!mostrado && !cargando && (
        <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500 text-sm">
          Todavía no se calculó la estructura de esta obra.
          Abrí los datos del sitio, revisalos y calculá.
        </p>
      )}

      {mostrado && (
        <>
          {esPrevia && (
            <p className="mb-3 rounded-lg bg-blue-50 p-3 text-blue-800 text-xs">
              Esto es un tanteo: todavía no quedó guardado. Probá lo que necesites y
              cuando el esquema te cierre, guardá la versión.
            </p>
          )}

          {/* ── El resumen ── */}
          <div className="mb-4 grid gap-3 sm:grid-cols-4">
            <Dato titulo="Acero" valor={`${cantidad(mostrado.pesoEstructuraKg)} kg`} />
            <Dato titulo="Por m² cubierto" valor={`${mostrado.kgPorM2} kg/m²`} />
            <Dato titulo="Pórticos" valor={`${mostrado.geometria.cantidadPorticos} cada ${mostrado.geometria.separacionPorticos.toFixed(2)} m`} />
            <Dato
              titulo="Verifica"
              valor={mostrado.verifica ? 'sí, todo' : 'no'}
              color={mostrado.verifica ? 'text-emerald-700' : 'text-red-600'}
            />
          </div>

          {mostrado.advertencias.length > 0 && (
            <ul className="mb-4 space-y-1 rounded-lg bg-red-50 p-3 text-red-800 text-xs">
              {mostrado.advertencias.map((a, i) => <li key={i}>• {a}</li>)}
            </ul>
          )}

          {/* ── Las cargas ── */}
          <Seccion titulo="Las cargas y de dónde salen">
            <ul className="space-y-1 text-slate-600 text-xs">
              {mostrado.cargas.detalle.map((d, i) => <li key={i}>• {d}</li>)}
              {mostrado.viento.detalle.map((d, i) => <li key={`v${i}`}>• {d}</li>)}
            </ul>
            <p className="mt-2 font-semibold text-slate-500 text-xs">
              Combinaciones verificadas ({mostrado.combinaciones.length})
            </p>
            <ul className="mt-1 space-y-1 text-slate-600 text-xs">
              {mostrado.combinaciones.map((c, i) => (
                <li key={i}><span className="font-mono">{c.nombre}</span> — {c.porque}</li>
              ))}
            </ul>
          </Seccion>

          {/* ── Los elementos dimensionados ── */}
          <Seccion titulo="Los perfiles y por qué">
            <div className="space-y-2">
              {mostrado.elementos.map((e) => (
                <div key={e.rol} className="rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setAbierto(abierto === e.rol ? null : e.rol)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left hover:bg-slate-50"
                  >
                    {abierto === e.rol
                      ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                      : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
                    <span className="font-semibold text-brand-ink text-sm">{e.rol}</span>
                    <span className="font-mono text-slate-700 text-sm">{e.seccion.nombre}</span>
                    {e.impuesto && (
                      <span className="rounded bg-violet-50 px-2 py-0.5 font-semibold text-violet-700 text-xs">
                        impuesto
                      </span>
                    )}
                    <span className="text-slate-400 text-xs">
                      ×{e.cantidad} · {(e.largoMm / 1000).toFixed(2)} m · {cantidad(e.pesoKg)} kg
                    </span>
                    <span className={`ml-auto font-bold text-sm ${colorRelacion(e.relacionMaxima)}`}>
                      {e.relacionMaxima.toFixed(2)}
                    </span>
                  </button>

                  {abierto === e.rol && (
                    <div className="border-slate-100 border-t p-3">
                      <p className="mb-2 text-slate-500 text-xs">{e.funcion}</p>
                      <p className="mb-3 text-slate-600 text-xs">
                        Gobierna <strong>{e.determinante}</strong> con la combinación{' '}
                        <span className="font-mono">{e.combinacion}</span>.
                        Acero {e.acero.nombre} (Fy = {e.acero.fy} MPa).
                      </p>
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-left text-slate-400">
                            <th className="pb-1">Verificación</th>
                            <th className="pb-1 pl-3">Artículo</th>
                            <th className="whitespace-nowrap pb-1 pl-3 text-right">Demanda</th>
                            <th className="whitespace-nowrap pb-1 pl-3 text-right">Capacidad</th>
                            <th className="pb-1 pl-3 text-right">D/C</th>
                          </tr>
                        </thead>
                        <tbody>
                          {e.verificaciones.map((v, i) => (
                            <tr key={i} className="border-slate-100 border-t align-top">
                              <td className="py-1.5 pr-2">
                                <span className="font-semibold text-brand-ink">{v.concepto}</span>
                                <p className="mt-0.5 text-slate-500">{v.detalle}</p>
                              </td>
                              <td className="py-1.5 pl-3 text-slate-500">{v.articulo}</td>
                              <td className="whitespace-nowrap py-1.5 pl-3 text-right text-slate-600">
                                {v.demanda.toLocaleString('es-AR', { maximumFractionDigits: 2 })} {v.unidad}
                              </td>
                              <td className="whitespace-nowrap py-1.5 pl-3 text-right text-slate-600">
                                {v.capacidad.toLocaleString('es-AR', { maximumFractionDigits: 2 })} {v.unidad}
                              </td>
                              <td className={`py-1.5 pl-3 text-right font-bold ${colorRelacion(v.relacion)}`}>
                                {v.relacion.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Seccion>

          {/* ── Lo que el motor supuso ── */}
          <Seccion titulo="Lo que el motor supuso, y que hay que confirmar">
            <ul className="space-y-1 text-slate-600 text-xs">
              {mostrado.supuestos.map((s, i) => <li key={i}>• {s}</li>)}
            </ul>
          </Seccion>

          {/* ── Correcciones del ingeniero ── */}
          <Seccion titulo="Imponer un perfil">
            <p className="mb-2 text-slate-500 text-xs">
              Si el criterio de la casa es otro —por unificar perfiles con otra obra, por
              stock del proveedor, por un detalle que el modelo no ve—, poné el perfil que
              corresponde con su motivo. Se verifica igual, así que si no da, se ve.
            </p>
            {correcciones.map((c, i) => (
              <div key={i} className="mb-2 grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]">
                <select
                  className={input} value={c.rol}
                  onChange={(e) => setCorrecciones(correcciones.map((x, j) => j === i ? { ...x, rol: e.target.value } : x))}
                >
                  <option value="">(elemento)</option>
                  {mostrado.elementos.map((e) => <option key={e.rol} value={e.rol}>{e.rol}</option>)}
                </select>
                <input
                  className={input} placeholder="W410x60" value={c.perfil}
                  onChange={(e) => setCorrecciones(correcciones.map((x, j) => j === i ? { ...x, perfil: e.target.value } : x))}
                />
                <input
                  className={input} placeholder="Motivo (obligatorio)" value={c.motivo}
                  onChange={(e) => setCorrecciones(correcciones.map((x, j) => j === i ? { ...x, motivo: e.target.value } : x))}
                />
                <button
                  type="button"
                  onClick={() => setCorrecciones(correcciones.filter((_, j) => j !== i))}
                  className="rounded-lg px-3 text-slate-400 text-sm hover:bg-slate-100"
                >quitar</button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setCorrecciones([...correcciones, { rol: '', perfil: '', motivo: '' }])}
              className="font-semibold text-brand text-xs hover:underline"
            >+ imponer un perfil</button>
          </Seccion>

          {/* ── Acciones ── */}
          <div className="mt-5 flex flex-wrap gap-2 border-slate-200 border-t pt-4">
            <button
              type="button"
              onClick={() => void guardarVersion()}
              disabled={guardando}
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 font-semibold text-sm text-white disabled:opacity-50"
            >
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calculator className="h-4 w-4" />}
              Guardar como versión {(historial[0]?.version ?? 0) + 1}
            </button>
            {guardado && (
              <a
                href={`/api/calculo/memoria?proyectoId=${proyectoId}&version=${guardado.version}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-600 text-sm hover:bg-slate-50"
              >
                <FileText className="h-4 w-4" />
                Memoria de cálculo (PDF)
              </a>
            )}
          </div>
        </>
      )}

      {/* ── La comprobación técnica ── */}
      {guardado && guardado.estado === 'borrador' && (
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h4 className="mb-1 flex items-center gap-2 font-bold text-brand-ink text-sm">
            <ShieldCheck className="h-4 w-4 text-slate-400" />
            Comprobación técnica
          </h4>
          <p className="mb-3 text-slate-500 text-xs">
            Este cálculo es una propuesta del motor hasta que un ingeniero lo verifique.
            Quedan asentados el nombre y la matrícula, porque la pregunta que alguien va a
            hacer dentro de dos años no es qué perfil se puso: es quién dijo que servía.
          </p>
          {!guardado.verifica && (
            <p className="mb-3 rounded-lg bg-red-50 p-2 text-red-700 text-xs">
              Esta versión tiene elementos que no verifican, así que no se puede dar por
              buena. Corregí los perfiles o el esquema y guardá otra versión.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-3">
            <input className={input} placeholder="Nombre y apellido" value={firmaNombre}
              onChange={(e) => setFirmaNombre(e.target.value)} />
            <input className={input} placeholder="Matrícula profesional" value={firmaMatricula}
              onChange={(e) => setFirmaMatricula(e.target.value)} />
            <input className={input} placeholder="Observaciones" value={firmaObs}
              onChange={(e) => setFirmaObs(e.target.value)} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void firmar(false)}
              disabled={guardando || !guardado.verifica}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-sm text-white disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" /> Verificar el cálculo
            </button>
            <button
              type="button"
              onClick={() => void firmar(true)}
              disabled={guardando}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-600 text-sm disabled:opacity-50"
            >
              <XCircle className="h-4 w-4" /> Rechazar, con el motivo en observaciones
            </button>
          </div>
        </div>
      )}

      {guardado && guardado.estado === 'verificado' && (
        <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <h4 className="mb-1 font-bold text-emerald-900 text-sm">
            Cálculo verificado: ya se puede generar el despiece
          </h4>
          <p className="mb-3 text-emerald-800 text-xs">
            Los materiales de la orden salen de los perfiles que este cálculo eligió, con
            el largo de cada pieza. Lo que esté cargado ahora se reemplaza.
          </p>
          {guardado.observaciones && (
            <p className="mb-3 text-emerald-800 text-xs">
              Observaciones del verificador: {guardado.observaciones}
            </p>
          )}
          <button
            type="button"
            onClick={() => void generarDespiece()}
            disabled={guardando}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-sm text-white disabled:opacity-50"
          >
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Generar el despiece de la orden
          </button>
        </div>
      )}

      {/* ── Historial ── */}
      {historial.length > 1 && (
        <Seccion titulo={`Versiones anteriores (${historial.length - 1})`}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400">
                <th className="pb-1">v</th>
                <th className="pb-1">Estado</th>
                <th className="pb-1 text-right">kg</th>
                <th className="pb-1 text-right">kg/m²</th>
                <th className="pb-1">Quién</th>
                <th className="pb-1">Correcciones</th>
              </tr>
            </thead>
            <tbody>
              {historial.slice(1).map((h) => (
                <tr key={h.id} className="border-slate-100 border-t">
                  <td className="py-1.5">{h.version}</td>
                  <td className="py-1.5">{h.estado}</td>
                  <td className="py-1.5 text-right">{cantidad(h.peso_estructura_kg)}</td>
                  <td className="py-1.5 text-right">{h.kg_por_m2}</td>
                  <td className="py-1.5 text-slate-500">
                    {h.verificado_nombre || '—'}
                    {h.verificado_matricula ? ` (${h.verificado_matricula})` : ''}
                  </td>
                  <td className="py-1.5 text-slate-500">
                    {h.correcciones?.length
                      ? h.correcciones.map((c) => `${c.rol}: ${c.perfil}`).join('; ')
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Seccion>
      )}
    </div>
  )
}

function Dato({ titulo, valor, color }: { titulo: string; valor: string; color?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-slate-400 text-xs">{titulo}</p>
      <p className={`font-bold text-sm ${color ?? 'text-brand-ink'}`}>{valor}</p>
    </div>
  )
}

function Seccion({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <div className="mt-3 rounded-xl border border-slate-200">
      <button
        type="button"
        onClick={() => setAbierto(!abierto)}
        className="flex w-full items-center gap-2 p-3 text-left font-semibold text-brand-ink text-sm hover:bg-slate-50"
      >
        {abierto ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
        {titulo}
      </button>
      {abierto && <div className="border-slate-100 border-t p-3">{children}</div>}
    </div>
  )
}
