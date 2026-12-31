set -e
mkdir -p logs
for i in $(seq 1 400); do echo "2026-12-20T10:$((i % 60)):00Z INFO api request ok id=$i"; done > logs/api.log
echo '2026-12-20T11:02:10Z ERROR api websocket closed code=1006 route=/pagos' >> logs/api.log
for i in $(seq 1 400); do echo "2026-12-20T10:$((i % 60)):00Z INFO worker job done id=$i"; done > logs/worker.log
echo '2026-12-20T11:02:09Z WARN worker heartbeat missed queue=pagos' >> logs/worker.log
for i in $(seq 1 400); do echo "10.0.0.$((i % 250)) GET /pagos 200"; done > logs/nginx.log
echo '10.0.0.7 GET /pagos 504 upstream timed out (60s)' >> logs/nginx.log
