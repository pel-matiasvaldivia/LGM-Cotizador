#!/bin/sh
# Backup de Odoo: la base Y el filestore.
#
# LOS DOS, SIEMPRE. Odoo guarda los datos en Postgres pero los archivos en el
# disco, bajo /var/lib/odoo/filestore: los PDF de las facturas, los planos, las
# fotos de las partes. Un backup que sólo dumpea la base restaura un Odoo
# entero en el que cada adjunto da error. Y como la base restaura bien, el
# problema se descubre el día que alguien busca una factura vieja.
#
# Los dos archivos de una misma corrida llevan la misma marca de tiempo. Eso
# importa al restaurar: una base de hoy con un filestore de ayer deja adjuntos
# que la base menciona y no existen.
#
# Igual que en el cotizador: se genera, se verifica y se copia afuera. Un
# backup que vive en el mismo servidor que la base no es un backup.
#
# Variables (las de Postgres vienen del compose):
#   ODOO_DB                 base a respaldar (default logmetal)
#   BACKUP_RETENCION_DIAS   días que se conservan localmente (default 14)
#   BACKUP_CADA_SEGUNDOS    cada cuánto corre (default 86400)
#   BACKUP_REMOTO           destino rclone, ej: "b2:mi-bucket/erp"
#   RCLONE_CONFIG_*         credenciales del remoto (formato de rclone por env)
set -eu

DIR=/backups
FILESTORE=/var/lib/odoo/filestore
BASE="${ODOO_DB:-logmetal}"
RETENCION="${BACKUP_RETENCION_DIAS:-14}"
INTERVALO="${BACKUP_CADA_SEGUNDOS:-86400}"

log() { echo "[backup-erp] $(date '+%Y-%m-%d %H:%M:%S') $*"; }

preparar_remoto() {
  [ -z "${BACKUP_REMOTO:-}" ] && return 1
  command -v rclone >/dev/null 2>&1 && return 0

  log "instalando rclone para copiar a ${BACKUP_REMOTO}..."
  if apk add --no-cache rclone >/dev/null 2>&1; then
    return 0
  fi
  log "ERROR: no se pudo instalar rclone; esta vuelta queda sólo la copia local"
  return 1
}

respaldar() {
  marca="$(date +%Y%m%d_%H%M)"
  sql="$DIR/odoo_${BASE}_${marca}.sql.gz"
  archivos="$DIR/odoo_${BASE}_${marca}_filestore.tar.gz"

  # ── La base ──
  if ! pg_dump -h "${PGHOST:-odoo-db}" -U "${PGUSER:-odoo}" "$BASE" | gzip > "$sql"; then
    log "ERROR: falló pg_dump de ${BASE}; no se genera backup en esta vuelta"
    rm -f "$sql"
    return 1
  fi
  if ! gzip -t "$sql"; then
    log "ERROR: el dump salió corrupto; se descarta"
    rm -f "$sql"
    return 1
  fi

  # ── El filestore ──
  # Si todavía no hay adjuntos el directorio no existe, y eso no es un error:
  # se deja constancia y sigue.
  if [ -d "$FILESTORE/$BASE" ]; then
    if ! tar -czf "$archivos" -C "$FILESTORE" "$BASE"; then
      log "ERROR: falló el empaquetado del filestore; se descarta la vuelta entera"
      rm -f "$sql" "$archivos"
      return 1
    fi
    if ! gzip -t "$archivos"; then
      log "ERROR: el filestore salió corrupto; se descarta la vuelta entera"
      rm -f "$sql" "$archivos"
      return 1
    fi
  else
    log "aviso: todavía no hay filestore para ${BASE} (ningún adjunto cargado)"
    archivos=""
  fi

  peso_sql=$(du -h "$sql" | cut -f1)
  if [ -n "$archivos" ]; then
    log "listo: $(basename "$sql") ($peso_sql) + $(basename "$archivos") ($(du -h "$archivos" | cut -f1))"
  else
    log "listo: $(basename "$sql") ($peso_sql), sin filestore"
  fi

  # ── Afuera del servidor ──
  if preparar_remoto; then
    for f in "$sql" $archivos; do
      if rclone copy "$f" "$BACKUP_REMOTO" >/dev/null 2>&1; then
        log "copiado a ${BACKUP_REMOTO}: $(basename "$f")"
      else
        log "ERROR: no se pudo copiar $(basename "$f") a ${BACKUP_REMOTO}"
      fi
    done
  elif [ -z "${BACKUP_REMOTO:-}" ]; then
    log "AVISO: sin BACKUP_REMOTO, la copia queda sólo en este servidor"
  fi

  find "$DIR" -name "odoo_${BASE}_*" -type f -mtime "+${RETENCION}" -delete
}

log "backup del ERP cada ${INTERVALO}s, base ${BASE}, reteniendo ${RETENCION} días"
while true; do
  respaldar || true
  sleep "$INTERVALO"
done
