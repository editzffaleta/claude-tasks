#!/bin/bash
# Mantém o painel rodando em segundo plano e iniciando sozinho no login (launchd).
#   bin/service.sh install     instala e inicia
#   bin/service.sh uninstall   para e remove
set -euo pipefail

LABEL="com.claude-tasks.dashboard"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="${NODE:-$(command -v node)}"
DOMAIN="gui/$(id -u)"
# O log e a pasta de trabalho ficam fora da pasta do projeto. Com o projeto num disco externo,
# o macOS não deixa o launchd usar caminhos dentro dele, e o serviço nem chega a subir (EX_CONFIG).
LOGS="$HOME/Library/Logs/claude-tasks"

case "${1:-}" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents" "$DIR/data" "$LOGS"
    # Libera a porta caso o painel esteja rodando à mão.
    lsof -tiTCP:"${CLAUDE_TASKS_PORT:-4317}" -sTCP:LISTEN | xargs kill 2>/dev/null || true
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>--no-warnings</string>
    <string>$DIR/src/server.js</string>
  </array>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOGS/server.log</string>
  <key>StandardErrorPath</key><string>$LOGS/server.log</string>
</dict>
</plist>
EOF
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    # O launchd termina de descarregar o serviço depois que o bootout volta.
    # Registrar antes disso falha com "Bootstrap failed: 5: Input/output error".
    for _ in $(seq 1 50); do
      launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
      sleep 0.2
    done
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Painel rodando em http://localhost:${CLAUDE_TASKS_PORT:-4317} (inicia sozinho no login)."
    echo "Log: $LOGS/server.log"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Serviço removido."
    ;;
  *)
    echo "uso: $0 install|uninstall" >&2
    exit 1
    ;;
esac
