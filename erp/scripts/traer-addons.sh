#!/bin/sh
# Trae los módulos externos que Odoo Community no incluye.
#
#   ./scripts/traer-addons.sh
#
# Las fuentes se declaran en addons/fuentes.txt, una por línea:
#
#   <carpeta>  <url del repositorio>  <rama o commit>
#
# POR QUÉ CON COMMIT FIJO Y NO CON UNA RAMA. Porque estos módulos tocan la
# facturación. Una rama se mueve: el día que alguien levanta el stack de nuevo
# se trae otra versión del código que emite comprobantes fiscales, y nadie
# decidió ese cambio. Con el commit fijo, actualizar es editar una línea y
# dejarla en el historial, que es donde se mira cuando algo deja de andar.
#
# POR QUÉ NO SE VERSIONAN ACÁ ADENTRO. Copiar el código de otro proyecto
# dentro de este mezcla las dos historias y después no hay forma limpia de
# traer una corrección de arriba.
set -eu

AQUI="$(cd "$(dirname "$0")/.." && pwd)"
DESTINO="$AQUI/addons"
FUENTES="$DESTINO/fuentes.txt"

if [ ! -f "$FUENTES" ]; then
  echo "No existe $FUENTES."
  echo "Copiá addons/fuentes.txt.example y completá los repositorios."
  exit 1
fi

while read -r carpeta url ref; do
  # Comentarios y líneas en blanco.
  case "${carpeta:-#}" in '#'*) continue ;; esac
  [ -z "${url:-}" ] && continue

  ruta="$DESTINO/$carpeta"
  if [ -d "$ruta/.git" ]; then
    echo "→ $carpeta: actualizando a $ref"
    git -C "$ruta" fetch --quiet origin
  else
    echo "→ $carpeta: clonando $url"
    rm -rf "$ruta"
    git clone --quiet "$url" "$ruta"
  fi

  if ! git -C "$ruta" checkout --quiet "$ref" 2>/dev/null; then
    echo "   ERROR: no existe la referencia '$ref' en $url"
    exit 1
  fi
  echo "   $(git -C "$ruta" rev-parse --short HEAD)  $(git -C "$ruta" log -1 --format=%cd --date=short)"
done < "$FUENTES"

echo
echo "Listo. Para que Odoo los vea hay que reiniciarlo y actualizar la lista"
echo "de módulos (Ajustes → Técnico → Actualizar lista de aplicaciones, con el"
echo "modo desarrollador activo):"
echo
echo "  docker compose restart odoo"
