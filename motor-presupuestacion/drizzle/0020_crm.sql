-- CRM comercial: el cliente pasa a ser una ficha propia (hasta ahora sus datos
-- vivían repetidos en cada proyecto), con su historial de contactos y la
-- próxima acción de seguimiento. Cada proyecto es una oportunidad del cliente,
-- con su vendedor responsable y, si se pierde, el motivo.

CREATE TABLE IF NOT EXISTS clientes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Con qué se reconoce al mismo cliente en una consulta nueva: el CUIT/DNI,
  -- si no el email, si no el nombre (ver lib/crm.ts, claveCliente).
  clave text NOT NULL,
  nombre text NOT NULL,
  razon_social text,
  cuit text,
  email text,
  telefono text,
  contacto text,
  domicilio text,
  localidad text,
  rubro text,
  origen text NOT NULL DEFAULT 'manual',
  responsable_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  notas text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS clientes_tenant_clave_idx ON clientes (tenant_id, clave);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS actividades_crm (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cliente_id uuid NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  proyecto_id uuid REFERENCES proyectos(id) ON DELETE SET NULL,
  usuario_id uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo text NOT NULL DEFAULT 'nota'
    CHECK (tipo IN ('llamada', 'email', 'whatsapp', 'reunion', 'visita', 'nota')),
  descripcion text NOT NULL DEFAULT '',
  fecha timestamptz NOT NULL DEFAULT now(),
  -- La próxima acción comprometida: es lo que arma la agenda del vendedor.
  proxima_accion text,
  proxima_fecha date,
  proxima_hecha boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS actividades_crm_cliente_idx ON actividades_crm (cliente_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS actividades_crm_agenda_idx ON actividades_crm (tenant_id, proxima_hecha, proxima_fecha);
--> statement-breakpoint
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS cliente_id uuid REFERENCES clientes(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS responsable_id uuid REFERENCES usuarios(id) ON DELETE SET NULL;
--> statement-breakpoint
-- Cuándo salió el presupuesto: mide el tiempo de respuesta a la consulta.
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS enviado_at timestamptz;
--> statement-breakpoint
-- Oportunidad perdida: cuándo y por qué. Un proyecto perdido conserva su
-- estado (hasta dónde llegó), así el embudo muestra en qué etapa se cae.
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS perdido_at timestamptz;
--> statement-breakpoint
ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS motivo_perdida text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS proyectos_cliente_idx ON proyectos (cliente_id);
--> statement-breakpoint
-- Fichas de los clientes que ya existen, a partir de sus proyectos. Se toma
-- el dato más reciente de cada uno.
INSERT INTO clientes (tenant_id, clave, nombre, razon_social, cuit, email, telefono, contacto, domicilio, origen, created_at)
SELECT DISTINCT ON (tenant_id, clave)
       tenant_id, clave, cliente, razon_social, dni, email, telefono, contacto, domicilio_fiscal, canal_origen, primera
  FROM (
    SELECT p.*,
           MIN(p.created_at) OVER (PARTITION BY p.tenant_id, k.clave) AS primera,
           k.clave
      FROM proyectos p
     CROSS JOIN LATERAL (SELECT CASE
         WHEN length(regexp_replace(coalesce(p.dni, ''), '\D', '', 'g')) >= 7
           THEN 'doc:' || regexp_replace(p.dni, '\D', '', 'g')
         WHEN nullif(lower(trim(p.email)), '') IS NOT NULL
           THEN 'mail:' || lower(trim(p.email))
         ELSE 'nom:' || lower(trim(coalesce(nullif(trim(p.razon_social), ''), p.cliente, '')))
       END AS clave) k
  ) x
 ORDER BY tenant_id, clave, created_at DESC
ON CONFLICT (tenant_id, clave) DO NOTHING;
--> statement-breakpoint
UPDATE proyectos p
   SET cliente_id = c.id
  FROM clientes c
 WHERE p.cliente_id IS NULL
   AND c.tenant_id = p.tenant_id
   AND c.clave = CASE
         WHEN length(regexp_replace(coalesce(p.dni, ''), '\D', '', 'g')) >= 7
           THEN 'doc:' || regexp_replace(p.dni, '\D', '', 'g')
         WHEN nullif(lower(trim(p.email)), '') IS NOT NULL
           THEN 'mail:' || lower(trim(p.email))
         ELSE 'nom:' || lower(trim(coalesce(nullif(trim(p.razon_social), ''), p.cliente, '')))
       END;
