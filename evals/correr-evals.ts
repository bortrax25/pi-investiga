// Fase 4: corre las preguntas doradas y mide contra los umbrales de ARQUITECTURA §12.
// Uso: node evals/correr-evals.ts [--etiqueta base] [--profundidad estandar] [--paralelo 3]
//        [--solo fin-1,tec-2] [--director autonomo|opus|<proveedor/modelo>] [--operario <proveedor/modelo>]
// Por defecto todo va por OpenCode Go (Director autónomo Kimi): no usa tu Pro.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { investigar, RAIZ, type Motor, type Resultado } from "../src/orquestador/pipeline.ts";
import { motorPiCli, motorClaude } from "../src/orquestador/motores.ts";
import { puntuar, type Metricas } from "./puntuador/puntuar.ts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const etiqueta = arg("etiqueta", new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-"));
const profundidad = arg("profundidad", "estandar") as any;
const paralelo = Number(arg("paralelo", "3"));
const solo = arg("solo", "").split(",").filter(Boolean);
const modoDir = arg("director", "autonomo");
const modDirector = modoDir === "autonomo" ? "opencode-go/kimi-k3.1-pro" : modoDir;
const director: Motor = modDirector === "opus" ? motorClaude : motorPiCli;
const modOperario = arg("operario", "opencode-go/deepseek-v4.1-flash");

interface Hecho { id: string; descripcion: string; patron: string }
interface Contra { id: string; descripcion: string; patrones: string[] }
interface Pregunta { id: string; perfil: string; pregunta: string; hechos: Hecho[]; contradicciones: Contra[]; dominios: string[] }
const doradas: Pregunta[] = JSON.parse(readFileSync(join(RAIZ, "evals/preguntas/doradas.json"), "utf8")).preguntas
  .filter((p: Pregunta) => !solo.length || solo.includes(p.id));

const base = join(RAIZ, "investigaciones", `evals-${etiqueta}`);
mkdirSync(base, { recursive: true });

interface Fila {
  id: string; perfil: string; estado: string; minutos: number; motivo?: string; veredicto?: string;
  hechos: { id: string; ok: boolean }[]; contradicciones: { id: string; ok: boolean }[]; dominio_primario: boolean;
  usd: number; metricas?: Metricas;
}

/** Busca en el cuerpo del informe (sin la lista de fuentes ni el panel de proceso). */
function evaluarOro(p: Pregunta, r: Resultado, t0: number): Fila {
  const md = r.informe && existsSync(r.informe) ? readFileSync(r.informe, "utf8") : "";
  const cuerpo = md.split(/\n## Fuentes\n/)[0];
  const m = r.estado === "ENTREGADA" ? puntuar(r.dir) : undefined;
  const ok = (re: string) => new RegExp(re, "i").test(cuerpo);
  return {
    id: p.id, perfil: p.perfil, estado: r.estado, motivo: r.motivo, veredicto: r.veredicto,
    minutos: (Date.now() - t0) / 60000,
    hechos: p.hechos.map((h) => ({ id: h.id, ok: ok(h.patron) })),
    contradicciones: p.contradicciones.map((c) => ({ id: c.id, ok: c.patrones.every(ok) })),
    dominio_primario: !!m && m.dominios_citados.some((d) => p.dominios.some((e) => d === e || d.endsWith("." + e))),
    usd: r.usos.reduce((s, u) => s + u.usd, 0),
    metricas: m,
  };
}

// Cola con paralelismo limitado.
const filas: Fila[] = [];
let siguiente = 0;
async function trabajador() {
  while (siguiente < doradas.length) {
    const p = doradas[siguiente++];
    const t0 = Date.now();
    console.log(`▶ ${p.id} (${p.perfil}) ${p.pregunta}`);
    const r = await investigar({
      pregunta: p.pregunta, perfil: p.perfil, profundidad, base,
      operario: motorPiCli, director, modOperario, modDirector, esfuerzoDirector: "medium", paralelo: 4,
      log: (l) => { if (/ENTREGADA|PAUSADA|FALLIDA/.test(l)) console.log(`  ${p.id} ${l}`); },
    });
    const f = evaluarOro(p, r, t0);
    filas.push(f);
    escribir(); // resultados parciales: una interrupción no borra lo ya hecho
    console.log(`■ ${p.id}: ${f.estado} · hechos ${f.hechos.filter((h) => h.ok).length}/${f.hechos.length} · citas ${f.metricas ? (f.metricas.citas_respaldadas * 100).toFixed(1) + " %" : "—"} · ${f.minutos.toFixed(1)} min`);
  }
}

function escribir(): string {
  filas.sort((a, b) => a.id.localeCompare(b.id));
  // ---------- agregados contra §12 ----------
  const entregadas = filas.filter((f) => f.metricas);
  const media = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
  const hechosTot = filas.flatMap((f) => f.hechos), contraTot = filas.flatMap((f) => f.contradicciones);
  const agregados = {
    preguntas: filas.length,
    citas_respaldadas: media(entregadas.map((f) => f.metricas!.citas_respaldadas)),
    cobertura_2_fuentes: media(entregadas.map((f) => f.metricas!.cobertura_2_fuentes)),
    contradicciones_conocidas: contraTot.length ? contraTot.filter((c) => c.ok).length / contraTot.length : 1,
    hechos_clave: hechosTot.length ? hechosTot.filter((h) => h.ok).length / hechosTot.length : 0,
    sin_intervencion: filas.filter((f) => f.estado === "ENTREGADA" && !String(f.veredicto).includes("sin revisión")).length / filas.length,
    fuente_primaria: entregadas.filter((f) => f.dominio_primario).length / Math.max(1, entregadas.length),
    cifras_sin_cita: entregadas.reduce((s, f) => s + f.metricas!.frases_con_cifra_sin_cita, 0),
    usd_total: filas.reduce((s, f) => s + f.usd, 0),
    minutos_medios: media(filas.map((f) => f.minutos)),
  };
  const umbrales: [string, number, number, string][] = [
    ["Citas verificables (verificador)", agregados.citas_respaldadas, 0.98, "≥ 98 %"],
    ["Cobertura del plan (≥2 fuentes)", agregados.cobertura_2_fuentes, 0.9, "≥ 90 %"],
    ["Contradicciones conocidas explicadas", agregados.contradicciones_conocidas, 1, "100 %"],
    ["Corridas sin intervención", agregados.sin_intervencion, 0.95, "≥ 95 %"],
  ];

  const md = `# Evaluación ${etiqueta}

  Director: \`${modDirector}\` · operarios: \`${modOperario}\` · profundidad: \`${profundidad}\` · ${filas.length} preguntas

  ## Umbrales (ARQUITECTURA §12)

  | Métrica | Resultado | Umbral | |
  |---|---|---|---|
  ${umbrales.map(([n, v, u, t]) => `| ${n} | ${pct(v)} | ${t} | ${v >= u ? "✅" : "❌"} |`).join("\n")}
  | Hechos clave correctos (oro) | ${pct(agregados.hechos_clave)} | — | |
  | Cita al menos una fuente primaria esperada | ${pct(agregados.fuente_primaria)} | — | |
  | Frases con cifras sin cita | ${agregados.cifras_sin_cita} | 0 | ${agregados.cifras_sin_cita === 0 ? "✅" : "❌"} |
  | Costo total (USD según pi) | $${agregados.usd_total.toFixed(2)} | — | |
  | Duración media | ${agregados.minutos_medios.toFixed(1)} min | — | |

  ## Por pregunta

  | Id | Estado | Hechos | Contradicciones | Citas | Cob. 2 f. | Fuente primaria | Min | USD |
  |---|---|---|---|---|---|---|---|---|
  ${filas.map((f) => `| ${f.id} | ${f.estado}${f.veredicto?.includes("sin revisión") ? " ⚠" : ""} | ${f.hechos.map((h) => (h.ok ? "✅" : "❌") + h.id).join(" ")} | ${f.contradicciones.length ? f.contradicciones.map((c) => (c.ok ? "✅" : "❌") + c.id).join(" ") : "—"} | ${f.metricas ? pct(f.metricas.citas_respaldadas) : "—"} | ${f.metricas ? pct(f.metricas.cobertura_2_fuentes) : "—"} | ${f.dominio_primario ? "✅" : "❌"} | ${f.minutos.toFixed(1)} | ${f.usd.toFixed(2)} |`).join("\n")}
  ${filas.filter((f) => f.motivo).map((f) => `\n- **${f.id}** (${f.estado}): ${f.motivo!.slice(0, 300)}`).join("")}
  `;
  mkdirSync(join(RAIZ, "evals/resultados"), { recursive: true });
  writeFileSync(join(RAIZ, "evals/resultados", `${etiqueta}.json`), JSON.stringify({ etiqueta, modDirector, modOperario, profundidad, agregados, filas }, null, 2));
  writeFileSync(join(RAIZ, "evals/resultados", `${etiqueta}.md`), md);
  return md;

}

await Promise.all(Array.from({ length: Math.min(paralelo, doradas.length) }, trabajador));
console.log("\n" + escribir());
