'use client'

// Clientes del CRM con su último contacto y la próxima acción, y la agenda de
// seguimientos pendientes (lo vencido arriba, en rojo).

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, Check, Plus, Search, X } from 'lucide-react'
import { fecha, urgencia } from './formato'

interface ClienteFila {
  id: string
  nombre: string
  razon_social: string | null
  cuit: string | null
  email: string | null
  telefono: string | null
  localidad: string | null
  responsable: string | null
  proyectos: number
  ganados: number
  ultimo_contacto: string | null
  proxima_accion: string | null
  proxima_fecha: string | null
}
interface AgendaItem {
  actividad_id: string
  cliente_id: string
  cliente: string
  proyecto_codigo: string | null
  accion: string
  fecha: string | null
  responsable: string | null
}
interface Vendedor { id: string; nombre: string }

const COLOR_URGENCIA = {
  vencida: 'text-red-700 bg-red-50',
  hoy: 'text-amber-800 bg-amber-50',
  proxima: 'text-slate-600 bg-slate-50',
} as const

const input = 'border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white text-brand-ink focus:ring-2 focus:ring-brand focus:border-transparent outline-none'

export default function ClientesCrm() {
  const [clientes, setClientes] = useState<ClienteFila[]>([])
  const [agenda, setAgenda] = useState<AgendaItem[]>([])
  const [vendedores, setVendedores] = useState<Vendedor[]>([])
  const [q, setQ] = useState('')
  const [responsable, setResponsable] = useState('')
  const [mias, setMias] = useState(false)
  const [nuevo, setNuevo] = useState(false)
  const [cargando, setCargando] = useState(true)

  const cargarClientes = useCallback(async (texto: string, resp: string) => {
    const params = new URLSearchParams()
    if (texto) params.set('q', texto)
    if (resp) params.set('responsable', resp)
    const res = await fetch(`/api/crm/clientes?${params}`)
    const data = await res.json()
    setClientes(data.clientes || [])
    setCargando(false)
  }, [])

  const cargarAgenda = useCallback(async (soloMias: boolean) => {
    const res = await fetch(`/api/crm/actividades${soloMias ? '?mias=1' : ''}`)
    const data = await res.json()
    setAgenda(data.agenda || [])
  }, [])

  useEffect(() => {
    void fetch('/api/crm/vendedores').then((r) => r.json()).then((d) => setVendedores(d.vendedores || []))
  }, [])
  useEffect(() => {
    const t = setTimeout(() => { void cargarClientes(q, responsable) }, 250)
    return () => clearTimeout(t)
  }, [q, responsable, cargarClientes])
  useEffect(() => {
    // El estado se actualiza al llegar la respuesta.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargarAgenda(mias)
  }, [mias, cargarAgenda])

  async function hecha(id: string) {
    await fetch('/api/crm/actividades', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, proxima_hecha: true }),
    })
    await Promise.all([cargarAgenda(mias), cargarClientes(q, responsable)])
  }

  const vencidas = agenda.filter((a) => urgencia(a.fecha) === 'vencida').length

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Clientes */}
      <div className="lg:col-span-2">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={`${input} w-full pl-9`} placeholder="Buscar por nombre, razón social, CUIT o email"
              value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className={input} value={responsable} onChange={(e) => setResponsable(e.target.value)}>
            <option value="">Todos los vendedores</option>
            {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          </select>
          <button onClick={() => setNuevo(true)}
            className="flex items-center gap-1.5 bg-brand text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-brand-hover">
            <Plus className="w-4 h-4" /> Nuevo cliente
          </button>
        </div>

        {nuevo && <NuevoCliente onCerrar={() => setNuevo(false)} onCreado={(id) => { window.location.href = `/crm/clientes/${id}` }} />}

        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase tracking-wide">
              <tr>
                <th className="px-4 py-2 text-left font-semibold">Cliente</th>
                <th className="px-3 py-2 text-left font-semibold">Vendedor</th>
                <th className="px-3 py-2 text-center font-semibold">Proyectos</th>
                <th className="px-3 py-2 text-left font-semibold">Último contacto</th>
                <th className="px-3 py-2 text-left font-semibold">Próxima acción</th>
              </tr>
            </thead>
            <tbody>
              {cargando ? (
                <tr><td colSpan={5} className="py-8 text-center text-slate-400">Cargando…</td></tr>
              ) : clientes.length === 0 ? (
                <tr><td colSpan={5} className="py-8 text-center text-slate-400">Sin clientes para ese filtro.</td></tr>
              ) : clientes.map((c) => {
                const u = urgencia(c.proxima_fecha)
                return (
                  <tr key={c.id} className="border-t border-gray-50 hover:bg-slate-50/60">
                    <td className="px-4 py-2.5">
                      <Link href={`/crm/clientes/${c.id}`} className="font-semibold text-brand-ink hover:text-brand">{c.nombre}</Link>
                      <p className="text-xs text-slate-400">
                        {[c.razon_social, c.cuit, c.localidad].filter(Boolean).join(' · ') || c.email || ''}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{c.responsable ?? <span className="text-slate-300">Sin asignar</span>}</td>
                    <td className="px-3 py-2.5 text-center">
                      {c.proyectos}
                      {c.ganados > 0 && <span className="ml-1 text-xs text-emerald-700">({c.ganados} ganado{c.ganados > 1 ? 's' : ''})</span>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500">{fecha(c.ultimo_contacto)}</td>
                    <td className="px-3 py-2.5">
                      {c.proxima_accion ? (
                        <span className={`inline-block rounded px-2 py-0.5 text-xs ${u ? COLOR_URGENCIA[u] : ''}`}>
                          {c.proxima_fecha ? `${fecha(c.proxima_fecha)} · ` : ''}{c.proxima_accion}
                        </span>
                      ) : <span className="text-xs text-slate-300">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Agenda */}
      <div>
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="flex items-center gap-2 font-bold text-brand-ink">
              <CalendarClock className="w-4 h-4 text-brand" /> Agenda de seguimiento
            </h2>
            <div className="flex text-xs bg-slate-100 rounded-lg p-0.5">
              <button onClick={() => setMias(false)} className={`px-2 py-1 rounded-md ${!mias ? 'bg-white shadow-sm font-semibold' : 'text-slate-500'}`}>Todas</button>
              <button onClick={() => setMias(true)} className={`px-2 py-1 rounded-md ${mias ? 'bg-white shadow-sm font-semibold' : 'text-slate-500'}`}>Mías</button>
            </div>
          </div>
          {vencidas > 0 && (
            <p className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-2 mb-3">
              {vencidas} seguimiento{vencidas > 1 ? 's' : ''} vencido{vencidas > 1 ? 's' : ''}.
            </p>
          )}
          {agenda.length === 0 ? (
            <p className="text-sm text-slate-400 py-4 text-center">Nada pendiente.</p>
          ) : (
            <ul className="space-y-2">
              {agenda.map((a) => {
                const u = urgencia(a.fecha)
                return (
                  <li key={a.actividad_id} className={`rounded-lg px-3 py-2 ${u ? COLOR_URGENCIA[u] : 'bg-slate-50'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">
                          {a.fecha ? fecha(a.fecha) : 'Sin fecha'}{u === 'vencida' ? ' · vencida' : u === 'hoy' ? ' · hoy' : ''}
                        </p>
                        <p className="text-sm text-brand-ink">{a.accion}</p>
                        <Link href={`/crm/clientes/${a.cliente_id}`} className="text-xs text-slate-500 hover:text-brand">
                          {a.cliente}{a.proyecto_codigo ? ` · ${a.proyecto_codigo}` : ''}{a.responsable ? ` · ${a.responsable}` : ''}
                        </Link>
                      </div>
                      <button onClick={() => hecha(a.actividad_id)} title="Marcar como hecha"
                        className="shrink-0 rounded-md p-1 text-slate-400 hover:text-emerald-700 hover:bg-white">
                        <Check className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

function NuevoCliente({ onCerrar, onCreado }: { onCerrar: () => void; onCreado: (id: string) => void }) {
  const [f, setF] = useState({ nombre: '', razon_social: '', cuit: '', email: '', telefono: '', localidad: '', rubro: '' })
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar(e: React.FormEvent) {
    e.preventDefault()
    setGuardando(true)
    const res = await fetch('/api/crm/clientes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(f),
    })
    const data = await res.json().catch(() => ({}))
    setGuardando(false)
    if (!res.ok) { setError(data.error || 'No se pudo crear'); return }
    onCreado(data.cliente.id)
  }

  const campo = (k: keyof typeof f, placeholder: string) => (
    <input className={input} placeholder={placeholder} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  )

  return (
    <form onSubmit={guardar} className="bg-white rounded-xl border border-brand-line shadow-sm p-4 mb-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-bold text-brand-ink">Nuevo cliente o prospecto</h3>
        <button type="button" onClick={onCerrar} className="text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {campo('nombre', 'Nombre *')}
        {campo('razon_social', 'Razón social')}
        {campo('cuit', 'CUIT')}
        {campo('email', 'Email')}
        {campo('telefono', 'Teléfono')}
        {campo('localidad', 'Localidad')}
        {campo('rubro', 'Rubro / industria')}
      </div>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      <button disabled={guardando || !f.nombre.trim()} className="mt-3 bg-brand text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-brand-hover disabled:opacity-40">
        Crear cliente
      </button>
    </form>
  )
}
