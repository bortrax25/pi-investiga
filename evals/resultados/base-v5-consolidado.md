# Evaluación base-v5 (consolidada) frente a base-v4

base-v5 = SearXNG + Exa, triaje con rúbrica v0, Exa Contents de respaldo, revisor en frío y BCRPData (finanzas). der-2 ← base-v5b (tras el arreglo del redactor).

| Métrica | base-v4 | **base-v5** | Umbral |
|---|---|---|---|
| Citas verificables (verificador, borrador) | 97,5 % | **97.3 %** (5/15 preguntas ≥ 98 %) | ≥ 98 % |
| Cobertura del plan (≥2 fuentes) | 96,9 % | **99.0 %** | ≥ 90 % |
| Contradicciones conocidas explicadas | 100 % | **100.0 %** | 100 % |
| Entregadas sin intervención | 100 %* | **100.0 %** | ≥ 95 % |
| Hechos clave correctos | 100 % | **100.0 %** | — |
| Cita fuente primaria esperada | 100 % | **100.0 %** | — |
| Frases con cifras sin cita | 0 | **0** | 0 |
| Costo de Go (15 preguntas) | $6,01 | **$7.97** | — |
| Duración media | 28,9 min | **26.5 min** | — |

\* base-v4 consolidada tras repetir 3 preguntas caídas por fallos de red.

| Id | Corrida | Hechos | Contradicciones | Citas | Cob. 2 f. |
|---|---|---|---|---|---|
| der-1 | base-v5 | ✅diez-anos ✅art-2001 | — | 96.5 % | 85.7 % |
| der-2 | base-v5b | ✅tres-meses ✅ampliacion ✅ds-003-97 | — | 99.2 % | 100.0 % |
| der-3 | base-v5 | ✅mayo-noviembre ✅dia-15 | — | 98.0 % | 100.0 % |
| der-4 | base-v5 | ✅treinta-dias ✅ley-27444 | — | 95.7 % | 100.0 % |
| der-5 | base-v5 | ✅65-anos ✅20-aportes ✅dl-19990 | — | 97.1 % | 100.0 % |
| fin-1 | base-v5 | ✅lima-1.97 ✅meta-1-3 | ✅lima-vs-nacional | 95.3 % | 100.0 % |
| fin-2 | base-v5 | ✅tasa-5 ✅siete-recortes | — | 97.3 % | 100.0 % |
| fin-3 | base-v5 | ✅pbi-3.3 | — | 92.6 % | 100.0 % |
| fin-4 | base-v5 | ✅ingresos-130.5 ✅data-center | ✅total-vs-datacenter | 96.6 % | 100.0 % |
| fin-5 | base-v5 | ✅apple-391 | — | 100.0 % | 100.0 % |
| tec-1 | base-v5 | ✅fecha ✅free-threaded ✅jit | — | 98.2 % | 100.0 % |
| tec-2 | base-v5 | ✅fecha ✅pg_basebackup ✅pg_combinebackup | — | 97.9 % | 100.0 % |
| tec-3 | base-v5 | ✅rfc-9114 ✅quic | — | 100.0 % | 100.0 % |
| tec-4 | base-v5 | ✅3.45 ✅binario | — | 96.4 % | 100.0 % |
| tec-5 | base-v5 | ✅stage-3 ✅experimental | — | 99.2 % | 100.0 % |
