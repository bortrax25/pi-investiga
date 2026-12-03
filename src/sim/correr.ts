// CLI de simulación: el mismo pipeline que /investiga en pi, con motores por proceso.
// Uso: node src/sim/correr.ts "<pregunta>" [--perfil general] [--profundidad rapida]
//        [--motor pi|claude|agy] [--operario <modelo>] [--director opus|<modelo>] [--esfuerzo medium]
//      node src/sim/correr.ts --continuar <carpeta>     (retoma desde la revisión final)
import { join } from "node:path";
import { investigar, RAIZ, type Motor } from "../orquestador/pipeline.ts";
import { motorClaude, motorAgy, motorPiCli } from "../orquestador/motores.ts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const continuar = (() => { const i = process.argv.indexOf("--continuar"); return i > 0 ? process.argv[i + 1] : undefined; })();
const pregunta = continuar ? null : process.argv[2];
if (!pregunta && !continuar) { console.error('uso: node src/sim/correr.ts "<pregunta>" [--perfil p] [--profundidad d]  |  --continuar <carpeta>'); process.exit(1); }

const motor = arg("motor", "pi") as "pi" | "claude" | "agy";
const MOTORES: Record<string, Motor> = { pi: motorPiCli, claude: motorClaude, agy: motorAgy };
const modDirector = arg("director", "opus");
// Director: Opus por Claude Code; un modelo gemini-* va por agy; uno "proveedor/modelo" (p. ej. opencode-go/kimi-k3.1-pro) va por pi.
const director: Motor = modDirector.startsWith("gemini") ? motorAgy : modDirector.includes("/") ? motorPiCli : motorClaude;

const r = await investigar({
  pregunta,
  perfil: arg("perfil", "general"),
  profundidad: arg("profundidad", "rapida") as any,
  base: join(RAIZ, "investigaciones"),
  continuar: continuar && (continuar.includes("/") ? continuar : join(RAIZ, "investigaciones", continuar)),
  operario: MOTORES[motor],
  director,
  modOperario: arg("operario", { pi: "opencode-go/deepseek-v4.1-flash", claude: "haiku", agy: "gemini-4-hydrogen-low" }[motor]),
  modDirector,
  esfuerzoDirector: arg("esfuerzo", "medium"),
  paralelo: Number(arg("paralelo", "4")),
  log: (l) => console.log(l),
});
process.exitCode = r.estado === "ENTREGADA" ? 0 : r.estado === "PAUSADA" ? 2 : 1;
