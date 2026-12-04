# Rúbricas y ejemplos (tu criterio de filtrado)

El **triador** (pasada 1 del filtro) decide con esto si una página descargada es `relevante`, `dudosa` o `descartada`, con una línea de motivo. Lo que descarta aparece al final del informe ("Fuentes descartadas y por qué") para que puedas auditarlo.

- `<perfil>.md`: la rúbrica escrita. Si no existe la del perfil, se usa `general.md`. **Las actuales son una versión 0 escrita por Claude a partir de las corridas: reemplázalas con tu criterio.**
- `ejemplos.json`: páginas reales aceptadas y descartadas, cada una con su porqué. Enseñan más que las reglas. Se inyectan (las más recientes del perfil, hasta 10) en cada llamada del triador.

## Calibrar (3–4 rondas)

```
node evals/calibrar.ts exportar <carpeta-de-investigación>   # genera calibracion.md con los veredictos del triador
# marca tu veredicto y tu porqué en la tabla (columnas "Tú" y "Por qué")
node evals/calibrar.ts importar <carpeta>/calibracion.md      # cada desacuerdo se vuelve un ejemplo nuevo
```

Pregunta para escribir la primera versión real: *en una investigación reciente, ¿qué buscabas y qué te hacía descartar una página en los primeros segundos?*
