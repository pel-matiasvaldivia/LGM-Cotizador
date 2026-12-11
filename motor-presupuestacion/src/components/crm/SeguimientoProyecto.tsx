'use client'

// Seguimiento comercial dentro del proyecto: vendedor a cargo, oportunidad
// perdida (con motivo) y registro rápido de contactos.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Handshake } from 'lucide-react'
import RegistrarContacto from './RegistrarContacto'

const MOTIVOS = [
  'Precio', 'Plazo de entrega', 'Eligió a la competencia', 'Postergó o canceló la obra',
  'Sin respuesta del cliente', 'Financiación', 'Otro',
]

const input = 'border border-gray-200 rounded-lg px-2.5 py-1.5 text-sm bg-white text-brand-ink focus:ring-2 focus:ring-brand outline-none'

export default function SeguimientoProyecto({
  proyectoId, clienteId, responsableId, perdidoAt, motivoPerdida, ganado,
}: {
  proyectoId: string
  clienteId: string | null
  responsableId: string | null
  perdidoAt: string | null
  motivoPerdida: string | null
  ganado: boolean
}) {
  const [vendedores, setVendedores] = useState<Array<{ id: string; nombre: string }>>([])
  const [estado, setEstado] = useState({ responsable_id: responsableId, perdido_at: perdidoAt, motivo_perdida: motivoPerdida })
  const [motivo, setMotivo] = useState(MOTIVOS[0])
  const [detalle, setDetalle] = useState('')
  const [marcando, setMarcando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  useEffect(() => {
    void fetch('/api/crm/vendedores').then((r) => r.json()).then((d) => setVendedores(d.vendedores || []))
  }, [])

  async function enviar(body: object) {
    const res = await fetch('/api/crm/oportunidad', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proyectoId, ...body }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setAviso(data.error || 'No se pudo guardar'); return }
    setAviso(null)
    setEstado(data)
    setMarcando(false)
  }

  return (
    <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm mb-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <span className="flex items-center gap-2 text-slate-400 text-xs font-semibold uppercase tracking-wide">
          <Handshake className="w-4 h-4" /> Seguimiento comercial
        </span>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {clienteId && (
            <Link href={`/crm/clientes/${clienteId}`} className="text-brand font-semibold hover:underline">Ficha del cliente →</Link>
          )}
          <select className={input} value={estado.responsable_id ?? ''} onChange={(e) => enviar({ responsable_id: e.target.value || null })}>
            <option value="">Sin vendedor</option>
            {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          </select>
          {ganado ? (
            <span className="text-xs font-bold px-2 py-1 rounded-full bg-emerald-100 text-emerald-700">Venta ganada</span>
          ) : estado.perdido_at ? (
            <>
              <span className="text-xs font-bold px-2 py-1 rounded-full bg-red-50 text-red-700">Perdida · {estado.motivo_perdida}</span>
              <button onClick={() => enviar({ perdido: false })} className="text-xs text-slate-500 hover:text-brand underline">Reabrir</button>
            </>
          ) : (
            <button onClick={() => setMarcando(!marcando)} className="text-xs text-slate-500 hover:text-red-600 underline">
              Marcar como perdida
            </button>
          )}
        </div>
      </div>

      {marcando && (
        <div className="flex flex-wrap items-center gap-2 mb-4 bg-red-50/50 rounded-lg p-3">
          <select className={input} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            {MOTIVOS.map((m) => <option key={m}>{m}</option>)}
          </select>
          <input className={`${input} flex-1 min-w-[180px]`} placeholder="Detalle (opcional): ej. otra empresa cotizó 12% menos"
            value={detalle} onChange={(e) => setDetalle(e.target.value)} />
          <button onClick={() => enviar({ perdido: true, motivo: detalle.trim() ? `${motivo}: ${detalle.trim()}` : motivo })}
            className="text-sm bg-red-600 text-white rounded-lg px-3 py-1.5 font-semibold hover:bg-red-700">Confirmar</button>
        </div>
      )}
      {aviso && <p className="text-sm text-red-600 mb-3">{aviso}</p>}

      {clienteId ? (
        <RegistrarContacto clienteId={clienteId} proyectoId={proyectoId} onGuardado={() => setAviso(null)} />
      ) : (
        <p className="text-sm text-slate-400">Este proyecto no tiene ficha de cliente.</p>
      )}
    </div>
  )
}
