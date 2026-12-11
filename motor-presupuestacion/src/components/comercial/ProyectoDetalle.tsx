'use client'

import { useState } from 'react'
import { Download, FileText, Calculator, Loader2, ArrowLeft, User, MapPin, Building2, Send, Box, Truck, Plus, Trash2, Pencil, Check, X, Paperclip, Factory, Ruler } from 'lucide-react'
import Link from 'next/link'
import AgregarItemModal from './AgregarItemModal'
import CierreVenta, { type ContratoRow, type OrdenRow } from './CierreVenta'
import CircuitoProduccion from '@/components/produccion/CircuitoProduccion'
import CalculoEstructural from '@/components/produccion/CalculoEstructural'
import PanelTekla from '@/components/produccion/PanelTekla'
import type { Vista } from '@/lib/permisos'
import SeguimientoProyecto from '@/components/crm/SeguimientoProyecto'

type Tab = 'base0' | 'cliente' | 'estructura'

export default function ProyectoDetalle({
  proyecto,
  datosTecnicos,
  initialItems,
  initialResumen,
  documentos = [],
  initialContrato = null,
  initialOrden = null,
  vistas,
}: {
  proyecto: any
  datosTecnicos: any
  initialItems: any[]
  initialResumen: any
  documentos?: any[]
  initialContrato?: ContratoRow | null
  initialOrden?: OrdenRow | null
  /** Lo que le toca ver a quien mira, según sus sectores (lib/permisos). Sin
   *  'ventas' el servidor ni siquiera manda los ítems con sus costos. */
  vistas: Vista[]
}) {
  const ve = (v: Vista) => vistas.includes(v)
  const [tab, setTab] = useState<Tab>(ve('ventas') ? 'base0' : 'estructura')
  const [items, setItems] = useState<any[]>(initialItems)
  const [resumen, setResumen] = useState<any>(initialResumen)
  const [downloading, setDownloading] = useState(false)
  const [downloadingCad, setDownloadingCad] = useState<'dxf' | 'ifc' | null>(null)
  const [downloadingFlexxus, setDownloadingFlexxus] = useState(false)
  const [recalculating, setRecalculating] = useState(false)
  const [distanciaKm, setDistanciaKm] = useState<number>(Number(datosTecnicos?.distancia_obra_km) || 0)
  const [calcDist, setCalcDist] = useState(false)
  const [distMsg, setDistMsg] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [savingItem, setSavingItem] = useState(false)
  const [estado, setEstado] = useState<string>(proyecto.estado)
  const [enviando, setEnviando] = useState(false)

  // Edición de la dirección exacta de la obra (los clientes rara vez la cargan bien)
  const [ubicacion, setUbicacion] = useState<string>(proyecto.ubicacion || '')
  const [editUbic, setEditUbic] = useState(false)
  const [ubicDraft, setUbicDraft] = useState<string>(proyecto.ubicacion || '')
  const [savingUbic, setSavingUbic] = useState(false)

  // Edición inline de una línea del presupuesto (cantidad / material / mano de obra)
  const [editItemId, setEditItemId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<{ cantidad: string; material: string; mo: string }>({ cantidad: '', material: '', mo: '' })
  const [savingEdit, setSavingEdit] = useState(false)

  const startEditItem = (item: any) => {
    setEditItemId(item.id)
    setEditDraft({
      cantidad: String(item.cantidad ?? 0),
      material: String(item.costo_material_usd ?? 0),
      mo: String(item.costo_mo_usd ?? 0),
    })
  }

  const saveEditItem = async () => {
    if (!editItemId) return
    setSavingEdit(true)
    try {
      const res = await fetch('/api/proyectos/items', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editItemId,
          cantidad: Number(editDraft.cantidad) || 0,
          costoMaterialUsd: Number(editDraft.material) || 0,
          costoMoUsd: Number(editDraft.mo) || 0,
        }),
      })
      const data = await res.json()
      if (!res.ok || data.error) { alert(data.error || 'No se pudo guardar el ítem'); return }
      if (data.items) setItems(data.items)
      if (data.resumen) setResumen(data.resumen)
      setEditItemId(null)
    } finally {
      setSavingEdit(false)
    }
  }

  const saveUbicacion = async () => {
    setSavingUbic(true)
    try {
      const res = await fetch('/api/proyectos/update', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proyectoId: proyecto.id, ubicacion: ubicDraft }),
      })
      const data = await res.json()
      if (!res.ok || data.error) { alert(data.error || 'No se pudo actualizar la dirección'); return }
      setUbicacion(ubicDraft.trim())
      setEditUbic(false)
    } finally {
      setSavingUbic(false)
    }
  }

  // Agrega un ítem manual (desde la biblioteca de precios o a medida).
  const addItem = async (payload: Record<string, unknown>) => {
    setSavingItem(true)
    try {
      const res = await fetch('/api/proyectos/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proyectoId: proyecto.id, ...payload }),
      })
      const data = await res.json()
      if (data.error) { alert(data.error); return }
      if (data.items) setItems(data.items)
      if (data.resumen) setResumen(data.resumen)
      setShowAdd(false)
    } finally {
      setSavingItem(false)
    }
  }

  const removeItem = async (id: string) => {
    if (!confirm('¿Eliminar este ítem del presupuesto?')) return
    const res = await fetch(`/api/proyectos/items?id=${id}`, { method: 'DELETE' })
    const data = await res.json()
    if (data.error) { alert(data.error); return }
    if (data.items) setItems(data.items)
    if (data.resumen) setResumen(data.resumen)
  }

  // Envía el presupuesto al cliente: cambia el estado a 'enviado', lo que
  // habilita en el portal del cliente la vista del precio y la descarga del PDF.
  const handleEnviar = async () => {
    if (items.length === 0) { alert('Calculá el presupuesto antes de enviarlo.'); return }
    if (estado === 'borrador' && !confirm('¿Enviar el presupuesto al cliente? Podrá verlo y descargarlo desde su portal.')) return
    setEnviando(true)
    try {
      const res = await fetch('/api/proyectos/estado', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proyectoId: proyecto.id, estado: 'enviado' }),
      })
      const data = await res.json()
      if (!res.ok || data.error) { alert(data.error || 'No se pudo enviar'); return }
      setEstado('enviado')
    } finally {
      setEnviando(false)
    }
  }

  const handleCalcularDistancia = async () => {
    setCalcDist(true)
    setDistMsg(null)
    try {
      const res = await fetch(`/api/distancia?proyectoId=${proyecto.id}`)
      const data = await res.json()
      if (!res.ok) {
        setDistMsg(data.error || 'No se pudo calcular la distancia.')
        return
      }
      setDistanciaKm(data.km)
      const fuente = data.fuente === 'estimada' ? ' (estimada)' : ''
      setDistMsg(`${data.km} km${fuente}. Recalculá para aplicar el flete.`)
    } catch {
      setDistMsg('No se pudo calcular la distancia. Cargala a mano.')
    } finally {
      setCalcDist(false)
    }
  }

  const handleRecalculate = async () => {
    if (!datosTecnicos) return
    setRecalculating(true)
    try {
      const dt = {
        superficie_m2: datosTecnicos.superficie,
        tipologia: datosTecnicos.tipologia,
        tipo_cubierta: datosTecnicos.tipo_cubierta,
        incluye_fabricacion: datosTecnicos.incluye_fabricacion,
        incluye_montaje: datosTecnicos.incluye_montaje,
        incluye_cubierta: datosTecnicos.incluye_cubierta,
        incluye_cerramiento_lateral: datosTecnicos.incluye_cerramiento_lateral,
        incluye_portones: datosTecnicos.incluye_portones,
        incluye_piso_industrial: datosTecnicos.incluye_piso,
        incluye_instalacion_electrica: datosTecnicos.incluye_electrica,
        incluye_instalacion_sanitaria: datosTecnicos.incluye_sanitaria,
        cantidad_portones: datosTecnicos.cantidad_portones,
        distancia_obra_km: distanciaKm,
      }
      const res = await fetch('/api/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proyectoId: proyecto.id, datosTecnicos: dt }),
      })
      const data = await res.json()
      if (data.items) setItems(data.items)
      if (data.resumen) setResumen(data.resumen)
    } finally {
      setRecalculating(false)
    }
  }

  const handleDownloadPDF = async () => {
    setDownloading(true)
    try {
      const res = await fetch(`/api/export?proyectoId=${proyecto.id}`)
      if (!res.ok) throw new Error('Error generando PDF')
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `R04_${proyecto.codigo}.pdf`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      alert('Error generando PDF: ' + err.message)
    } finally {
      setDownloading(false)
    }
  }

  const handleDownloadFlexxus = async () => {
    setDownloadingFlexxus(true)
    try {
      const res = await fetch(`/api/export/flexxus?proyectoId=${proyecto.id}`)
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Error generando CSV Flexxus')
      }
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `flexxus_${proyecto.codigo}.csv`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      alert(err.message)
    } finally {
      setDownloadingFlexxus(false)
    }
  }

  const handleDownloadCad = async (formato: 'dxf' | 'ifc') => {
    setDownloadingCad(formato)
    try {
      const res = await fetch(`/api/export/cad?proyectoId=${proyecto.id}&formato=${formato}`)
      if (!res.ok) throw new Error(`Error generando ${formato.toUpperCase()}`)
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${proyecto.codigo}.${formato}`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      alert(err.message)
    } finally {
      setDownloadingCad(null)
    }
  }

  const usd = (n: number) => 'USD ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const pct = (n: number) => (Number(n || 0) * 100).toLocaleString('es-AR', { maximumFractionDigits: 2 }) + '%'
  const r = resumen || {}
  const totalMaterial = items.reduce((s, i) => s + (i.costo_material_usd || 0), 0)
  const totalMO = items.reduce((s, i) => s + (i.costo_mo_usd || 0), 0)
  const totalCostoUSD = r.costoDirectoUsd ?? items.reduce((s, i) => s + (i.costo_total_usd || 0), 0)
  // Factor para distribuir el precio de venta (cascada) por línea en la vista cliente
  const markup = r.costoDirectoUsd ? (r.totalSinIvaUsd || 0) / r.costoDirectoUsd : 1

  const estadoColors: Record<string, string> = {
    borrador:    'bg-slate-100 text-slate-600',
    enviado:     'bg-blue-100 text-blue-700',
    preaprobado: 'bg-amber-100 text-amber-700',
    contrato:    'bg-purple-100 text-purple-700',
    aprobado:    'bg-emerald-100 text-emerald-700',
    produccion:  'bg-brand-soft text-brand',
  }

  const estadoLabels: Record<string, string> = {
    borrador:    'Borrador',
    enviado:     'Enviado',
    preaprobado: 'Preaprobado',
    contrato:    'Contrato a firmar',
    aprobado:    'Contrato firmado',
    produccion:  'En producción',
  }

  return (
    <div className="max-w-6xl mx-auto p-6">

      {/* Cabecera */}
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-4">
          <Link href={ve('proyectos') ? '/proyectos' : '/produccion'} className="text-slate-400 hover:text-brand-ink transition-colors">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold text-brand-ink">{proyecto.codigo}</h1>
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${estadoColors[estado] || 'bg-gray-100 text-gray-700'}`}>
                {estadoLabels[estado] ?? estado}
              </span>
            </div>
            <p className="text-slate-500 text-sm mt-0.5">
              {new Date(proyecto.created_at).toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {ve('calculo') && (<>
          <button
            onClick={() => handleDownloadCad('dxf')}
            disabled={downloadingCad !== null}
            title="Planta + sección para AutoCAD (.dxf)"
            className="flex items-center gap-2 bg-white text-brand-ink border border-gray-200 px-4 py-2.5 rounded-xl font-bold hover:border-brand-ink transition-all disabled:opacity-40"
          >
            {downloadingCad === 'dxf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            AutoCAD
          </button>
          <button
            onClick={() => handleDownloadCad('ifc')}
            disabled={downloadingCad !== null}
            title="Modelo 3D de referencia para Tekla (.ifc)"
            className="flex items-center gap-2 bg-white text-brand-ink border border-gray-200 px-4 py-2.5 rounded-xl font-bold hover:border-brand-ink transition-all disabled:opacity-40"
          >
            {downloadingCad === 'ifc' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Box className="w-4 h-4" />}
            Tekla
          </button>
          </>)}
          {ve('ventas') && (<>
          <button
            onClick={handleDownloadFlexxus}
            disabled={downloadingFlexxus || items.length === 0}
            title="Exportar presupuesto a Flexxus (CSV por rubro/subrubro)"
            className="flex items-center gap-2 bg-white text-brand-ink border border-gray-200 px-4 py-2.5 rounded-xl font-bold hover:border-brand-ink transition-all disabled:opacity-40"
          >
            {downloadingFlexxus ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            Flexxus
          </button>
          <button
            onClick={handleDownloadPDF}
            disabled={downloading || items.length === 0}
            className="flex items-center gap-2 bg-brand text-white px-5 py-2.5 rounded-xl font-bold hover:bg-brand-hover transition-all disabled:opacity-40 shadow-md shadow-brand-line"
          >
            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Descargar R-04
          </button>
          </>)}
        </div>
      </div>

      {/* Datos del cliente y proyecto */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <div className="flex items-center gap-2 text-slate-400 mb-3">
            <User className="w-4 h-4" />
            <span className="text-xs font-semibold uppercase tracking-wide">Cliente</span>
          </div>
          <p className="font-bold text-brand-ink text-lg">{proyecto.cliente}</p>
          {proyecto.razon_social && <p className="text-sm text-slate-500">{proyecto.razon_social}</p>}
          {proyecto.dni && <p className="text-xs text-slate-400 mt-1">CUIT/DNI: {proyecto.dni}</p>}
          {proyecto.domicilio_fiscal && (
            <p className="text-xs text-slate-400">{proyecto.domicilio_fiscal}</p>
          )}
          {proyecto.email && <p className="text-xs text-slate-400">{proyecto.email}</p>}
          {proyecto.telefono && <p className="text-xs text-slate-400">{proyecto.telefono}</p>}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <div className="flex items-center gap-2 text-slate-400 mb-3">
            <Building2 className="w-4 h-4" />
            <span className="text-xs font-semibold uppercase tracking-wide">Estructura</span>
          </div>
          {datosTecnicos ? (
            <>
              <p className="font-bold text-brand-ink text-lg">{datosTecnicos.tipologia?.replace(/_/g, ' ')}</p>
              <p className="text-sm text-slate-500">{datosTecnicos.ancho}m × {datosTecnicos.largo}m × {datosTecnicos.altura_libre}m alt.</p>
              <p className="text-sm font-semibold text-slate-600 mt-1">{datosTecnicos.superficie} m²</p>
              <p className="text-xs text-slate-400 mt-1">{datosTecnicos.tipo_cubierta?.replace(/_/g, ' ')}</p>
            </>
          ) : (
            <p className="text-sm text-slate-400">Sin datos técnicos</p>
          )}
        </div>

        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <div className="flex items-center justify-between gap-2 text-slate-400 mb-3">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4" />
              <span className="text-xs font-semibold uppercase tracking-wide">Ubicación</span>
            </div>
            {!editUbic && ve('ventas') && (
              <button
                onClick={() => { setUbicDraft(ubicacion); setEditUbic(true) }}
                title="Editar la dirección exacta de la obra"
                className="text-slate-300 hover:text-brand transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {editUbic ? (
            <div>
              <input
                type="text"
                autoFocus
                value={ubicDraft}
                onChange={(e) => setUbicDraft(e.target.value)}
                placeholder="Ej: Ruta 7 km 12, Parque Industrial, Las Heras, Mendoza"
                className="block w-full rounded-lg border border-gray-200 bg-white p-2 text-sm text-brand-ink focus:ring-2 focus:ring-brand focus:border-transparent outline-none"
              />
              <div className="flex items-center gap-2 mt-2">
                <button
                  onClick={saveUbicacion}
                  disabled={savingUbic}
                  className="flex items-center gap-1 text-xs bg-brand text-white px-3 py-1.5 rounded-lg font-semibold hover:bg-brand-hover disabled:opacity-40"
                >
                  {savingUbic ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Guardar
                </button>
                <button
                  onClick={() => setEditUbic(false)}
                  disabled={savingUbic}
                  className="flex items-center gap-1 text-xs bg-slate-100 text-slate-600 px-3 py-1.5 rounded-lg font-semibold hover:bg-slate-200 disabled:opacity-40"
                >
                  <X className="w-3.5 h-3.5" /> Cancelar
                </button>
              </div>
              <p className="text-[11px] text-slate-400 mt-2">
                Corregí la dirección real de la obra. Después podés recalcular la distancia para el flete.
              </p>
            </div>
          ) : (
            <p className="font-bold text-brand-ink">{ubicacion || '—'}</p>
          )}
          <p className="text-xs text-slate-400 mt-2">Canal: <span className="capitalize">{proyecto.canal_origen?.replace(/_/g, ' ')}</span></p>
          {proyecto.observaciones && (
            <p className="text-xs text-slate-500 mt-2 italic">"{proyecto.observaciones}"</p>
          )}
        </div>
      </div>

      {/* CRM: vendedor, oportunidad perdida y contactos con el cliente. */}
      {ve('ventas') && (
        <SeguimientoProyecto
          proyectoId={proyecto.id}
          clienteId={proyecto.cliente_id ?? null}
          responsableId={proyecto.responsable_id ?? null}
          perdidoAt={proyecto.perdido_at ?? null}
          motivoPerdida={proyecto.motivo_perdida ?? null}
          ganado={['aprobado', 'produccion'].includes(estado)}
        />
      )}

      {/* Cierre de la venta: contrato → firma → orden de producción. Aparece
          cuando el presupuesto ya salió: antes de eso no hay nada que cerrar. */}
      {estado !== 'borrador' && ve('ventas') && (
        <CierreVenta
          proyectoId={proyecto.id}
          estado={estado}
          contrato={initialContrato}
          orden={initialOrden}
          ubicacionObra={ubicacion}
          onEstado={setEstado}
        />
      )}

      {/* Circuito de producción: del despiece a la entrega en obra. Aparece
          con la orden emitida, que es lo que lo habilita. */}
      {initialOrden && ve('produccion') && (
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm mb-6">
          <div className="flex items-center gap-2 text-slate-400 mb-4">
            <Factory className="w-4 h-4" />
            <span className="text-xs font-semibold uppercase tracking-wide">
              Producción · {initialOrden.numero}
            </span>
          </div>
          <CircuitoProduccion proyectoId={proyecto.id} ubicacionObra={ubicacion} />
        </div>
      )}

      {/* Documentación adjunta por el cliente */}
      {documentos.length > 0 && ve('proyectos') && (
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm mb-6">
          <div className="flex items-center gap-2 text-slate-400 mb-3">
            <Paperclip className="w-4 h-4" />
            <span className="text-xs font-semibold uppercase tracking-wide">Documentación del cliente ({documentos.length})</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {documentos.map((d) => (
              <a key={d.id} href={`/api/documentos?id=${d.id}`} target="_blank" rel="noreferrer"
                className="flex items-center gap-3 border border-gray-100 rounded-xl p-3 hover:border-brand hover:bg-brand-soft/40 transition-colors group">
                <div className="w-9 h-9 bg-slate-100 rounded-lg flex items-center justify-center shrink-0 group-hover:bg-white">
                  <FileText className="w-4 h-4 text-slate-500" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-brand-ink truncate">{d.nombre}</p>
                  <p className="text-xs text-slate-400">{formatoBytes(d.tamano_bytes)}</p>
                </div>
                <Download className="w-4 h-4 text-slate-300 group-hover:text-brand shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Tabs */}
      {(ve('ventas') || ve('calculo')) && (
      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl mb-6 w-fit">
        {ve('ventas') && (<>
        <button
          onClick={() => setTab('base0')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            tab === 'base0' ? 'bg-white text-brand-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <Calculator className="w-4 h-4" />
          Presupuesto Base 0
        </button>
        <button
          onClick={() => setTab('cliente')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            tab === 'cliente' ? 'bg-white text-brand-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <FileText className="w-4 h-4" />
          Presupuesto Cliente
        </button>
        </>)}
        {/* El cálculo vive acá, en el presupuesto, y no dentro de la orden de
            producción como estaba antes. El peso del acero ES el precio: quien
            cotiza tiene que poder verlo antes de cerrar la venta, no después
            de firmar el contrato. La firma del ingeniero sigue siendo suya. */}
        {ve('calculo') && (
        <button
          onClick={() => setTab('estructura')}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            tab === 'estructura' ? 'bg-white text-brand-ink shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <Ruler className="w-4 h-4" />
          Estructura
        </button>
        )}
      </div>
      )}

      {/* TAB: ESTRUCTURA */}
      {tab === 'estructura' && ve('calculo') && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-6">
          {/* onCambio no hace nada acá: en la orden de producción sirve para
              recargar la lista de materiales, y en el presupuesto no hay
              ninguna lista colgada del cálculo. El panel se recarga solo. */}
          <CalculoEstructural proyectoId={proyecto.id} onCambio={() => {}} />
          {/* Tekla: dibujar el modelo calculado y traer el despiece real. Cargarlo
              en la orden es de oficina técnica, que es quien firma el despiece. */}
          <PanelTekla proyectoId={proyecto.id} puedeCargar={!!initialOrden && ve('produccion')} />
        </div>
      )}

      {/* TAB: BASE 0 (INTERNO) */}
      {tab === 'base0' && ve('ventas') && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
            <div>
              <h2 className="font-bold text-brand-ink">Presupuesto Base 0 — Interno</h2>
              <p className="text-xs text-slate-400 mt-0.5">Costo real de la empresa. No se comparte con el cliente. Editá cada línea (✎) para ajustar cantidad, material o mano de obra de este proyecto.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowAdd(true)}
                className="flex items-center gap-2 text-sm bg-brand text-white px-4 py-2 rounded-lg font-semibold hover:bg-brand-hover transition-colors"
              >
                <Plus className="w-3.5 h-3.5" /> Agregar ítem
              </button>
              <button
                onClick={handleRecalculate}
                disabled={recalculating}
                className="flex items-center gap-2 text-sm bg-slate-100 text-slate-700 px-4 py-2 rounded-lg font-semibold hover:bg-slate-200 transition-colors disabled:opacity-40"
              >
                {recalculating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Calculator className="w-3.5 h-3.5" />}
                Recalcular
              </button>
            </div>
          </div>

          {/* Logística: distancia a obra para el flete */}
          <div className="px-6 py-4 border-b border-gray-100 bg-slate-50/60">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">
                  <Truck className="w-3.5 h-3.5" /> Distancia a obra
                </label>
                <div className="relative w-40">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={distanciaKm || ''}
                    onChange={(e) => setDistanciaKm(Number(e.target.value) || 0)}
                    placeholder="0"
                    className="block w-full rounded-lg border border-gray-200 bg-white p-2 pr-10 text-brand-ink focus:ring-2 focus:ring-brand focus:border-transparent outline-none"
                  />
                  <span className="absolute inset-y-0 right-3 flex items-center text-slate-400 text-sm">km</span>
                </div>
              </div>
              <button
                onClick={handleCalcularDistancia}
                disabled={calcDist}
                title="Calcula la distancia por ruta entre la ubicación base y la dirección de la obra"
                className="flex items-center gap-2 text-sm bg-white text-brand-ink border border-gray-200 px-4 py-2 rounded-lg font-semibold hover:border-brand-ink transition-colors disabled:opacity-40"
              >
                {calcDist ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
                Calcular por dirección
              </button>
              {distMsg && <p className="text-xs text-slate-500 pb-2">{distMsg}</p>}
            </div>
            <p className="text-[11px] text-slate-400 mt-2">
              El flete = viajes × distancia × tarifa (configurados en Parámetros). Podés cargar la distancia a mano o calcularla desde la dirección de la obra.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-gray-700">
              <thead className="bg-brand-ink text-white">
                <tr>
                  <th className="px-4 py-3 font-semibold">Descripción</th>
                  <th className="px-4 py-3 font-semibold text-center">Cantidad</th>
                  <th className="px-4 py-3 font-semibold text-right">Material</th>
                  <th className="px-4 py-3 font-semibold text-right">Mano de obra</th>
                  <th className="px-4 py-3 font-semibold text-right">Costo USD</th>
                  <th className="px-4 py-3 font-semibold text-right w-24">Incid.</th>
                  <th className="px-4 py-3 font-semibold text-center w-20"></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-10 text-slate-400">
                      No hay ítems calculados. Presioná <strong>Recalcular</strong> o <strong>Agregar ítem</strong>.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => {
                    const editing = editItemId === item.id
                    return (
                    <tr key={item.id || idx} className={`border-b border-gray-50 ${editing ? 'bg-brand-soft/60' : `hover:bg-slate-50 ${idx % 2 === 0 ? '' : 'bg-slate-50/50'}`}`}>
                      <td className="px-4 py-3">
                        {item.descripcion || '—'}
                        {item.origen === 'manual' && (
                          <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-brand bg-brand-soft border border-brand-line rounded px-1.5 py-0.5">manual</span>
                        )}
                      </td>
                      {editing ? (
                        <>
                          <td className="px-2 py-2">
                            <div className="flex items-center justify-center gap-1">
                              <input type="number" min={0} step="any" value={editDraft.cantidad}
                                onChange={(e) => setEditDraft((d) => ({ ...d, cantidad: e.target.value }))}
                                className="w-20 rounded-md border border-gray-200 p-1.5 text-right text-sm focus:ring-2 focus:ring-brand focus:border-transparent outline-none" />
                              <span className="text-xs text-slate-400">{item.unidad}</span>
                            </div>
                          </td>
                          <td className="px-2 py-2">
                            <input type="number" min={0} step="any" value={editDraft.material}
                              onChange={(e) => setEditDraft((d) => ({ ...d, material: e.target.value }))}
                              className="w-28 rounded-md border border-gray-200 p-1.5 text-right text-sm focus:ring-2 focus:ring-brand focus:border-transparent outline-none" />
                          </td>
                          <td className="px-2 py-2">
                            <input type="number" min={0} step="any" value={editDraft.mo}
                              onChange={(e) => setEditDraft((d) => ({ ...d, mo: e.target.value }))}
                              className="w-28 rounded-md border border-gray-200 p-1.5 text-right text-sm focus:ring-2 focus:ring-brand focus:border-transparent outline-none" />
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-brand-ink">
                            {usd((Number(editDraft.material) || 0) + (Number(editDraft.mo) || 0))}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-400">{pct(item.incidencia)}</td>
                          <td className="px-2 py-3">
                            <div className="flex items-center justify-center gap-1.5">
                              <button onClick={saveEditItem} disabled={savingEdit} title="Guardar cambios"
                                className="text-emerald-500 hover:text-emerald-600 disabled:opacity-40">
                                {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                              </button>
                              <button onClick={() => setEditItemId(null)} disabled={savingEdit} title="Cancelar"
                                className="text-slate-300 hover:text-slate-500 disabled:opacity-40">
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-4 py-3 text-center text-slate-500">{Number(item.cantidad || 0).toFixed(1)} {item.unidad}</td>
                          <td className="px-4 py-3 text-right text-slate-500">{usd(item.costo_material_usd)}</td>
                          <td className="px-4 py-3 text-right text-slate-500">{usd(item.costo_mo_usd)}</td>
                          <td className="px-4 py-3 text-right font-semibold text-brand-ink">{usd(item.costo_total_usd)}</td>
                          <td className="px-4 py-3 text-right text-slate-400">{pct(item.incidencia)}</td>
                          <td className="px-2 py-3">
                            <div className="flex items-center justify-center gap-1.5">
                              <button onClick={() => startEditItem(item)} title="Editar cantidad, material y mano de obra"
                                className="text-slate-300 hover:text-brand transition-colors">
                                <Pencil className="w-4 h-4" />
                              </button>
                              {item.origen === 'manual' && (
                                <button onClick={() => removeItem(item.id)} title="Eliminar ítem"
                                  className="text-slate-300 hover:text-red-500 transition-colors">
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                    )
                  })
                )}
              </tbody>
              {items.length > 0 && (
                <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-200">
                  <tr>
                    <td colSpan={2} className="px-4 py-3 text-right text-slate-600">Totales:</td>
                    <td className="px-4 py-3 text-right text-slate-600">{usd(totalMaterial)}</td>
                    <td className="px-4 py-3 text-right text-slate-600">{usd(totalMO)}</td>
                    <td className="px-4 py-3 text-right text-brand-ink">{usd(totalMaterial + totalMO)}</td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {/* Cascada de costeo */}
          {items.length > 0 && resumen && (
            <div className="border-t border-gray-100 p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-1.5 text-sm">
                <Fila label="Costo directo" valor={usd(r.costoDirectoUsd)} />
                <Fila label={`Costos indirectos (${pct(r.parametros?.costosIndirectos)})`} valor={usd(r.costosIndirectosUsd)} sub />
                <Fila label="Subtotal" valor={usd(r.subtotalUsd)} strong />
                <Fila label={`Beneficio (${pct(r.parametros?.beneficio)})`} valor={usd(r.beneficioUsd)} sub />
                <Fila label="Total sin IVA" valor={usd(r.totalSinIvaUsd)} strong />
                <Fila label={`IVA (${pct(r.parametros?.iva)})`} valor={usd(r.ivaUsd)} sub />
                <div className="flex justify-between pt-2 border-t border-gray-200 text-base font-bold text-brand-ink">
                  <span>Total con IVA</span><span className="text-brand">{usd(r.totalConIvaUsd)}</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 content-start">
                <Kpi k="Costo / m²" v={usd(r.costoM2Usd)} />
                <Kpi k="Precio / m²" v={usd(r.precioM2Usd)} accent />
                <Kpi k="Material" v={usd(r.costoMaterialUsd)} />
                <Kpi k="Mano de obra" v={usd(r.costoMoUsd)} />
                {r.coefZona ? <Kpi k="Coef. de zona" v={pct(r.coefZona)} /> : null}
                {/* Horas del análisis de precios: plazo de taller y de obra. */}
                {r.hhFab || r.hhMontaje ? (
                  <Kpi k="Horas hombre" v={`${Math.round(r.hhFab || 0).toLocaleString('es-AR')} fab. · ${Math.round(r.hhMontaje || 0).toLocaleString('es-AR')} mont.`} />
                ) : null}
              </div>
            </div>
          )}

          {showAdd && (
            <AgregarItemModal
              saving={savingItem}
              onClose={() => setShowAdd(false)}
              onAdd={addItem}
            />
          )}
        </div>
      )}

      {/* TAB: PRESUPUESTO CLIENTE */}
      {tab === 'cliente' && ve('ventas') && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
            <div>
              <h2 className="font-bold text-brand-ink">Presupuesto para el Cliente</h2>
              <p className="text-xs text-slate-400 mt-0.5">Vista previa del R-04 que recibirá el cliente.</p>
            </div>
            <button
              onClick={handleDownloadPDF}
              disabled={downloading || items.length === 0}
              className="flex items-center gap-2 bg-brand text-white px-5 py-2.5 rounded-xl font-bold hover:bg-brand-hover transition-all disabled:opacity-40 shadow-sm"
            >
              {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Descargar PDF R-04
            </button>
          </div>

          {items.length === 0 ? (
            <div className="py-16 text-center text-slate-400">
              <FileText className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>Sin ítems de presupuesto. Calculá desde la pestaña Base 0.</p>
            </div>
          ) : (
            <div className="p-6">
              {/* Header del R-04 */}
              <div className="flex justify-between items-start mb-6 pb-4 border-b border-gray-100">
                <div>
                  <p className="text-xs text-slate-400 font-semibold uppercase tracking-wide">Presupuesto</p>
                  <p className="text-2xl font-extrabold text-brand-ink">{proyecto.codigo}</p>
                  <p className="text-sm text-slate-500 mt-1">{new Date().toLocaleDateString('es-AR')}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-brand-ink">{proyecto.cliente}</p>
                  {proyecto.razon_social && <p className="text-sm text-slate-500">{proyecto.razon_social}</p>}
                  <p className="text-sm text-slate-400">{ubicacion}</p>
                </div>
              </div>

              {/* Tabla de ítems para el cliente (sin mostrar costos internos) */}
              <table className="w-full text-left text-sm mb-6">
                <thead>
                  <tr className="border-b-2 border-brand-ink">
                    <th className="py-2 font-bold text-brand-ink">Descripción</th>
                    <th className="py-2 font-bold text-brand-ink text-center">Cantidad</th>
                    <th className="py-2 font-bold text-brand-ink text-right">Precio Unit. USD</th>
                    <th className="py-2 font-bold text-brand-ink text-right">Subtotal USD</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, idx) => (
                    <tr key={idx} className={`border-b border-gray-50 ${idx % 2 === 0 ? '' : 'bg-slate-50/50'}`}>
                      <td className="py-2.5 text-slate-700">{item.descripcion}</td>
                      <td className="py-2.5 text-center text-slate-500">{Number(item.cantidad || 0).toFixed(1)} {item.unidad}</td>
                      <td className="py-2.5 text-right text-slate-600">{usd((item.precio_unitario_usd || 0) * markup)}</td>
                      <td className="py-2.5 text-right font-semibold text-brand-ink">{usd((item.costo_total_usd || 0) * markup)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totales (cascada) */}
              <div className="flex justify-end">
                <div className="w-72 space-y-2">
                  <div className="flex justify-between text-sm text-slate-600">
                    <span>Subtotal sin IVA:</span>
                    <span className="font-semibold">{usd(r.totalSinIvaUsd)}</span>
                  </div>
                  <div className="flex justify-between text-sm text-slate-600">
                    <span>IVA ({pct(r.parametros?.iva)}):</span>
                    <span>{usd(r.ivaUsd)}</span>
                  </div>
                  <div className="flex justify-between text-base font-bold text-brand-ink border-t border-gray-200 pt-2">
                    <span>TOTAL CON IVA:</span>
                    <span className="text-brand">{usd(r.totalConIvaUsd)}</span>
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-400 mt-6 text-center">
                Validez de la oferta: 15 días · Valores en dólares estadounidenses
              </p>

              <div className="flex justify-end items-center gap-3 mt-6 pt-4 border-t border-gray-100">
                {estado !== 'borrador' && (
                  <span className="text-sm text-emerald-600 font-semibold flex items-center gap-1.5">
                    <Send className="w-4 h-4" />
                    Presupuesto enviado al cliente
                  </span>
                )}
                <button
                  onClick={handleEnviar}
                  disabled={enviando || items.length === 0}
                  className="flex items-center gap-2 bg-brand-ink text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  title={items.length === 0 ? 'Calculá el presupuesto primero' : 'Enviar al portal del cliente'}
                >
                  {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {estado === 'borrador' ? 'Enviar presupuesto al cliente' : 'Reenviar al cliente'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function formatoBytes(n: number) {
  const b = Number(n || 0)
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`
  return `${(b / 1024 / 1024).toFixed(1)} MB`
}

function Fila({ label, valor, sub, strong }: { label: string; valor: string; sub?: boolean; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${sub ? 'text-slate-500 pl-3' : 'text-slate-700'} ${strong ? 'font-semibold text-brand-ink border-t border-gray-100 pt-1.5' : ''}`}>
      <span>{label}</span>
      <span className="tabular-nums">{valor}</span>
    </div>
  )
}

function Kpi({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="bg-slate-50 rounded-xl p-3 border border-gray-100">
      <p className="text-[11px] uppercase tracking-wide text-slate-400 font-semibold">{k}</p>
      <p className={`text-lg font-bold tabular-nums ${accent ? 'text-brand' : 'text-brand-ink'}`}>{v}</p>
    </div>
  )
}
