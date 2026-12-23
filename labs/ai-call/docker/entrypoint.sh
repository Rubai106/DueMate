#!/bin/sh
# Writes the Asterisk settings from the templates, then runs Asterisk in the foreground.
set -eu
: "${LAN_IP:?}" "${PHONE_PASSWORD:?}" "${AGENT_PASSWORD:?}" "${SIM_PASSWORD:?}"
export CONTAINER_IP="$(hostname -i | awk '{print $1}')"
for f in /templates/*.conf; do
  envsubst '${LAN_IP} ${PHONE_PASSWORD} ${AGENT_PASSWORD} ${SIM_PASSWORD} ${CONTAINER_IP}' < "$f" > "/etc/asterisk/$(basename "$f")"
done
exec asterisk -f -vvv
