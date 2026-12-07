-- El cálculo estructural del proyecto y su comprobación técnica.
--
-- Se guarda la ENTRADA y la SALIDA completas, no sólo los perfiles elegidos.
-- El motivo es que un cálculo sin sus datos de partida no se puede revisar ni
-- repetir: dentro de dos años, cuando alguien pregunte por qué esta nave
-- llevó este perfil, la respuesta tiene que estar acá y no en la memoria de
-- quien lo corrió. La entrada incluye la velocidad del viento del sitio, la
-- categoría de exposición, el factor de mayoración adoptado y los límites de
-- flecha, que son justamente las decisiones que cambian el resultado.
--
-- Se versiona en lugar de sobrescribirse: cada vez que el ingeniero corrige
-- un perfil y vuelve a correr, entra una versión nueva. La anterior queda,
-- porque si la propuesta ya salió al cliente con la versión 2, borrarla hace
-- que el expediente mienta.

CREATE TABLE IF NOT EXISTS calculos_estructura (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  proyecto_id uuid NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,

  -- Los datos de partida: geometría, sitio, y cada decisión de proyecto.
  entrada jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- El resultado completo: cargas, combinaciones, elementos con todas sus
  -- verificaciones, despiece, supuestos y advertencias.
  resultado jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Lo que se consulta sin abrir el jsonb.
  peso_estructura_kg double precision NOT NULL DEFAULT 0,
  kg_por_m2 double precision NOT NULL DEFAULT 0,
  verifica boolean NOT NULL DEFAULT false,

  -- La comprobación técnica. Mientras está en borrador, el cálculo es una
  -- propuesta del motor; recién cuando un ingeniero lo verifica y queda su
  -- nombre y su matrícula, el proyecto puede salir al cliente.
  estado text NOT NULL DEFAULT 'borrador',
  verificado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL,
  verificado_nombre text NOT NULL DEFAULT '',
  verificado_matricula text NOT NULL DEFAULT '',
  verificado_at timestamptz,
  observaciones text NOT NULL DEFAULT '',

  -- Los perfiles que el ingeniero impuso, con el motivo de cada uno:
  -- [{ "rol": "Columna de pórtico", "perfil": "IPB (HEB) 400", "motivo": "..." }]
  -- El motivo no es decorativo: es lo que explica, en la próxima obra, por
  -- qué el criterio de la casa se aparta del que calcula el motor.
  correcciones jsonb NOT NULL DEFAULT '[]'::jsonb,

  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES usuarios(id) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS calculos_estructura_proyecto_idx
  ON calculos_estructura(proyecto_id, version DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS calculos_estructura_tenant_idx
  ON calculos_estructura(tenant_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS calculos_estructura_version_uq
  ON calculos_estructura(proyecto_id, version);
--> statement-breakpoint

-- Parámetros de cálculo de la empresa.
--
-- El factor de mayoración del viento, los límites de flecha y los aceros con
-- los que se trabaja son criterio de la casa, no de cada obra: los fija el
-- ingeniero una vez y valen para todos los proyectos. Van en el tenant
-- porque en un producto de marca blanca cada empresa tiene los suyos, y
-- porque dejarlos escritos en el código los vuelve invisibles para quien
-- tiene que revisarlos.
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS parametros_calculo jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint

-- El renglón del despiece que salió del cálculo estructural.
--
-- `origen = 'calculo'` lo distingue del que vino del ERP y del que se escaló
-- de otra obra, y `calculo_id` dice de qué versión salió: si mañana el
-- ingeniero corre otra versión y cambia un perfil, se puede ver qué renglones
-- quedaron de la anterior.
--
-- El largo y el peso unitario no son adorno: abastecimiento no compra piezas,
-- compra barras de 12 metros, y sin el largo de cada pieza no se puede
-- calcular cuántas barras hacen falta ni cuánto recorte queda.
ALTER TABLE materiales_orden
  ADD COLUMN IF NOT EXISTS calculo_id uuid REFERENCES calculos_estructura(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE materiales_orden
  ADD COLUMN IF NOT EXISTS largo_mm double precision;
--> statement-breakpoint
ALTER TABLE materiales_orden
  ADD COLUMN IF NOT EXISTS peso_unitario_kg double precision;
