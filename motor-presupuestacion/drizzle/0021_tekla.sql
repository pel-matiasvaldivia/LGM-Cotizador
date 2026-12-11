-- Integración con Tekla Structures: los trabajos que oficina técnica manda a
-- dibujar y el despiece real que devuelve el conector, más los tokens con
-- los que se identifica el conector (corre en la PC donde está Tekla).

CREATE TABLE IF NOT EXISTS tekla_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  -- Sólo el hash: el token se muestra una vez, al crearlo.
  token_hash text NOT NULL UNIQUE,
  prefijo text NOT NULL,
  creado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_at timestamptz,
  revocado_at timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS tekla_tokens_tenant_idx ON tekla_tokens (tenant_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tekla_trabajos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  proyecto_id uuid NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  calculo_id uuid REFERENCES calculos_estructura(id) ON DELETE SET NULL,
  calculo_version integer,
  estado text NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente', 'en_proceso', 'completado', 'error', 'cancelado')),
  -- Lo que se mandó a dibujar, congelado: contra esto se compara lo que vuelve.
  modelo jsonb NOT NULL,
  solicitado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  token_id uuid REFERENCES tekla_tokens(id) ON DELETE SET NULL,
  tomado_at timestamptz,
  completado_at timestamptz,
  error text,
  tekla jsonb,
  piezas jsonb,
  despiece jsonb,
  resumen jsonb,
  cambios jsonb,
  aplicado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS tekla_trabajos_tenant_estado_idx ON tekla_trabajos (tenant_id, estado);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS tekla_trabajos_proyecto_idx ON tekla_trabajos (proyecto_id);
