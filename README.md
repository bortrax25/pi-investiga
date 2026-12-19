# pi-investiga

**Sistema multiagente de investigación donde cada frase del informe final apunta a un fragmento literal de una fuente guardada. Lo que no tiene fragmento, no entra.**

Un *Director* planifica y revisa; ocho *operarios* buscan, leen, cotejan, redactan y verifican, cada uno con solo las herramientas de su rol. Toda la evidencia vive en SQLite + FTS5 y toda salida de modelo se valida contra un JSON Schema.

## Qué demuestra este proyecto

| | |
|---|---|
| **LLMs con tool calling** | 9 roles con herramientas propias (`web_buscar`, `afirmacion_agregar`, `evidencia_consultar`…) expuestas por un servidor MCP y como `customTools` del SDK de pi. El aislamiento lo da el código, no el prompt |
| **Modelado de datos** | `evidencia.db`: investigación → subpreguntas → candidatas → fuentes → afirmaciones → contradicciones → verificaciones, con búsqueda de texto completo (FTS5). Toda corrida se puede retomar desde la última etapa completa |
| **Contratos estrictos** | 10 JSON Schemas (`schemas/`) validados con `ajv`. Si un modelo falla, se reintenta con el error incluido y luego se escala a un modelo de respaldo |
| **Control determinista** | `afirmacion_agregar` **rechaza** una cita si el fragmento normalizado no aparece en el texto de la fuente. Las frases sin cita se eliminan del informe |
| **Evals y métricas** | Preguntas doradas, puntuador y rúbricas (`evals/`). Cada cambio se midió contra la corrida anterior (`sim/HALLAZGOS.md`) |
| **Independiente del modelo** | El modelo de cada rol es una línea de config: probado con Claude Opus/Haiku, DeepSeek, Kimi y Gemini |

## Resultados medidos

| | Primera corrida | Última corrida |
|---|---|---|
| Citas respaldadas por su fragmento | 96,5 % | **98,1 %** |
| Subpreguntas con ≥2 fuentes | 83 % | **100 %** |
| Hechos sin cita en el informe | algunos | **0** |
| Descargas fallidas | 32 % | **7 %** |
| Costo por investigación | ≈ $2,25 | **$0,26** |

El buscador pasó de ~95 mil a ~10 mil tokens por subpregunta al cambiar la búsqueda agéntica por búsqueda determinista: el modelo solo elige por índice y no puede inventar URLs.

## Pipeline

```text
CREADA → BRIEF → PLAN → BUSQUEDA → DESCARGA → LECTURA → COTEJO → HUECOS ─┐
                          ▲                                               │ (otra ronda)
                          └───────────────────────────────────────────────┘
                                                     → REDACCION → VERIFICACION → FINAL
```

Es una máquina de estados con persistencia en cada paso, operarios en paralelo controlados por un semáforo, cola global con reintento exponencial contra la API de búsqueda, pausa automática al llegar a un límite de uso y protección SSRF en las descargas.

Diseño completo: [`ARQUITECTURA.md`](ARQUITECTURA.md) · Bitácora de problemas y soluciones: [`sim/HALLAZGOS.md`](sim/HALLAZGOS.md)

## Stack

TypeScript · Node.js · SQLite + FTS5 · JSON Schema (ajv) · MCP · SDK de pi · Readability + unpdf (incluye PDFs oficiales de INEI y BCRP) · `node:test`

```bash
npm install
npm test        # 23 pruebas
npm run mcp     # servidor MCP de evidencia
```

## Cómo lo construí

Lo construí con Claude Code como copiloto. Yo definí la arquitectura (`ARQUITECTURA.md`), los contratos y las métricas, y la IA escribió la mayor parte del código. Cada cambio se aceptó solo si mejoraba las evals. La bitácora `sim/HALLAZGOS.md` registra cada problema que apareció en corridas reales y cómo se resolvió.
