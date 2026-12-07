-- El contrato que emite el portal pasa a ser el modelo que la empresa usa.
--
-- El contrato de obra real no se arma con un párrafo de alcance y un total:
-- empieza nombrando a las partes y a quién representa a la contratista, y el
-- precio se paga en tramos atados a hitos de obra ("al finalizar el montaje de
-- la estructura principal"), no en un porcentaje suelto.
--
-- Dos cosas que faltaban:
--   1. Quién firma por la empresa. Es dato de la empresa, no del contrato, y
--      cada tenant tiene el suyo: no puede estar escrito en el código.
--   2. El esquema de pago como lista de tramos, en vez de un anticipo y un
--      texto libre que nadie puede leer para calcular nada.

-- ─── Quién firma por la empresa ────────────────────────────────
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS representante_nombre text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS representante_dni text NOT NULL DEFAULT '';
--> statement-breakpoint
-- "socio gerente", "presidente", "apoderado"…
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS representante_cargo text NOT NULL DEFAULT '';
--> statement-breakpoint
-- Domicilio especial que se constituye en el contrato, si no es el comercial.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS domicilio_especial text NOT NULL DEFAULT '';
--> statement-breakpoint
-- Provincia a cuyos tribunales ordinarios se someten las partes.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS jurisdiccion text NOT NULL DEFAULT '';
--> statement-breakpoint

-- ─── El precio, en tramos ──────────────────────────────────────
-- [{ "pct": 30, "hito": "A la firma del presente contrato", "forma": "Efectivo" }, …]
--
-- El porcentaje es la fuente: el importe de cada tramo se calcula contra el
-- total del contrato al emitirlo, así no pueden discrepar.
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS tramos jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint

-- Plazo para obtener habilitaciones y permisos de edificación, que corre desde
-- la firma y es anterior al plazo de obra.
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS plazo_permisos_dias integer NOT NULL DEFAULT 90;
--> statement-breakpoint

-- Ciudad y provincia donde se firma: van en el cierre del contrato.
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS lugar_firma text NOT NULL DEFAULT '';
