set -e
n=1
for area in pagos usuarios informes almacen; do
  mkdir -p test/$area
  for i in 1 2 3 4 5 6 7 8 9 10; do
    printf 'import { test, expect } from "bun:test";\n\ntest("%s caso %s", () => {\n  expect(%s).toBe(%s);\n});\n' "$area" "$i" "$((n % 7))" "$((n % 7))" > test/$area/caso-$i.test.ts
    n=$((n + 1))
  done
done
