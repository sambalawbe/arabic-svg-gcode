#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────
#  Arabic → GCode  |  Local development server
# ─────────────────────────────────────────────────────────
PORT=${1:-8080}
echo ""
echo "  خطّاط  Arabic → GCode Tool"
echo "  ─────────────────────────────"
echo "  Open in your browser:"
echo "  http://localhost:${PORT}"
echo ""
echo "  Press Ctrl+C to stop."
echo ""

# Try Python 3 first, then Python 2, then Node
if command -v python3 &>/dev/null; then
  python3 -m http.server "$PORT"
elif command -v python &>/dev/null; then
  python -m SimpleHTTPServer "$PORT"
elif command -v npx &>/dev/null; then
  npx -y serve . --listen "$PORT"
else
  echo "  ⚠  No HTTP server found."
  echo "     Install Python 3 or Node.js and try again."
  exit 1
fi
