-- Análisis de precios: cada subrubro del catálogo (antes "ratios") se puede
-- abrir en sus componentes: materiales con su cantidad por unidad, y tiempos
-- de ejecución en horas hombre por categoría, valorizados con el costo hora de
-- cada categoría. El costo unitario del ratio pasa a salir de ahí.
--
-- Un subrubro sin análisis sigue con el costo cargado a mano, como hasta ahora.

CREATE TABLE IF NOT EXISTS categorias_mano_obra (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  -- Costo empresa de una hora: jornal más cargas sociales, seguros y ropa.
  costo_hora_usd double precision NOT NULL DEFAULT 0,
  orden integer NOT NULL DEFAULT 0,
  activo boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS categorias_mano_obra_tenant_idx ON categorias_mano_obra (tenant_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS analisis_lineas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ratio_id uuid NOT NULL REFERENCES ratios_costos(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('material', 'mano_obra')),
  descripcion text NOT NULL DEFAULT '',
  -- Material: unidad del insumo (kg, m, u, l…) y cantidad por unidad del
  -- subrubro, más el desperdicio en %. Mano de obra: horas por unidad.
  unidad text NOT NULL DEFAULT '',
  cantidad double precision NOT NULL DEFAULT 0,
  desperdicio_pct double precision NOT NULL DEFAULT 0,
  precio_unitario_usd double precision NOT NULL DEFAULT 0,
  categoria_id uuid REFERENCES categorias_mano_obra(id) ON DELETE SET NULL,
  etapa text NOT NULL DEFAULT 'fabricacion' CHECK (etapa IN ('fabricacion', 'montaje')),
  orden integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analisis_lineas_ratio_idx ON analisis_lineas (ratio_id);
--> statement-breakpoint
-- Tiempos de ejecución por unidad del subrubro (horas hombre).
ALTER TABLE ratios_costos ADD COLUMN IF NOT EXISTS hh_fab_por_unidad double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE ratios_costos ADD COLUMN IF NOT EXISTS hh_montaje_por_unidad double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Las horas viajan al presupuesto: con ellas se estima el plazo de taller y
-- de obra, y se controla la producción contra lo cotizado.
ALTER TABLE presupuesto_base_items ADD COLUMN IF NOT EXISTS hh_fab double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE presupuesto_base_items ADD COLUMN IF NOT EXISTS hh_montaje double precision NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Categorías de partida para cada empresa (el costo hora lo carga cada una).
INSERT INTO categorias_mano_obra (tenant_id, nombre, orden)
SELECT t.id, c.nombre, c.orden
  FROM tenants t
 CROSS JOIN (VALUES ('Oficial especializado', 1), ('Oficial', 2), ('Medio oficial', 3), ('Ayudante', 4)) AS c(nombre, orden)
 WHERE NOT EXISTS (SELECT 1 FROM categorias_mano_obra x WHERE x.tenant_id = t.id);
