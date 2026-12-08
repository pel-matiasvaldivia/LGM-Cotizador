#!/bin/sh
# Restaurar Odoo desde un backup: la base y el filestore.
#
#   ./scripts/restaurar.sh ./backups/odoo_logmetal_20261208_0300.sql.gz
#
# Busca solo el filestore de la misma marca de tiempo. Si no lo encuentra,
# avisa y pregunta: restaurar la base sin su filestore deja un Odoo donde cada
# adjunto da error, y es mejor enterarse ahora que el día que alguien busca
# una factura.
#
# UN BACKUP QUE NUNCA SE RESTAURÓ ES UNA SUPOSICIÓN. Probalo en una base de
# prueba antes de necesitarlo de verdad.
set -eu

DUMP="${1:-}"
BASE="${2:-${ODOO_DB:-logmetal}}"

if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "Uso: $0 <archivo.sql.gz> [nombre_de_base]"
  echo
  echo "Backups disponibles:"
  ls -1t ./backups/odoo_*.sql.gz 2>/dev/null | head -20 || echo "  (ninguno)"
  exit 1
fi

# El filestore que acompaña a este dump: mismo nombre, otro sufijo.
FILESTORE="${DUMP%.sql.gz}_filestore.tar.gz"

echo "Base de datos : $DUMP"
if [ -f "$FILESTORE" ]; then
  echo "Filestore     : $FILESTORE"
else
  echo "Filestore     : NO ENCONTRADO ($FILESTORE)"
  echo
  echo "  La base se puede restaurar igual, pero los adjuntos —facturas, planos,"
  echo "  fotos— van a quedar referenciados y ausentes."
fi

echo
echo "Esto REEMPLAZA la base '$BASE'. Todo lo que tenga ahora se pierde."
printf "Escribí el nombre de la base para confirmar: "
read -r confirmacion
[ "$confirmacion" = "$BASE" ] || { echo "Cancelado."; exit 1; }

echo
echo "→ Bajando Odoo (no se puede restaurar con la aplicación conectada)"
docker compose stop odoo

echo "→ Recreando la base"
docker compose exec -T odoo-db psql -U odoo -d postgres -c "DROP DATABASE IF EXISTS \"$BASE\";"
docker compose exec -T odoo-db psql -U odoo -d postgres -c "CREATE DATABASE \"$BASE\" OWNER odoo;"

echo "→ Restaurando los datos"
gunzip -c "$DUMP" | docker compose exec -T odoo-db psql -U odoo -d "$BASE" >/dev/null

if [ -f "$FILESTORE" ]; then
  echo "→ Restaurando el filestore"
  docker compose run --rm --no-deps --user root \
    -v "$(cd "$(dirname "$FILESTORE")" && pwd):/restore:ro" \
    odoo sh -c "rm -rf /var/lib/odoo/filestore/$BASE \
      && mkdir -p /var/lib/odoo/filestore \
      && tar -xzf /restore/$(basename "$FILESTORE") -C /var/lib/odoo/filestore \
      && chown -R odoo:odoo /var/lib/odoo/filestore"
fi

echo "→ Levantando Odoo"
docker compose start odoo

echo
echo "Listo. Revisá que abra y que un adjunto viejo se descargue:"
echo "  docker compose logs -f odoo"
