# gd-brainfuck-triggers

Interfaz web oscura para convertir pseudocódigo o Brainfuck directo en código Brainfuck, optimizarlo, simular su cinta de memoria y estructurar los resultados como Triggers de Geometry Dash.

## Flujo

1. Introduce pseudocódigo o cambia a **Brainfuck directo**.
2. Pulsa **Compilar**.
3. Consulta el código sin optimizar y optimizado.
4. Avanza o reproduce la cinta de memoria paso a paso.
5. Copia o descarga los Trigger/Item IDs en JSON.

## Modo Brainfuck directo

En este modo el editor conserva únicamente los operadores válidos: `>`, `<`, `+`, `-`, `[`, `]`, `.`, `,`. Los espacios, saltos de línea y demás caracteres se eliminan automáticamente. La interfaz avisa si los corchetes no están balanceados.

## Uso local

```bash
python3 -m http.server 4173
```

Abre `http://127.0.0.1:4173/index.html`.

## Importador de Geometry Dash

Usa el proyecto separado para importar los datos generados en Geometry Dash:

- Repositorio e instrucciones: https://github.com/HA4x/gd-brainfuck-importer
- Descargas: https://github.com/HA4x/gd-brainfuck-importer/releases

## Archivos principales

- `index.html` — interfaz y integración de módulos.
- `style.css` — diseño visual oscuro tipo editor.
- `src/compiler.js` — pseudocódigo a Brainfuck.
- `src/optimizer.js` — optimización conservando el comportamiento de 8 bits.
- `src/interpreter.js` — simulación paso a paso de la cinta.
- `src/gd.js` — traducción a Item IDs, Pickup, Count y Spawn.
