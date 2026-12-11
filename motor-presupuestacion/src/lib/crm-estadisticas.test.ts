import { describe, expect, it } from 'vitest'
import { calcularEstadisticas, ultimosMeses, type Oportunidad } from './crm-estadisticas'
import { claveCliente, completarFicha } from './crm'
import type { Cliente, Proyecto } from '@/db/schema'

const d = (s: string) => new Date(`${s}T12:00:00`)

function op(p: Partial<Oportunidad>): Oportunidad {
  return {
    id: Math.random().toString(36),
    estado: 'borrador',
    canal: 'manual',
    responsableId: 'ana',
    responsableNombre: 'Ana',
    createdAt: d('2026-10-01'),
    enviadoAt: null,
    firmadoAt: null,
    perdidoAt: null,
    motivoPerdida: null,
    montoUsd: 0,
    ...p,
  }
}

describe('calcularEstadisticas', () => {
  const ops = [
    op({ estado: 'borrador' }),
    op({ estado: 'enviado', enviadoAt: d('2026-10-03'), montoUsd: 100_000 }),
    op({ estado: 'enviado', enviadoAt: d('2026-10-05'), montoUsd: 50_000, perdidoAt: d('2026-11-01'), motivoPerdida: 'Precio' }),
    op({ estado: 'aprobado', enviadoAt: d('2026-10-02'), firmadoAt: d('2026-10-31'), montoUsd: 200_000, responsableId: 'beto', responsableNombre: 'Beto', canal: 'formulario_cliente' }),
    op({ estado: 'produccion', enviadoAt: d('2026-10-02'), firmadoAt: d('2026-11-30'), montoUsd: 300_000 }),
  ]
  const e = calcularEstadisticas(ops, d('2026-12-11'))

  it('cuenta consultas, cotizadas, ganadas y perdidas', () => {
    expect(e.total).toMatchObject({ consultas: 5, cotizadas: 4, ganadas: 2, perdidas: 1 })
    expect(e.abiertas).toBe(2)
  })

  it('tasa de cierre sobre cerradas y efectividad sobre cotizadas', () => {
    expect(e.total.tasaCierre).toBeCloseTo(2 / 3)
    expect(e.total.efectividad).toBeCloseTo(2 / 4)
  })

  it('montos: cotizado, ganado, pipeline abierto y ticket promedio', () => {
    expect(e.total.montoCotizadoUsd).toBe(650_000)
    expect(e.total.montoGanadoUsd).toBe(500_000)
    expect(e.pipelineUsd).toBe(100_000) // la enviada abierta; la perdida no cuenta
    expect(e.ticketPromedioUsd).toBe(250_000)
  })

  it('tiempos promedio de respuesta y de ciclo de venta', () => {
    expect(e.tiempoRespuestaDias).toBeCloseTo((2 + 4 + 1 + 1) / 4)
    expect(e.cicloVentaDias).toBeCloseTo((30 + 60) / 2)
  })

  it('embudo acumulado por etapa', () => {
    expect(e.embudo.map((x) => x.cantidad)).toEqual([5, 4, 2, 2, 2, 1])
  })

  it('por vendedor y por canal', () => {
    const ana = e.porVendedor.find((f) => f.clave === 'ana')!
    expect(ana).toMatchObject({ consultas: 4, ganadas: 1, perdidas: 1, montoGanadoUsd: 300_000 })
    expect(e.porCanal.find((f) => f.clave === 'formulario_cliente')!.nombre).toBe('Formulario web')
  })

  it('motivos de pérdida y serie mensual', () => {
    expect(e.motivosPerdida).toEqual([{ motivo: 'Precio', cantidad: 1 }])
    const oct = e.porMes.find((m) => m.mes === '2026-10')!
    expect(oct).toEqual({ mes: '2026-10', consultas: 5, cotizadoUsd: 650_000, ganadoUsd: 200_000 })
    expect(e.porMes.find((m) => m.mes === '2026-11')!.ganadoUsd).toBe(300_000)
  })

  it('sin datos no divide por cero', () => {
    const vacio = calcularEstadisticas([], d('2026-12-11'))
    expect(vacio.total.tasaCierre).toBeNull()
    expect(vacio.ticketPromedioUsd).toBeNull()
    expect(vacio.porMes).toHaveLength(12)
  })

  it('una venta ganada no cuenta como perdida aunque tenga fecha de pérdida', () => {
    const r = calcularEstadisticas([op({ estado: 'aprobado', perdidoAt: d('2026-10-10') })], d('2026-12-11'))
    expect(r.total).toMatchObject({ ganadas: 1, perdidas: 0 })
  })
})

describe('ultimosMeses', () => {
  it('cruza el año', () => {
    expect(ultimosMeses(d('2026-02-15'), 3)).toEqual(['2025-12', '2026-01', '2026-02'])
  })
})

describe('claveCliente', () => {
  it('prioriza CUIT/DNI, después email, después nombre', () => {
    expect(claveCliente({ dni: '30-71234567-8', email: 'a@b.com' })).toBe('doc:30712345678')
    expect(claveCliente({ dni: '123', email: ' A@B.com ' })).toBe('mail:a@b.com')
    expect(claveCliente({ razonSocial: '  ', cliente: ' Metal SA ' })).toBe('nom:metal sa')
    expect(claveCliente({ razonSocial: 'Acme SRL', cliente: 'Juan' })).toBe('nom:acme srl')
  })
})

describe('completarFicha', () => {
  it('completa lo que falta sin pisar lo cargado', () => {
    const ficha = { cuit: '20-1', email: null, telefono: '', razonSocial: null, contacto: null, domicilio: null } as unknown as Cliente
    const p = { dni: '30-2', email: 'x@y.com', telefono: '261', razonSocial: 'X SA', contacto: 'Ana', domicilioFiscal: 'Calle 1' } as unknown as Proyecto
    expect(completarFicha(ficha, p)).toEqual({
      email: 'x@y.com', telefono: '261', razonSocial: 'X SA', contacto: 'Ana', domicilio: 'Calle 1',
    })
  })
})
