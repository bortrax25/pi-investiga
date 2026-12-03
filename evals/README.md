# Evaluaciones (fase 4)

```
node evals/correr-evals.ts --etiqueta <nombre> [--profundidad estandar] [--paralelo 5] [--solo fin-1,tec-2]
                           [--director autonomo|opus|<proveedor/modelo>] [--operario <proveedor/modelo>]
node evals/puntuador/puntuar.ts <carpeta de una investigación>
```

Por defecto todo va por OpenCode Go (Director autónomo `kimi-k3.1-pro`, operarios DeepSeek V4.1 Flash 1017) y no usa el Pro. `--director opus` usa Claude Code: resérvalo para comparaciones finales.

- `preguntas/doradas.json`: 15 preguntas (5 por perfil: finanzas, derecho-pe, tecnico) con hechos clave verificados contra fuentes primarias el 2026-12-03, contradicciones conocidas y dominios primarios esperados.
- `resultados/<etiqueta>.{md,json}`: resumen contra los umbrales de ARQUITECTURA §12, más el detalle por pregunta. Las investigaciones quedan en `investigaciones/evals-<etiqueta>/`, fuera de git.

## Qué mide cada cosa

| Métrica | Cómo se calcula | Límite conocido |
|---|---|---|
| Citas verificables | Veredictos `respalda` / total del verificador sobre el **último borrador** | Mide antes de la revisión final; el auditor jefe corrige después, así que el informe final suele ser mejor que este número |
| Cobertura del plan | Subpreguntas con afirmaciones de ≥2 fuentes distintas | Es un proxy de "respuesta suficiente": no juzga si las afirmaciones responden el criterio |
| Contradicciones conocidas | Todos los patrones de la contradicción aparecen en el informe | Comprueba que ambas cifras estén presentes, no que la explicación sea correcta |
| Hechos clave | Expresión regular del hecho en el cuerpo del informe | Un patrón demasiado laxo puede dar falso positivo; revisar los ✅ dudosos a mano |
| Sin intervención | `ENTREGADA` y sin la marca "sin revisión final del Director" | — |
| Fuente primaria | Algún dominio citado coincide con los esperados | — |
| Cifras sin cita | `Evidencia.frasesSinCita` sobre el informe final | Heurística: cifras distintas de años sueltos |
