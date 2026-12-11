import { paginaConVista } from '@/lib/permisos-pagina'

// Ratios, parámetros, precios y tipo de cambio definen cuánto cuesta y a
// cuánto se vende: son del sector comercial (y del admin).
export default async function ConfiguracionLayout({ children }: { children: React.ReactNode }) {
  await paginaConVista('ventas')
  return children
}
