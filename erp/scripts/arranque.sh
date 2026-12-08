#!/bin/sh
# Arranque de Odoo: arma la configuración desde el .env y le pasa el control
# al entrypoint de la imagen oficial.
#
# POR QUÉ NO UN odoo.conf EN EL REPO. Porque lleva la contraseña maestra, que
# es la que deja crear, duplicar y BORRAR bases enteras desde el navegador. Un
# archivo con esa clave versionado en git es la clave publicada. Acá el
# archivo se genera en cada arranque dentro del volumen de datos, y el secreto
# vive sólo en el .env del servidor.
#
# Lo que no se configura acá son los datos de conexión a la base: de eso se
# encarga el entrypoint oficial leyendo HOST, PORT, USER y PASSWORD, y además
# espera a que Postgres esté listo antes de arrancar.
set -eu

CONF=/var/lib/odoo/odoo.conf

# `workers = 0` corre todo en un proceso: alcanza para probar, pero una sola
# petición lenta —un informe, una explosión de materiales— congela a todos los
# demás. En producción van varios.
WORKERS="${ODOO_WORKERS:-2}"

# El administrador de bases deja crear y borrar bases desde el navegador con
# sólo la contraseña maestra. Fuera del primer arranque no tiene por qué estar
# accesible, y menos en un dominio público.
LIST_DB="${ODOO_LIST_DB:-False}"

cat > "$CONF" <<FIN
[options]
admin_passwd = ${ODOO_MASTER_PASSWORD}
data_dir = /var/lib/odoo
addons_path = /mnt/extra-addons,/usr/lib/python3/dist-packages/odoo/addons

; Odoo está detrás del túnel de Cloudflare. Sin esto arma los enlaces de los
; correos y las redirecciones con su propia dirección interna, y el cliente
; recibe un link a http://odoo:8069 que no existe fuera del servidor.
proxy_mode = True

list_db = ${LIST_DB}
workers = ${WORKERS}
max_cron_threads = 1

; Un presupuesto grande o un informe de producción tardan. Los límites de
; fábrica son para páginas web, no para un ERP que explota una lista de
; materiales de mil renglones.
limit_time_cpu = ${ODOO_LIMIT_TIME_CPU:-600}
limit_time_real = ${ODOO_LIMIT_TIME_REAL:-1200}
limit_time_real_cron = ${ODOO_LIMIT_TIME_REAL:-1200}
limit_memory_soft = ${ODOO_LIMIT_MEMORY_SOFT:-2147483648}
limit_memory_hard = ${ODOO_LIMIT_MEMORY_HARD:-2684354560}
FIN

# El entrypoint oficial lee de acá los datos de conexión si están, y si no los
# toma de las variables de entorno. Apuntarlo al mismo archivo evita que
# trabajen sobre configuraciones distintas.
ODOO_RC="$CONF"
export ODOO_RC

# Un comando puntual se pasa así:
#
#   docker compose run --rm odoo odoo -d logmetal -i base --stop-after-init
#
# El primer "odoo" es el servicio del compose y el segundo es el comando, que
# llega acá como argumento. Como más abajo lo agregamos nosotros, si no se
# saca queda escrito dos veces y Odoo se cae con un error sobre un argumento
# que nadie escribió.
if [ "${1:-}" = "odoo" ]; then shift; fi

echo "[arranque] Odoo con ${WORKERS} worker(s), administrador de bases: ${LIST_DB}"
exec /entrypoint.sh odoo -c "$CONF" "$@"
