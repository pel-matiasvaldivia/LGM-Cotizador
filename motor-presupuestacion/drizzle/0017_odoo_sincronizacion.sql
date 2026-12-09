-- Sincronización con Odoo: el domicilio fiscal del cliente y la bitácora de
-- cada intento.

-- El cotizador guardaba una sola dirección, `ubicacion`, y el contrato la
-- imprime como el domicilio del comitente. Pero es DONDE VA LA NAVE, que no
-- es donde el cliente tiene su domicilio fiscal: un campo en Bowen y una
-- oficina en Mendoza capital. Mientras eso se quedaba en un PDF era una
-- imprecisión; en Odoo es la dirección con la que se emite la factura, así
-- que necesita su propio campo. Queda opcional: si está vacío se usa la
-- ubicación de la obra y la sincronización lo avisa.
alter table proyectos add column if not exists domicilio_fiscal text;

-- Qué se mandó a Odoo, cuándo y con qué resultado.
--
-- La sincronización no frena la operación comercial si el ERP no contesta:
-- eso convertiría una caída de Odoo en una caída del área de ventas. Pero un
-- intento fallido que sólo deja una línea en el log del contenedor es un
-- intento que nadie va a reintentar. Acá queda la lista de lo que falta
-- mandar, con el error textual y legible.
create table if not exists sincronizaciones_odoo (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  proyecto_id uuid not null references proyectos(id) on delete cascade,
  -- Qué disparó la corrida: 'proyecto', 'contrato', 'firma', 'orden' o 'manual'.
  hito text not null,
  -- 'ok' = entró todo lo que había; 'parcial' = entró parte y hay avisos;
  -- 'error' = no entró; 'omitido' = Odoo no está configurado para este tenant.
  estado text not null,
  -- Los registros escritos y los avisos, tal como los vio la corrida.
  detalle jsonb not null default '{}'::jsonb,
  error text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists sincronizaciones_odoo_proyecto_idx
  on sincronizaciones_odoo (proyecto_id, created_at desc);
create index if not exists sincronizaciones_odoo_pendientes_idx
  on sincronizaciones_odoo (tenant_id, estado, created_at desc);
