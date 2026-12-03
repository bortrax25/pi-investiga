# pi-investiga — contrato para Claude Code

Claude Code (con el Pro del usuario) **construye** este proyecto. El sistema **corre en pi** con modelos de OpenCode Go.

- Leer `ARQUITECTURA.md` antes de cualquier cambio de arquitectura (estructura actual en §15).
- La lógica vive en `src/orquestador/pipeline.ts`; los motores solo transportan llamadas. No duplicar lógica en `src/pi/` ni en `src/sim/`.
- Pi se extiende, no se bifurca: todo va en este paquete, instalable con `pi install`.
- Prohibido: el OAuth de Claude Pro/Max dentro de pi o en cualquier harness de terceros (`pi-cc-patch`, `pi-claude-max` y similares). Opus solo entra en el modo sesión, desde Claude Code.
- Subagentes de `agents/`: nunca `bash` ni escritura fuera de su carpeta de trabajo.
- Solo el Director modifica el árbol de subpreguntas.
- TypeScript estricto. Dependencias con versión exacta, revisadas y justificadas en el PR.
- Toda salida de modelo se valida contra `schemas/`; nunca se parsea texto libre.
- Cada extensión con pruebas y un `README.md` corto. Un PR por worktree de Orca; no tocar otro módulo sin decirlo.
- Sin claves en el repo (`OPENCODE_API_KEY` va en el entorno o en `auth.json` de pi).
