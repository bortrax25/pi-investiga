// Extensión principal del paquete pi-investiga: registra /investiga en pi.
//   /investiga "<pregunta>" [--perfil general|finanzas|derecho-pe|tecnico] [--profundidad rapida|estandar|profunda]
//                           [--director sesion|autonomo|<proveedor/modelo>] [--operario <proveedor/modelo>]
//   /investiga continuar <carpeta|id>     retoma desde la revisión final
//   /investiga estado <carpeta|id>        muestra el estado y las últimas líneas del proceso
// Sin interfaz: pi -p '/investiga "<pregunta>" --profundidad estandar'
// Director:
//   sesion   (por defecto) → Opus por Claude Code (`claude -p`, cliente oficial con tu Pro)
//   autonomo              → modelo de OpenCode Go por el SDK (por defecto opencode-go/kimi-k3.1-pro)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { investigar, type Motor } from "../orquestador/pipeline.ts";
import { motorSdk } from "../orquestador/motor-sdk.ts";
import { motorClaude } from "../orquestador/motores.ts";

const OPERARIO = "opencode-go/deepseek-v4.1-flash";
const DIRECTOR_AUTONOMO = "opencode-go/kimi-k3.1-pro";

/** Separa argumentos respetando comillas. */
function partir(s: string): string[] {
  return [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

export default function (pi: any) {
  pi.registerCommand("investiga", {
    description: "Investigación con evidencia citada (Director + operarios DeepSeek). /investiga \"pregunta\" --profundidad estandar",
    handler: async (args: string, ctx: any) => {
      const a = partir(args ?? "");
      const opt = (k: string, d: string) => { const i = a.indexOf(`--${k}`); return i >= 0 ? a[i + 1] : d; };
      const base = process.env.PI_INVESTIGA_DIR ?? join(ctx.cwd, "investigaciones");
      const resolver = (x: string) => (x.includes("/") ? x : join(base, x));
      const decir = (m: string, nivel = "info") => (ctx.hasUI ? ctx.ui.notify(m, nivel) : console.log(m));

      if (a[0] === "estado") {
        const dir = resolver(a[1] ?? "");
        if (!existsSync(join(dir, "evidencia.db"))) return decir(`no existe la investigación ${dir}`, "error");
        const db = new DatabaseSync(join(dir, "evidencia.db"), { readOnly: true });
        const inv = db.prepare("select estado, ronda, profundidad from investigacion").get() as any;
        db.close();
        const ultimas = existsSync(join(dir, "proceso.log")) ? readFileSync(join(dir, "proceso.log"), "utf8").trim().split("\n").slice(-5).join("\n") : "";
        return decir(`${inv.estado} · ronda ${inv.ronda} · ${inv.profundidad}\n${ultimas}`);
      }

      const continuar = a[0] === "continuar" ? resolver(a[1] ?? "") : undefined;
      const pregunta = continuar ? null : a.find((x, i) => !x.startsWith("--") && !(i > 0 && a[i - 1].startsWith("--")));
      if (!pregunta && !continuar) return decir('uso: /investiga "pregunta" [--perfil p] [--profundidad d] [--director sesion|autonomo]  ·  /investiga continuar <id>  ·  /investiga estado <id>', "warning");

      const modoDir = opt("director", "sesion");
      const director: Motor = modoDir === "sesion" ? motorClaude : motorSdk;
      const modDirector = modoDir === "sesion" ? "opus" : modoDir === "autonomo" ? DIRECTOR_AUTONOMO : modoDir;

      ctx.ui?.setStatus?.("investiga", "investigando…");
      const r = await investigar({
        pregunta,
        perfil: opt("perfil", "general"),
        profundidad: opt("profundidad", "estandar") as any,
        base,
        continuar,
        operario: motorSdk,
        director,
        modOperario: opt("operario", OPERARIO),
        modDirector,
        esfuerzoDirector: opt("esfuerzo", "medium"),
        paralelo: Number(opt("paralelo", "6")),
        // Interfaz limpia: el detalle va a proceso.log; aquí solo los hitos.
        log: (l) => { if (/ronda|plan:|ENTREGADA|PAUSADA|FALLIDA|huecos|verificador:/.test(l)) ctx.ui?.setStatus?.("investiga", l.replace(/^\[\s*\d+s\]\s*/, "").slice(0, 80)); if (!ctx.hasUI) console.log(l); },
      });
      ctx.ui?.setStatus?.("investiga", undefined);

      if (r.estado === "ENTREGADA") {
        const md = readFileSync(r.informe!, "utf8");
        pi.sendMessage?.({ customType: "investiga-informe", content: md, display: true, details: { dir: r.dir } }, { triggerTurn: false });
        decir(`Informe listo (${r.veredicto}) → ${r.informe}`);
      } else {
        decir(`${r.estado}: ${r.motivo?.slice(0, 300)}\nCarpeta: ${r.dir}${r.estado === "PAUSADA" ? "\nRetomar más tarde: /investiga continuar " + r.id : ""}`, r.estado === "PAUSADA" ? "warning" : "error");
      }
    },
  });
}
