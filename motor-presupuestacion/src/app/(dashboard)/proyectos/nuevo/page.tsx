import ProyectoWizardComercial from '@/components/forms/ProyectoWizardComercial'
import { paginaConVista } from '@/lib/permisos-pagina'

export default async function NuevoProyectoPage() {
  await paginaConVista('ventas')
  return (
    <div className="py-8">
      <div className="max-w-3xl mx-auto px-6 mb-6">
        <h1 className="text-3xl font-bold text-brand-ink">Nuevo Proyecto</h1>
        <p className="text-gray-600 mt-2">Cargá el proyecto a mano y generá el presupuesto Base 0 con los rubros y subrubros que elijas.</p>
      </div>
      <ProyectoWizardComercial />
    </div>
  )
}
