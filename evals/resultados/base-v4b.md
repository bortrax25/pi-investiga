# Evaluación base-v4b

  Director: `opencode-go/kimi-k3.1-pro` · operarios: `opencode-go/deepseek-v4.1-flash` · profundidad: `estandar` · 5 preguntas

  ## Umbrales (ARQUITECTURA §12)

  | Métrica | Resultado | Umbral | |
  |---|---|---|---|
  | Citas verificables (verificador) | 96.4 % | ≥ 98 % | ❌ |
| Cobertura del plan (≥2 fuentes) | 91.7 % | ≥ 90 % | ✅ |
| Contradicciones conocidas explicadas | 50.0 % | 100 % | ❌ |
| Corridas sin intervención | 80.0 % | ≥ 95 % | ❌ |
  | Hechos clave correctos (oro) | 77.8 % | — | |
  | Cita al menos una fuente primaria esperada | 100.0 % | — | |
  | Frases con cifras sin cita | 0 | 0 | ✅ |
  | Costo total (USD según pi) | $1.46 | — | |
  | Duración media | 37.1 min | — | |

  ## Por pregunta

  | Id | Estado | Hechos | Contradicciones | Citas | Cob. 2 f. | Fuente primaria | Min | USD |
  |---|---|---|---|---|---|---|---|---|
  | fin-1 | FALLIDA | ❌lima-1.97 ❌meta-1-3 | ❌lima-vs-nacional | — | — | ❌ | 31.1 | 0.15 |
| fin-2 | ENTREGADA | ✅tasa-5 ✅siete-recortes | — | 97.6 % | 83.3 % | ✅ | 34.7 | 0.24 |
| fin-3 | ENTREGADA | ✅pbi-3.3 | — | 97.5 % | 100.0 % | ✅ | 41.2 | 0.45 |
| fin-4 | ENTREGADA | ✅ingresos-130.5 ✅data-center | ✅total-vs-datacenter | 95.0 % | 83.3 % | ✅ | 35.6 | 0.25 |
| tec-5 | ENTREGADA | ✅stage-3 ✅experimental | — | 95.6 % | 100.0 % | ✅ | 42.9 | 0.37 |
  
- **fin-1** (FALLIDA): redactor: sin respuesta tras 15 min (proceso 10542)
  