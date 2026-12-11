import FichaCliente from '@/components/crm/FichaCliente'

export default async function FichaClientePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <FichaCliente id={id} />
}
