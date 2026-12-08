#!/bin/sh
# Instala en Odoo las aplicaciones que LOG METAL necesita.
#
#   ./scripts/instalar-apps.sh              # necesarias + recomendadas
#   ./scripts/instalar-apps.sh --minimo     # sólo las que usa la integración
#   ./scripts/instalar-apps.sh --listar     # no instala nada, sólo informa
#   ./scripts/instalar-apps.sh --con-localizacion   # agrega l10n_ar (LEER ABAJO)
#
# QUÉ ES ESTO Y QUÉ NO ES. Esto instala aplicaciones estándar de Odoo
# Community: las mismas que se instalarían a mano desde el menú Aplicaciones,
# una por una, esperando cada vez. Hacerlo así tiene dos ventajas que no son
# de comodidad: queda escrito cuáles son y por qué, y la próxima instalación
# —una base de prueba, un servidor nuevo— sale idéntica a esta.
#
# Lo que NO hace es configurar nada. Los paquetes de industria que vende Odoo
# ("Odoo for Metal Fabricator" y parecidos) son exactamente estas mismas
# aplicaciones más una configuración de ejemplo, y son de Enterprise. La
# configuración real —categorías de producto, centros de trabajo, etapas—
# depende de cómo trabaja la empresa y se hace mirando el taller, no
# instalando un módulo.
#
# ANTES DE CORRER ESTO: que el admin ya no tenga la contraseña "admin" y que
# ODOO_LIST_DB esté en False. Instalar aplicaciones en una base pública con la
# clave de fábrica es dejar la puerta abierta con más cosas adentro.
set -eu

AQUI="$(cd "$(dirname "$0")/.." && pwd)"
cd "$AQUI"

[ -f .env ] && . ./.env
BASE="${ODOO_DB:-logmetal}"

# ─── Las aplicaciones ────────────────────────────────────────────────────
#
# NECESARIAS: son las que la integración con el cotizador toca de verdad.
# Cada una está acá porque un modelo del mapa de objetos (src/lib/odoo/
# mapeo.ts) vive adentro. Sin alguna de ellas, `npm run odoo-probar` falla en
# el paso 3 con "SIN permiso de lectura", que en realidad quiere decir "ese
# modelo no existe porque la aplicación no está instalada".
#
#   stock           Inventario        stock.quant, stock.picking
#   mrp             Fabricación       mrp.bom, mrp.production, mrp.workorder
#   purchase        Compras           purchase.order
#   sale_management Ventas            sale.order
#   crm             CRM               crm.lead
#   account         Facturación       account.move
NECESARIAS="stock mrp purchase sale_management crm account"

# RECOMENDADAS: no las usa la integración todavía, pero sostienen el circuito
# comercial-producción-entrega completo que es el objetivo de la migración.
#
#   project              Obras largas con etapas de fabricación y montaje
#   mrp_subcontracting   Galvanizado, granallado: trabajo que sale y vuelve
#   stock_landed_costs   Flete y despacho prorrateados sobre el costo del acero
RECOMENDADAS="project mrp_subcontracting stock_landed_costs"

# LOCALIZACIÓN: sólo con --con-localizacion, y leyendo lo que dice más abajo.
LOCALIZACION="l10n_ar"

MODULOS="$NECESARIAS $RECOMENDADAS"
SOLO_LISTAR=0

for arg in "$@"; do
  case "$arg" in
    --minimo)            MODULOS="$NECESARIAS" ;;
    --listar)            SOLO_LISTAR=1 ;;
    --con-localizacion)  MODULOS="$MODULOS $LOCALIZACION" ;;
    -h|--help)
      sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *)
      echo "Opción desconocida: $arg" >&2
      exit 2 ;;
  esac
done

case " $MODULOS " in *" $LOCALIZACION "*)
  cat <<'FIN'

  ───────────────────────────────────────────────────────────────────────
  l10n_ar INSTALA EL PLAN DE CUENTAS ARGENTINO, y eso no se deshace.

  Una vez cargado queda atado a la condición de IVA de la empresa y a los
  impuestos que de ahí salen. Cambiar de opinión después, con asientos
  adentro, no es desinstalar un módulo: es rehacer la contabilidad.

  Además l10n_ar NO emite comprobantes electrónicos. Eso lo hace l10n_ar_edi,
  que es de Enterprise; en Community la alternativa son módulos de la
  comunidad que a diciembre de 2026 siguen siendo pull requests abiertos en
  la OCA. Ver addons/fuentes.txt.example.

  Esta decisión es del contador, no de infraestructura.
  ───────────────────────────────────────────────────────────────────────

FIN
  printf '  ¿Seguir igual? (escribir "si"): '
  read -r RESPUESTA
  [ "$RESPUESTA" = "si" ] || { echo "  Cancelado."; exit 1; }
esac

# ─── Qué hay hoy en la base ──────────────────────────────────────────────
#
# Se mira antes de tocar nada. Instalar algo ya instalado no rompe, pero sí
# tarda y reescribe vistas: si alguien ajustó una a mano, la pierde.
estado_de() {
  docker compose exec -T odoo-db \
    psql -U odoo -d "$BASE" -tAc \
    "SELECT name || ' ' || state FROM ir_module_module WHERE name = '$1'" \
    2>/dev/null | tr -d ' \r' | sed "s/^$1//"
}

echo "Base: $BASE"
echo

if ! docker compose ps --status running --services 2>/dev/null | grep -qx odoo-db; then
  echo "El servicio odoo-db no está corriendo. Levantalo primero:"
  echo "    docker compose up -d"
  exit 1
fi

# La lista de módulos de Odoo se refresca sola al actualizar `base`. Sin esto,
# un módulo que llegó después del primer arranque —uno de addons/— no figura
# en la base y el chequeo de abajo lo daría por inexistente.
if [ "$SOLO_LISTAR" -eq 0 ]; then
  echo "Refrescando la lista de módulos..."
  docker compose run --rm odoo odoo -d "$BASE" -u base --stop-after-init >/dev/null 2>&1 \
    || { echo "No se pudo actualizar la lista de módulos."; exit 1; }
fi

PENDIENTES=""
INEXISTENTES=""
for m in $MODULOS; do
  ESTADO="$(estado_de "$m")"
  case "$ESTADO" in
    installed)   printf '  ya instalado   %s\n' "$m" ;;
    uninstalled|"to install") printf '  por instalar   %s\n' "$m"; PENDIENTES="$PENDIENTES $m" ;;
    "")          printf '  NO EXISTE      %s\n' "$m"; INEXISTENTES="$INEXISTENTES $m" ;;
    *)           printf '  %-14s %s\n' "$ESTADO" "$m"; PENDIENTES="$PENDIENTES $m" ;;
  esac
done

if [ -n "$INEXISTENTES" ]; then
  echo
  echo "Estos módulos no están en esta versión de Odoo:$INEXISTENTES"
  echo "Puede ser que cambiaran de nombre entre versiones, o que sean de"
  echo "Enterprise. No se instala ninguno hasta resolverlo."
  exit 1
fi

if [ "$SOLO_LISTAR" -eq 1 ]; then
  echo
  echo "(--listar: no se instaló nada)"
  exit 0
fi

if [ -z "$PENDIENTES" ]; then
  echo
  echo "No hay nada que instalar."
  exit 0
fi

# ─── Instalar ────────────────────────────────────────────────────────────
#
# Todas en una sola corrida y no una por una: Odoo resuelve las dependencias
# entre ellas de golpe y escribe las vistas una vez. De a una, cada
# instalación recalcula lo que la anterior acababa de dejar.
LISTA="$(echo "$PENDIENTES" | tr ' ' ',' | sed 's/^,//')"

echo
echo "Instalando: $LISTA"
echo "Esto tarda varios minutos y no hay que interrumpirlo."
echo

docker compose run --rm odoo odoo -d "$BASE" -i "$LISTA" --stop-after-init

echo
echo "Reiniciando Odoo para que tome los módulos nuevos..."
docker compose restart odoo

echo
echo "Listo. Lo que sigue:"
echo
echo "  1. Entrar a Odoo y revisar Ajustes → Usuarios: las aplicaciones nuevas"
echo "     traen grupos de permisos que hay que repartir."
echo "  2. Crear el usuario de servicio de la integración con permisos"
echo "     acotados, y sacarle una clave de API."
echo "  3. Desde el cotizador:  npm run odoo-probar"
