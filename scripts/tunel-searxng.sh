#!/bin/zsh
# Abre (si no está abierto) el túnel SSH al SearXNG del PC: Mac 127.0.0.1:8888 → PC 127.0.0.1:8888.
# Normalmente no hace falta: el servicio de launchd com.pi-investiga.tunel-searxng lo mantiene abierto.
# SearXNG corre en el PC (C:\Users\Admin\searxng, tarea programada "SearXNG") y escucha solo en localhost.
PC=${PI_INVESTIGA_PC:-Admin@192.168.1.37}
if curl -s -m 3 -o /dev/null "http://127.0.0.1:8888/healthz"; then echo "túnel ya abierto"; exit 0; fi
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -f -N -L 8888:127.0.0.1:8888 "$PC" 2>/dev/null \
  && echo "túnel abierto → http://127.0.0.1:8888" || { echo "no se pudo abrir el túnel (¿PC apagado?). Se usará Exa."; exit 1; }
