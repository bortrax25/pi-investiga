# Evaluación base-v5

  Director: `opencode-go/kimi-k3.1-pro` · operarios: `opencode-go/deepseek-v4.1-flash` · profundidad: `estandar` · 15 preguntas

  ## Umbrales (ARQUITECTURA §12)

  | Métrica | Resultado | Umbral | |
  |---|---|---|---|
  | Citas verificables (verificador) | 97.2 % | ≥ 98 % | ❌ |
| Cobertura del plan (≥2 fuentes) | 99.0 % | ≥ 90 % | ✅ |
| Contradicciones conocidas explicadas | 100.0 % | 100 % | ✅ |
| Corridas sin intervención | 93.3 % | ≥ 95 % | ❌ |
  | Hechos clave correctos (oro) | 87.5 % | — | |
  | Cita al menos una fuente primaria esperada | 100.0 % | — | |
  | Frases con cifras sin cita | 0 | 0 | ✅ |
  | Costo total (USD según pi) | $7.64 | — | |
  | Duración media | 25.9 min | — | |

  ## Por pregunta

  | Id | Estado | Hechos | Contradicciones | Citas | Cob. 2 f. | Fuente primaria | Min | USD |
  |---|---|---|---|---|---|---|---|---|
  | der-1 | ENTREGADA | ✅diez-anos ✅art-2001 | — | 96.5 % | 85.7 % | ✅ | 41.8 | 0.86 |
| der-2 | FALLIDA | ❌tres-meses ❌ampliacion ❌ds-003-97 | — | — | — | ❌ | 21.7 | 0.33 |
| der-3 | ENTREGADA | ✅mayo-noviembre ✅dia-15 | — | 98.0 % | 100.0 % | ✅ | 36.3 | 0.62 |
| der-4 | ENTREGADA | ❌treinta-dias ✅ley-27444 | — | 95.7 % | 100.0 % | ✅ | 32.6 | 0.66 |
| der-5 | ENTREGADA | ✅65-anos ✅20-aportes ✅dl-19990 | — | 97.1 % | 100.0 % | ✅ | 34.0 | 0.77 |
| fin-1 | ENTREGADA | ✅lima-1.97 ✅meta-1-3 | ✅lima-vs-nacional | 95.3 % | 100.0 % | ✅ | 26.7 | 0.54 |
| fin-2 | ENTREGADA | ✅tasa-5 ✅siete-recortes | — | 97.3 % | 100.0 % | ✅ | 34.6 | 0.45 |
| fin-3 | ENTREGADA | ✅pbi-3.3 | — | 92.6 % | 100.0 % | ✅ | 28.5 | 0.51 |
| fin-4 | ENTREGADA | ✅ingresos-130.5 ✅data-center | ✅total-vs-datacenter | 96.6 % | 100.0 % | ✅ | 20.2 | 0.41 |
| fin-5 | ENTREGADA | ✅apple-391 | — | 100.0 % | 100.0 % | ✅ | 15.5 | 0.27 |
| tec-1 | ENTREGADA | ✅fecha ✅free-threaded ✅jit | — | 98.2 % | 100.0 % | ✅ | 21.9 | 0.51 |
| tec-2 | ENTREGADA | ✅fecha ✅pg_basebackup ✅pg_combinebackup | — | 97.9 % | 100.0 % | ✅ | 25.8 | 0.58 |
| tec-3 | ENTREGADA | ✅rfc-9114 ✅quic | — | 100.0 % | 100.0 % | ✅ | 9.8 | 0.26 |
| tec-4 | ENTREGADA | ✅3.45 ✅binario | — | 96.4 % | 100.0 % | ✅ | 19.5 | 0.40 |
| tec-5 | ENTREGADA | ✅stage-3 ✅experimental | — | 99.2 % | 100.0 % | ✅ | 20.0 | 0.48 |
  
- **der-2** (FALLIDA): no hay informe
  