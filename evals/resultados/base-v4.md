# Evaluación base-v4

  Director: `opencode-go/kimi-k3.1-pro` · operarios: `opencode-go/deepseek-v4.1-flash` · profundidad: `estandar` · 15 preguntas

  ## Umbrales (ARQUITECTURA §12)

  | Métrica | Resultado | Umbral | |
  |---|---|---|---|
  | Citas verificables (verificador) | 96.8 % | ≥ 98 % | ❌ |
| Cobertura del plan (≥2 fuentes) | 94.6 % | ≥ 90 % | ✅ |
| Contradicciones conocidas explicadas | 0.0 % | 100 % | ❌ |
| Corridas sin intervención | 80.0 % | ≥ 95 % | ❌ |
  | Hechos clave correctos (oro) | 90.6 % | — | |
  | Cita al menos una fuente primaria esperada | 100.0 % | — | |
  | Frases con cifras sin cita | 0 | 0 | ✅ |
  | Costo total (USD según pi) | $5.86 | — | |
  | Duración media | 24.7 min | — | |

  ## Por pregunta

  | Id | Estado | Hechos | Contradicciones | Citas | Cob. 2 f. | Fuente primaria | Min | USD |
  |---|---|---|---|---|---|---|---|---|
  | der-1 | ENTREGADA | ✅diez-anos ✅art-2001 | — | 96.8 % | 100.0 % | ✅ | 38.6 | 0.69 |
| der-2 | ENTREGADA | ✅tres-meses ✅ampliacion ✅ds-003-97 | — | 99.2 % | 100.0 % | ✅ | 33.0 | 0.59 |
| der-3 | ENTREGADA | ✅mayo-noviembre ✅dia-15 | — | 97.7 % | 100.0 % | ✅ | 27.8 | 0.42 |
| der-4 | ENTREGADA | ✅treinta-dias ✅ley-27444 | — | 95.9 % | 100.0 % | ✅ | 30.6 | 0.58 |
| der-5 | ENTREGADA | ✅65-anos ✅20-aportes ✅dl-19990 | — | 99.1 % | 100.0 % | ✅ | 32.3 | 0.48 |
| fin-1 | FALLIDA | ❌lima-1.97 ❌meta-1-3 | ❌lima-vs-nacional | — | — | ❌ | 26.3 | 0.21 |
| fin-2 | ENTREGADA ⚠ | ✅tasa-5 ✅siete-recortes | — | 98.6 % | 100.0 % | ✅ | 26.4 | 0.31 |
| fin-3 | FALLIDA | ❌pbi-3.3 | — | — | — | ❌ | 18.8 | 0.20 |
| fin-4 | ENTREGADA | ✅ingresos-130.5 ✅data-center | ❌total-vs-datacenter | 95.5 % | 42.9 % | ✅ | 14.4 | 0.25 |
| fin-5 | ENTREGADA | ✅apple-391 | — | 98.3 % | 100.0 % | ✅ | 13.5 | 0.25 |
| tec-1 | ENTREGADA | ✅fecha ✅free-threaded ✅jit | — | 95.5 % | 87.5 % | ✅ | 22.9 | 0.38 |
| tec-2 | ENTREGADA | ✅fecha ✅pg_basebackup ✅pg_combinebackup | — | 98.0 % | 100.0 % | ✅ | 24.4 | 0.38 |
| tec-3 | ENTREGADA | ✅rfc-9114 ✅quic | — | 98.6 % | 100.0 % | ✅ | 21.2 | 0.41 |
| tec-4 | ENTREGADA | ✅3.45 ✅binario | — | 100.0 % | 100.0 % | ✅ | 11.7 | 0.22 |
| tec-5 | ENTREGADA | ✅stage-3 ✅experimental | — | 85.8 % | 100.0 % | ✅ | 27.9 | 0.48 |
  
- **fin-1** (FALLIDA): redactor: terminated: read ETIMEDOUT
- **fin-3** (FALLIDA): verificador: Stream ended without finish_reason
  