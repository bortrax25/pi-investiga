# Evaluación base-v4 (consolidada)

Última corrida de cada pregunta: fin-1←base-v4c, fin-2←base-v4b, fin-3←base-v4b, fin-4←base-v4b, tec-5←base-v4b; el resto de base-v4.
Director `opencode-go/kimi-k3.1-pro` · operarios `opencode-go/deepseek-v4.1-flash` · `estandar` · 15 preguntas.

| Métrica | Resultado | Umbral | |
|---|---|---|---|
| Citas verificables (verificador, sobre el borrador) | 97.5 % | ≥ 98 % | ❌ |
| Cobertura del plan (≥2 fuentes) | 96.9 % | ≥ 90 % | ✅ |
| Contradicciones conocidas explicadas | 100.0 % | 100 % | ✅ |
| Entregadas sin intervención (última corrida) | 100.0 % | ≥ 95 % | ✅ |
| Hechos clave correctos (oro) | 100.0 % | — | |
| Cita fuente primaria esperada | 100.0 % | — | |
| Frases con cifras sin cita | 0 | 0 | ✅ |
| Costo de Go (15 preguntas) | $6.01 | — | |
| Duración media | 28.9 min | — | |

| Id | Corrida | Hechos | Contradicciones | Citas | Cob. 2 f. |
|---|---|---|---|---|---|
| der-1 | base-v4 | ✅diez-anos ✅art-2001 | — | 96.8 % | 100.0 % |
| der-2 | base-v4 | ✅tres-meses ✅ampliacion ✅ds-003-97 | — | 99.2 % | 100.0 % |
| der-3 | base-v4 | ✅mayo-noviembre ✅dia-15 | — | 97.7 % | 100.0 % |
| der-4 | base-v4 | ✅treinta-dias ✅ley-27444 | — | 95.9 % | 100.0 % |
| der-5 | base-v4 | ✅65-anos ✅20-aportes ✅dl-19990 | — | 99.1 % | 100.0 % |
| fin-1 | base-v4c | ✅lima-1.97 ✅meta-1-3 | ✅lima-vs-nacional | 97.7 % | 100.0 % |
| fin-2 | base-v4b | ✅tasa-5 ✅siete-recortes | — | 97.6 % | 83.3 % |
| fin-3 | base-v4b | ✅pbi-3.3 | — | 97.5 % | 100.0 % |
| fin-4 | base-v4b | ✅ingresos-130.5 ✅data-center | ✅total-vs-datacenter | 95.0 % | 83.3 % |
| fin-5 | base-v4 | ✅apple-391 | — | 98.3 % | 100.0 % |
| tec-1 | base-v4 | ✅fecha ✅free-threaded ✅jit | — | 95.5 % | 87.5 % |
| tec-2 | base-v4 | ✅fecha ✅pg_basebackup ✅pg_combinebackup | — | 98.0 % | 100.0 % |
| tec-3 | base-v4 | ✅rfc-9114 ✅quic | — | 98.6 % | 100.0 % |
| tec-4 | base-v4 | ✅3.45 ✅binario | — | 100.0 % | 100.0 % |
| tec-5 | base-v4b | ✅stage-3 ✅experimental | — | 95.6 % | 100.0 % |

Nota: "sin intervención" de la tanda original fue 80 % (3 caídas por fallos de red de OpenCode); se corrigió con reintentos y las tres se recuperaron al repetirlas.
