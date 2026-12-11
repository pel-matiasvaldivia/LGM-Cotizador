-- Sector "comercial": hasta ahora todo el personal tenía el rol 'comercial' y
-- veía todo; los sectores sólo decidían qué pasos del circuito firmaba. Desde
-- ahora el sector también decide qué ve, y los precios quedan para comercial.
--
-- Para no dejar a nadie sin acceso: quien era 'comercial' y no tenía ningún
-- sector cargado es, en los hechos, un vendedor. Pasa al sector comercial.
-- Quien ya tenía sectores del circuito los conserva y deja de ver precios.
UPDATE usuarios
   SET sectores = '["comercial"]'::jsonb
 WHERE rol = 'comercial'
   AND (sectores IS NULL OR jsonb_array_length(sectores) = 0);
