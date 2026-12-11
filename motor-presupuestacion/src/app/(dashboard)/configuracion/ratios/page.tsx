import { redirect } from 'next/navigation'

// "Ratios" pasó a llamarse "Análisis de precios". La dirección vieja sigue
// andando para los marcadores que hubiera guardados.
export default function RatiosPage() {
  redirect('/configuracion/analisis-precios')
}
