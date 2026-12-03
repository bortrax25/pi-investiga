# Hallazgos de la simulación (2026-12-02)

Banco de prueba: `src/sim/correr.ts` (misma máquina de estados que irá en pi). Cada rol corre como un proceso `claude -p` con el modelo fijado: Haiku 5.5 hace de operario (en lugar de DeepSeek) y Opus 5.5 hace de Director. El núcleo `src/evidencia` y `src/web` es el código definitivo.

## Corridas

| Corrida | Director | Profundidad | Tiempo | Fuentes | Afirmaciones | Fragmentos válidos | Citas respaldadas (verificador) | Hechos sin cita |
|---|---|---|---|---|---|---|---|---|
| r1 (subagentes en Claude Code) | Opus | rapida | — | 0 | 0 | — | — | — (cortada por el límite de 5 h de Pro) |
| humo | Haiku | rapida | 4,1 min | 10 | 35 | 100 % | 97,1 % | 1 (antes de la regla en código) |
| r2 | Opus | estandar | 12,4 min | 27 | 116 | 100 % | 96,5 % | 0 |
| r3 (intento 1) | Opus | estandar | — | 0 | 0 | — | — | — (límite semanal de Pro a los 82 s) |
| r3 | Opus | estandar | 11,9 min | 28 | 115 | 100 % | 93,7 % | 0 |
| r4 (búsqueda determinista + auditor) | Opus | rapida | 7,6 min | 4 | 14 | 100 % | 100 % (tras la corrección) | 0 |
| **d1 (configuración elegida: Opus + DeepSeek en pi)** | Opus medium | estandar | ~34 min (32 + 2 de `--continuar`) | 32 | 204 | 100 % | 97,1 % | 0 |
| **f3 (fase 3: /investiga dentro de pi, SDK, Director autónomo Kimi)** | kimi-k3.1-pro | rapida | 9,9 min | 9 | 67 | 100 % | **98,1 %** | 0 |
| a2 (agy) | Gemini 4 Hydrogen high | rapida | 5,7 min | 6 | 17 | 100 % | — (el verificador no guardó veredictos) | 0 |
| a3 (agy) | Gemini 4 Hydrogen high | rapida | 4,6 min | 4 | 12 | 100 % | 91,7 % | 0 |
| a4 (agy) | Gemini 4 Hydrogen high | rapida | — | — | — | — | — | — (cuota de Antigravity agotada: se reinicia en ~7 días) |

Pregunta de todas: "¿Qué tan rápido creció la economía peruana en 2025 y cuáles fueron sus principales motores?"

## Lo que funciona

- **Control de fragmentos al guardar:** 151 afirmaciones aceptadas y 1 rechazada. El 100 % de los fragmentos se vuelve a encontrar en su fuente en la verificación independiente.
- **Rondas:** en r2, el Director mantuvo abiertas 5 de 6 subpreguntas y la ronda 2 encontró los datos anuales de demanda que en `rapida` faltaban.
- **Contradicciones:** el informe de r2 explica 4, con su causa (periodo, método, agregado distinto) o como "sin resolver".
- **Validación con reintento:** el plan sin `resumen` (r1) y el informe final con cifras sin cita (r2) se rechazaron y se corrigieron solos.
- **Aislamiento:** cada operario ve solo sus herramientas, filtradas por `ROL` en el servidor.

## Problemas encontrados → estado

1. **Los subagentes de Claude Code ignoran `model: haiku`** y corren en Sonnet. → Resuelto: un proceso `claude -p --model haiku` por operario.
2. **El orquestador era un LLM** (Opus coordinando subagentes), lo que se aparta de §4. → Resuelto: orquestador en código.
3. **Las fuentes oficiales peruanas son PDF** (INEI, BCRP) y no se descargaban. → Resuelto con `unpdf`.
4. **Cadena TLS incompleta en inei.gob.pe** (Node la rechaza; curl y macOS no). → Resuelto: se descarga el intermedio declarado en el certificado (AIA chasing), solo ante ese error y con la verificación TLS completa.
5. **Hechos sin cita en el informe final.** → Resuelto: `Evidencia.frasesSinCita` rechaza el informe y la salida del Director.
6. **27 % de descargas fallidas** (12 de 44 por "texto insuficiente": páginas con JS; 2 HTTP 403). → Pendiente: navegador aislado (fase 6) y que el buscador penalice dominios con JS.
7. **Contradicciones entre lectores:** los lectores corren en paralelo y no se ven entre sí. En r2 se marcó solo 1 contradicción, aunque el informe explicó 4 (el redactor las encontró por su cuenta). → **Implementado, sin medir:** etapa `COTEJO` (1 llamada Haiku por ronda con todas las afirmaciones sin fragmentos), contradicciones con tipo `dato|periodo|metodo|agregado|redondeo`, solo entre fuentes distintas y sin duplicados. El lector ya no marca contradicciones.
8. **El buscador es el mayor consumidor:** 1,2 M de tokens de entrada en r2 (los resultados de WebSearch son enormes). → **Implementado, sin medir:** el buscador hace sus 2–4 búsquedas en paralelo en un solo turno y guarda en el siguiente (antes, 1 búsqueda por turno, y cada turno reenviaba todo lo anterior). En pi, además, `web_buscar` debe devolver solo título, URL y extracto corto.
9. **El Director gastó 2 reintentos** en la regla de citas. → Mitigado: la regla ahora está en su prompt.
10. **PDFs largos** (213 mil caracteres): el lector lee como máximo 3 ventanas de 30 mil. → Pendiente: en PDFs, `fuente_leer` con búsqueda por término.

11. **Al llegar al límite de uso, el orquestador seguía:** en r3 (límite semanal de Pro) cayeron los 6 buscadores y aun así llamó al Director. → Resuelto: un límite de uso pasa la corrida a `PAUSADA` (salida 2) y registra el evento `pausa`. Falta `continuar <id>` para retomarla.

## r3 frente a r2 (mismos modelos y pregunta; cambian cotejo, buscador y regla de citas en el prompt del Director)

| | r2 | r3 |
|---|---|---|
| Contradicciones registradas | 1 | **17** (5 de dato, 11 de periodo, 1 de método) |
| Subpreguntas con ≥2 fuentes | 83 % | **100 %** |
| Reintentos del Director | 2 | **0**; costo del Director 1,30 → 0,65 USD eq. |
| Tokens de entrada del buscador | 1,20 M (11 llamadas) | 1,29 M (14 llamadas): **sin mejora** |
| Descargas fallidas | 32 % | 44 % (22 de 55 por páginas con JS) |
| Citas respaldadas | 96,5 % | 93,7 % (5 parciales de 79) |

12. **El buscador de Claude Code no hace las búsquedas en paralelo:** aunque el prompt lo pide, Haiku usó 5–6 turnos por subpregunta (unos 95 mil tokens cada uno). Con agy fue 1 turno (unos 60 mil tokens). → Pendiente, y es una decisión de la fase 2 en pi: **búsqueda determinista**. El orquestador ejecuta las consultas del plan contra una API de búsqueda y el buscador-LLM solo puntúa una lista compacta (título, URL, extracto), en una llamada sin herramientas. Eso quita del todo los turnos de búsqueda del modelo.
13. **agy (Gemini 4 Hydrogen) como motor de operarios:** funciona con aislamiento por `--settings` (deny `command(*)`, `read_file/write_file/edit_file(*)`, `read_url/download_url/execute_url(*)`, `unsandboxed(*)`) + allow `mcp(evidencia/*)` (sin esto, en `-p` rechaza las herramientas MCP) + `.agents/mcp_config.json` en la carpeta de trabajo de cada operario. `search_web` no tiene regla de permiso. Límites: la cuota gratuita alcanzó para unas 3 corridas `rapida`. Gemini renombra parámetros (`texto` por `markdown`, `estado` por `veredicto`). → Resuelto en el servidor: los argumentos se validan contra el `inputSchema` y el error nombra lo que falta, lo que sobra y la firma esperada.
14. **Corridas simultáneas:** compartían `investigaciones/.actual` y podían repetir ID. → Resuelto: `INVESTIGACION_DIR` por corrida e ID con sufijo aleatorio.
15. **El verificador podía no guardar veredictos y la corrida seguía.** → Resuelto: cobertura obligatoria con un reintento sobre las faltantes; si no se completa, el informe queda marcado "verificación incompleta".
16. **Error en un operario cerraba la BD con otros en curso.** → Resuelto: cada etapa espera a todos (`allSettled`) antes de propagar el error.

17. **Búsqueda determinista (r4):** el buscador bajó de ~95 mil a ~10 mil tokens por subpregunta y no puede inventar URLs (elige por índice). → Resuelto. Pero Exa público respondió 429 a ~13 consultas simultáneas y dejó 2 de 4 subpreguntas sin resultados. → Resuelto: cola global (2 en paralelo, 400 ms entre arranques) + reintento exponencial; 13 consultas en 5,9 s sin errores.
18. **Auditor jefe dentro de la revisión final (r4):** con los fragmentos de las citas dudosas y una muestra de las aprobadas, Opus quitó 3 frases y matizó 2 que decían más que su fragmento, y detectó que el verificador aprobó A9 sin respaldo suficiente. → Funciona y no agrega llamadas de Opus.
19. **Configuración elegida** (ARQUITECTURA §14): Opus medium por Claude Code (Director + auditor) y operarios DeepSeek por OpenCode Go en `pi -p` con herramientas nativas. La extensión carga bien; Go aún responde "Select Global" (región), y el motor falla en 2 s con exit 3.

20. **Primera corrida real con DeepSeek (d1):** es la mejor hasta ahora. Cobertura con ≥2 fuentes 100 %, 35 contradicciones, solo 7 % de descargas fallidas (con el buscador agéntico eran 32–44 %: Exa entrega páginas con texto), 97,1 % de citas respaldadas y 0 hechos sin cita. Costo de Go: $0,26 a precio de catálogo según pi, 2 % de la ventana de 5 h según `/v1/usage` (≈$0,40, redondeado). Opus: $2,50 equivalentes, inflados por 3 revisiones finales rechazadas. Tardó más que con Haiku (DeepSeek es más lento y más exhaustivo: 227 citas en el primer borrador).
21. **La revisión final de Opus falló 3 veces por cifras sin cita y la corrida terminó sin informe.** → Resuelto: en el último intento las frases sin cita se eliminan de forma determinista (y quedan listadas en limitaciones); si Opus falla igual, se entrega el borrador verificado marcado "sin revisión final del Director". `--continuar <carpeta>` retoma desde la revisión final; así se recuperó d1 en 2 minutos.

22. **Fase 3 funcionando (f3):** `/investiga` corre dentro de pi; los operarios son sesiones del SDK en el mismo proceso, con las herramientas de evidencia como `customTools` sobre la misma BD. El Director autónomo (Kimi K3.1 Pro por Go) planificó y revisó sin rechazos. Primera corrida que supera el umbral de citas (98,1 % ≥ 98 %), con cobertura de 2 fuentes al 100 % y 0 hechos sin cita. Costo: $0,26 según pi (Director $0,15, operarios $0,10), 1 % de la ventana de 5 h de Go, **sin usar el Pro**.

## Costo y uso (r2, USD equivalente de API; con Pro no se cobra, pero consume la ventana de 5 h)

Director (Opus) 1,30 · buscador 0,70 · lector 0,14 · verificador 0,06 · redactor 0,05 · normalizador 0,00. Total ≈ 2,25.
