import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import LogoutButton from '@/components/auth/LogoutButton'
import GestionUsuarios from '@/components/admin/GestionUsuarios'
import BrandLogo from '@/components/branding/BrandLogo'
import { getBrandActual } from '@/lib/tenant'
import { inicioDe, vistasDe } from '@/lib/permisos'
import { NOMBRE_SECTOR } from '@/lib/produccion'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()

  if (!user) redirect('/login')
  // Un cliente autenticado no accede al panel interno: se lo envía a su portal
  // de seguimiento (evita el rebote /proyectos → /login → /proyectos).
  if (!['comercial', 'admin'].includes(user.rol)) {
    redirect('/mi-proyecto')
  }

  const displayName = user.nombre || user.email || 'Usuario'
  // Cada uno ve en el menú sólo lo que le corresponde por sus sectores.
  const vistas = vistasDe(user)
  const perfil = user.rol === 'admin'
    ? 'Administrador'
    : (user.sectores ?? []).map((s) => NOMBRE_SECTOR[s] ?? s).join(' · ') || 'Sin sector'
  const brand = await getBrandActual()

  return (
    <div className="min-h-screen bg-brand-surface flex flex-col">
      <header className="bg-brand-ink text-white px-6 py-4 shadow-md flex items-center justify-between">
        <Link href={inicioDe(user)} className="font-bold text-lg flex items-center gap-2">
          <BrandLogo brand={brand} variante="oscuro" alto={32} />
        </Link>

        <nav className="flex items-center gap-6">
          {vistas.includes('proyectos') && (
            <Link
              href="/proyectos"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Proyectos
            </Link>
          )}
          {vistas.includes('produccion') && (
            <Link
              href="/produccion"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Producción
            </Link>
          )}
          {vistas.includes('ventas') && (
            <Link
              href="/crm"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              CRM
            </Link>
          )}
          {vistas.includes('ventas') && (
            <Link
              href="/proyectos/nuevo"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Nuevo
            </Link>
          )}
          {vistas.includes('ventas') && (
            <Link
              href="/configuracion/analisis-precios"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Análisis de precios
            </Link>
          )}
          {vistas.includes('ventas') && (
            <Link
              href="/configuracion/parametros"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Parámetros
            </Link>
          )}
          {vistas.includes('ventas') && (
            <Link
              href="/configuracion/precios"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Precios
            </Link>
          )}
          {user.rol === 'admin' && (
            <Link
              href="/configuracion/empresa"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Empresa
            </Link>
          )}
          {user.rol === 'admin' && (
            <Link
              href="/configuracion/tekla"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Tekla
            </Link>
          )}
          {user.rol === 'admin' && (
            <Link
              href="/configuracion/importar"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider"
            >
              Importar Base 0
            </Link>
          )}
          {user.rol === 'admin' && <GestionUsuarios currentUserId={user.id} />}
          {/* Administración de la plataforma: sólo para quien gestiona las
              empresas del servicio, no para el admin de una empresa. */}
          {user.superadmin && (
            <Link
              href="/plataforma"
              className="hover:text-brand transition-colors text-sm uppercase font-semibold tracking-wider text-brand"
            >
              Plataforma
            </Link>
          )}
        </nav>

        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-sm font-semibold leading-tight">{displayName}</p>
            <p className="text-xs text-slate-400">{perfil}</p>
          </div>
          <LogoutButton />
        </div>
      </header>

      <main className="flex-1 w-full bg-brand-surface">
        {children}
      </main>
    </div>
  )
}
