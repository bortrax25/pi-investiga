// Extensión de pi: registra las herramientas de evidencia de UN rol como herramientas nativas de pi.
// La lanza el orquestador así (motor "pi"):
//   ROL=lector INVESTIGACION_DIR=<carpeta> pi -p --no-builtin-tools --no-extensions -e src/pi/herramientas.ts ...
// Sin --no-builtin-tools el operario tendría read/bash/edit/write: el orquestador SIEMPRE lo pasa (ARQUITECTURA §2).
import { join } from "node:path";
import { appendFileSync } from "node:fs";
import { Evidencia } from "../evidencia/db.ts";
import { herramientasOperario, POR_ROL, desenvolver } from "../evidencia/herramientas.ts";
import { validarArgumentos } from "../comun/validar.ts";

export default function (pi: any) {
  const ROL = process.env.ROL ?? "";
  const DIR = process.env.INVESTIGACION_DIR ?? "";
  if (!POR_ROL[ROL]) throw new Error(`pi-investiga: ROL desconocido o ausente: "${ROL}"`);
  if (!DIR) throw new Error("pi-investiga: falta INVESTIGACION_DIR");

  let ev: Evidencia | null = null;
  const abrir = () => (ev ??= new Evidencia(join(DIR, "evidencia.db")));
  const log = (l: unknown) => { try { appendFileSync(join(DIR, "mcp.log"), JSON.stringify(l) + "\n"); } catch {} };
  const todas = herramientasOperario(abrir);

  for (const nombre of POR_ROL[ROL]) {
    const h = todas[nombre];
    pi.registerTool({
      name: nombre,
      label: nombre,
      description: h.description,
      parameters: h.inputSchema,
      prepareArguments: (args: unknown) => desenvolver(h.inputSchema, args ?? {}),
      async execute(_id: string, params: any) {
        const t0 = Date.now();
        try {
          validarArgumentos(nombre, h.inputSchema, params);
          const text = await h.run(params);
          log({ ts: new Date().toISOString(), tool: nombre, ms: Date.now() - t0, ok: true, motor: "pi" });
          return { content: [{ type: "text", text }], details: {} };
        } catch (e) {
          log({ ts: new Date().toISOString(), tool: nombre, ms: Date.now() - t0, ok: false, motor: "pi", rol: ROL, error: (e as Error).message, args: JSON.stringify(params).slice(0, 400) });
          throw e; // pi lo devuelve al modelo como resultado con error
        }
      },
    });
  }

  pi.on?.("session_shutdown", () => { ev?.cerrar(); ev = null; });
}
