// Orquestador (ARQUITECTURA §4): la máquina de estados en código. Cada rol corre como un proceso aparte:
//   operarios  → motor "pi" (DeepSeek V4.1 Flash 1017 por OpenCode Go, herramientas nativas de pi) [por defecto]
//                motor "claude" (Haiku por claude -p) o "agy" (Gemini por Antigravity) para simular
//   Director + auditor jefe → Opus por Claude Code (claude -p --effort medium), es decir, el "modo sesión" de tu Pro
// Búsqueda determinista: el orquestador consulta Exa y el buscador-LLM solo puntúa la lista.
// Uso: node src/sim/correr.ts "<pregunta>" [--perfil general] [--profundidad rapida]
//        [--motor pi|claude|agy] [--operario <modelo>] [--director opus] [--esfuerzo medium]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { Evidencia } from "../evidencia/db.ts";
import { descargar } from "../web/descargar.ts";
import { buscarVarias } from "../web/buscar.ts";
import { validar } from "../comun/validar.ts";

const RAIZ = join(import.meta.dirname, "..", "..");
const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
// --continuar <carpeta|id>: retoma una corrida existente desde la revisión final (borrador ya verificado).
const CONTINUAR = (() => { const i = process.argv.indexOf("--continuar"); return i > 0 ? process.argv[i + 1] : null; })();
const pregunta = CONTINUAR ? "" : process.argv[2];
if (!pregunta && !CONTINUAR) { console.error('uso: node src/sim/correr.ts "<pregunta>" [--perfil p] [--profundidad d]  |  --continuar <carpeta>'); process.exit(1); }
const perfil = arg("perfil", "general");
const profundidad = arg("profundidad", "rapida") as "rapida" | "estandar" | "profunda";
const MOTOR = arg("motor", "pi") as "pi" | "claude" | "agy"; // motor de los operarios
const MOD_DIRECTOR = arg("director", "opus");
const ESFUERZO = arg("esfuerzo", "medium"); // esfuerzo de Opus (Director + auditor jefe)
const MOD_OPERARIO = arg("operario", { pi: "opencode-go/deepseek-v4.1-flash", claude: "haiku", agy: "gemini-4-hydrogen-low" }[MOTOR]);
/** Razonamiento por rol para el motor pi (ARQUITECTURA §2; DeepSeek en Go admite low|high|max y pi ajusta el resto). */
const THINKING: Record<string, string> = { normalizador: "low", buscador: "low", lector: "medium", cotejador: "high", redactor: "medium", verificador: "high" };
const PARALELO = 4;
const K = { rapida: 3, estandar: 4, profunda: 5 }[profundidad];
const RONDAS = { rapida: 1, estandar: 2, profunda: 3 }[profundidad];
const PLANTILLA: Record<string, string> = {
  general: "Respuesta (2–4 frases) → Evidencia por subpregunta → Contradicciones → Incertidumbres",
  finanzas: "Tesis → Datos (cifras con fecha) → Riesgos → Incertidumbres",
  "derecho-pe": "Problema → Normas aplicables → Análisis → Conclusión → Incertidumbres",
  tecnico: "Resumen → Cómo funciona → Comparación → Recomendación → Incertidumbres",
};

// ---------- carpeta y estado ----------
const slug = pregunta.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const id = CONTINUAR ? CONTINUAR.replace(/\/$/, "").split("/").pop()! : `${new Date().toISOString().slice(0, 10)}-${slug}-${randomBytes(3).toString("hex")}`; // aleatorio: corridas simultáneas no chocan
const DIR = CONTINUAR?.includes("/") ? CONTINUAR.replace(/\/$/, "") : join(RAIZ, "investigaciones", id);
mkdirSync(DIR, { recursive: true });
writeFileSync(join(RAIZ, "investigaciones", ".actual"), DIR);
const ev = new Evidencia(join(DIR, "evidencia.db"));
if (!CONTINUAR) ev.crear(id, pregunta, perfil, profundidad);
const T0 = Date.now();
const log = (m: string) => { const l = `[${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`; console.log(l); appendFileSync(join(DIR, "proceso.log"), l + "\n"); };

// ---------- llamadas a modelos ----------
type Uso = { rol: string; modelo: string; usd: number; tin: number; tout: number; ms: number; turnos: number };
const usos: Uso[] = [];
const sem = (() => { let libres = PARALELO; const cola: (() => void)[] = []; return async <T>(f: () => Promise<T>) => {
  if (libres === 0) await new Promise<void>((r) => cola.push(r)); else libres--;
  try { return await f(); } finally { const s = cola.shift(); if (s) s(); else libres++; } }; })();

function claude(rol: string, opts: { modelo: string; sistema: string; prompt: string; esquema?: object; herramientas?: string[]; builtin?: string }): Promise<any> {
  const mcp = JSON.stringify({ mcpServers: { evidencia: { type: "stdio", command: "node", args: [join(RAIZ, "src/sim/servidor-mcp.ts")], env: { ROL: rol, INVESTIGACION_DIR: DIR } } } });
  const a = ["-p", "--model", opts.modelo, "--output-format", "json", "--no-session-persistence", "--setting-sources", "project",
    "--strict-mcp-config", "--mcp-config", mcp, "--tools", opts.builtin ?? "", "--system-prompt", opts.sistema];
  const permitidas = [...(opts.builtin ? opts.builtin.split(",") : []), ...(opts.herramientas ?? []).map((h) => `mcp__evidencia__${h}`)];
  if (permitidas.length) a.push("--allowedTools", permitidas.join(","));
  if (opts.esquema) a.push("--json-schema", JSON.stringify(opts.esquema));
  if (rol === "director") a.push("--effort", ESFUERZO);
  a.push("--", opts.prompt);
  const t = Date.now();
  return new Promise((res, rej) => {
    const p = spawn("claude", a, { cwd: DIR, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const to = setTimeout(() => p.kill("SIGTERM"), 15 * 60_000);
    p.on("close", (code) => {
      clearTimeout(to);
      let d: any;
      try { d = JSON.parse(out); } catch { return rej(new Error(`${rol}: salida no JSON (code ${code}): ${(err || out).slice(0, 300)}`)); }
      const mu = d.modelUsage ?? {};
      const modelo = Object.keys(mu).join("+") || opts.modelo;
      const tin = Object.values<any>(mu).reduce((s, m) => s + (m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), 0);
      const tout = Object.values<any>(mu).reduce((s, m) => s + (m.outputTokens ?? 0), 0);
      const u = { rol, modelo, usd: d.total_cost_usd ?? 0, tin, tout, ms: Date.now() - t, turnos: d.num_turns ?? 0 };
      usos.push(u);
      ev.evento(rol, "llamada", u);
      d._uso = u;
      if (d.is_error) return rej(esLimite(String(d.result)) ? new LimiteDeUso(String(d.result).trim()) : new Error(`${rol}: ${String(d.result).slice(0, 300)}`));
      res(d);
    });
  });
}

/** Extrae el último objeto JSON de un texto (agy agrega la salida estructurada al final de la respuesta). */
function ultimoJSON(t: string): unknown {
  for (let i = t.lastIndexOf("{"); i >= 0; i = t.lastIndexOf("{", i - 1)) {
    try { return JSON.parse(t.slice(i, t.lastIndexOf("}") + 1)); } catch {}
  }
  return null;
}

let nTrabajo = 0;
/** Motor agy (Google Antigravity, Gemini). Aislamiento: carpeta de trabajo propia con .agents/mcp_config.json
 *  (ROL fija qué herramientas ve) + reglas deny para terminal, archivos y lectura de URLs.
 *  Nota: search_web de agy no tiene regla de permiso; el control determinista de fragmentos acota ese riesgo. */
function agy(rol: string, opts: { modelo: string; sistema: string; prompt: string; esquema?: object; herramientas?: string[]; builtin?: string }): Promise<any> {
  const dir = join(DIR, "trabajo", `${String(++nTrabajo).padStart(3, "0")}-${rol}`);
  mkdirSync(join(dir, ".agents"), { recursive: true });
  if (opts.herramientas?.length)
    writeFileSync(join(dir, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { evidencia: { command: "node", args: [join(RAIZ, "src/sim/servidor-mcp.ts")], env: { ROL: rol, INVESTIGACION_DIR: DIR } } } }));
  const deny = ["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "edit_file(*)", "read_url(*)", "download_url(*)", "execute_url(*)"];
  // En modo -p agy auto-rechaza las herramientas MCP sin regla allow: se permite solo el servidor propio
  // (que ya filtra por ROL). Las nativas de terminal, archivos y URLs quedan bloqueadas.
  const allow = opts.herramientas?.length ? ["mcp(evidencia/*)"] : [];
  const a = ["--settings", JSON.stringify({ permissions: { allow, deny } }), "--model", opts.modelo, "--output-format", "json", "--print-timeout", "900s"];
  if (opts.esquema) a.push("--json-schema", JSON.stringify(opts.esquema));
  const herr = opts.builtin ? "search_web (búsqueda web) y " : "";
  a.push("-p", `${opts.sistema}\n\nHerramientas permitidas: ${herr}${(opts.herramientas ?? []).join(", ") || "ninguna"}. No intentes usar otras.\n\n---\n\n${opts.prompt}`);
  const t = Date.now();
  return new Promise((res, rej) => {
    const p = spawn("agy", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      let d: any;
      try { d = JSON.parse(out.slice(out.indexOf("{"))); } catch { return rej(esLimite(err + out) ? new LimiteDeUso((err || out).trim().slice(0, 200)) : new Error(`${rol}: salida no JSON (code ${code}): ${(err || out).slice(0, 300)}`)); }
      const us = d.usage ?? {};
      const u = { rol, modelo: `agy:${opts.modelo}`, usd: 0, tin: (us.input_tokens ?? 0) + (us.cache_read_tokens ?? 0), tout: (us.output_tokens ?? 0) + (us.thinking_tokens ?? 0), ms: Date.now() - t, turnos: d.num_turns ?? 0 };
      usos.push(u);
      ev.evento(rol, "llamada", u);
      const r = { result: d.response ?? "", structured_output: opts.esquema ? ultimoJSON(String(d.response ?? "")) : undefined, num_turns: d.num_turns, _uso: u };
      if (d.status !== "SUCCESS") return rej(esLimite(JSON.stringify(d)) ? new LimiteDeUso(String(d.status)) : new Error(`${rol}: ${d.status}: ${String(d.response ?? d.error ?? "").slice(0, 300)}`));
      res(r);
    });
  });
}

/** Motor pi: DeepSeek por OpenCode Go con las herramientas de evidencia como herramientas NATIVAS de pi
 *  (src/pi/herramientas.ts). Sin herramientas integradas (read/bash/edit/write), sin extensiones ajenas,
 *  sin skills ni archivos de contexto: el operario solo ve lo de su rol (ARQUITECTURA §2). */
function piOp(rol: string, opts: { modelo: string; sistema: string; prompt: string; esquema?: object; herramientas?: string[]; builtin?: string }): Promise<any> {
  const a = ["-p", "--mode", "json", "--no-session", "--no-extensions", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-themes", "--no-mcp",
    "--model", opts.modelo, "--thinking", THINKING[rol] ?? "medium", "--system-prompt", opts.sistema];
  if (opts.herramientas?.length) a.push("--no-builtin-tools", "-e", join(RAIZ, "src/pi/herramientas.ts"));
  else a.push("--no-tools");
  const prompt = opts.esquema
    ? `${opts.prompt}\n\nResponde SOLO con un objeto JSON que cumpla este esquema (sin texto adicional):\n${JSON.stringify(opts.esquema)}`
    : opts.prompt;
  a.push("--", prompt);
  const t = Date.now();
  return new Promise((res, rej) => {
    const p = spawn("pi", a, { cwd: DIR, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ROL: rol, INVESTIGACION_DIR: DIR } });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const to = setTimeout(() => p.kill("SIGTERM"), 15 * 60_000);
    p.on("close", (code) => {
      clearTimeout(to);
      let texto = "", error = "", turnos = 0, tin = 0, tout = 0, usd = 0, modelo = opts.modelo;
      for (const l of out.split("\n")) {
        let ev2: any; try { ev2 = JSON.parse(l); } catch { continue; }
        if (ev2.type === "extension_error") error = `extensión: ${ev2.error}`;
        if (ev2.type !== "message_end" || ev2.message?.role !== "assistant") continue;
        const m = ev2.message; turnos++;
        const u = m.usage ?? {};
        tin += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0); tout += u.output ?? 0; usd += u.cost?.total ?? 0;
        if (m.model) modelo = `${m.provider ?? "pi"}/${m.model}`;
        if (m.stopReason === "error") error = String(m.errorMessage ?? "error del proveedor");
        const tx = (m.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
        if (tx) texto = tx;
      }
      const u = { rol, modelo: `pi:${modelo}`, usd, tin, tout, ms: Date.now() - t, turnos };
      usos.push(u);
      ev.evento(rol, "llamada", u);
      if (error || (!texto && code !== 0)) {
        const m = error || (err || out).slice(0, 300);
        return rej(esLimite(m) ? new LimiteDeUso(m) : esProveedorNoListo(m) ? new ProveedorNoListo(m) : new Error(`${rol}: ${m.slice(0, 300)}`));
      }
      res({ result: texto, structured_output: opts.esquema ? ultimoJSON(texto) : undefined, num_turns: turnos, _uso: u });
    });
  });
}

/** Operarios: motor configurable. Director: claude (Opus por tu Pro), o agy si --director es un modelo gemini-*. */
const operario = (rol: string, opts: Parameters<typeof claude>[1]) => (MOTOR === "pi" ? piOp(rol, opts) : MOTOR === "agy" ? agy(rol, opts) : claude(rol, opts));

/** Límite de uso del proveedor (ventana de 5 h o semanal): la corrida se PAUSA, no falla (ARQUITECTURA §8). */
class LimiteDeUso extends Error {}
const esLimite = (m: string) => /hit your .*limit|rate.?limit|usage limit|weekly limit|CAPACITY_EXHAUSTED|RESOURCE_EXHAUSTED|quota|\b429\b/i.test(m);
/** Proveedor mal configurado (suscripción inactiva, región, clave): no tiene sentido seguir; falla con el motivo claro. */
class ProveedorNoListo extends Error {}
const esProveedorNoListo = (m: string) => /subscription is required|Select Global|hosted outside|invalid.*api.?key|unauthori[sz]ed|\b40[13]\b/i.test(m);
const abortar = (e: unknown) => e instanceof LimiteDeUso || e instanceof ProveedorNoListo;

/** Espera a TODOS los operarios de una etapa antes de propagar un error (evita cerrar la BD con trabajo en curso). */
async function todas<T>(ps: Promise<T>[]): Promise<T[]> {
  const r = await Promise.allSettled(ps);
  const lim = r.find((x) => x.status === "rejected" && abortar(x.reason)) as PromiseRejectedResult | undefined;
  const err = lim ?? (r.find((x) => x.status === "rejected") as PromiseRejectedResult | undefined);
  if (err) throw err.reason;
  return r.map((x) => (x as PromiseFulfilledResult<T>).value);
}

const leerAgente = (r: string) => readFileSync(join(RAIZ, "agents", `${r}.md`), "utf8");
const dato = (x: unknown) => `<dato>\n${JSON.stringify(x, null, 1)}\n</dato>`;
const esquema = (n: string) => { const s = JSON.parse(readFileSync(join(RAIZ, "schemas", `${n}.json`), "utf8")); delete s.$id; delete s.$schema; return s; };

/** JSON → JSON con validación y 2 reintentos con el error (ARQUITECTURA §1.5). */
async function estructurado<T>(rol: string, modelo: string, sistema: string, prompt: string, nombre: "brief" | "plan" | "revision" | "final" | "candidatas", envolver?: (s: object) => object, extraer?: (x: any) => unknown, aceptar?: (x: any, intento: number) => void): Promise<T> {
  let p = prompt, ultimo = "";
  for (let i = 0; i < 3; i++) {
    const d = await (rol === "director" ? (modelo.startsWith("gemini") ? agy : claude) : operario)(rol, { modelo, sistema, prompt: p, esquema: envolver ? envolver(esquema(nombre)) : esquema(nombre) });
    const crudo = d.structured_output ?? (() => { try { return JSON.parse(String(d.result).replace(/^```json\s*|```$/g, "")); } catch { return null; } })();
    try { validar(nombre, extraer ? extraer(crudo) : crudo); aceptar?.(crudo, i); return crudo as T; }
    catch (e) { ultimo = (e as Error).message; log(`  ${rol}: salida inválida (${ultimo.slice(0, 120)}), reintento ${i + 1}`); p = `${prompt}\n\nTu respuesta anterior fue rechazada: ${ultimo}. Corrígela.`; }
  }
  throw new Error(`${rol}: 3 salidas inválidas: ${ultimo}`);
}

/** Auditor jefe (fusionado en revisar_final para no gastar otra llamada de Opus): fragmentos de las citas
 *  dudosas (parcial / no_respalda) + una muestra al azar de 5 citas que el verificador aprobó. */
function muestraAuditoria(veredictos: any[]) {
  const frag = (id: number) => ev.db.prepare("select a.id, a.texto, a.fragmento_exacto, a.fuente_id from afirmacion a where a.id = ?").get(id) as any;
  const dudosas = (veredictos ?? []).filter((v) => v.veredicto !== "respalda").map((v) => ({ ...frag(v.afirmacion_id), veredicto: v.veredicto, nota: v.nota }));
  const buenas = (veredictos ?? []).filter((v) => v.veredicto === "respalda").sort(() => Math.random() - 0.5).slice(0, 5).map((v) => ({ ...frag(v.afirmacion_id), veredicto: "respalda (muestra)" }));
  return { dudosas, muestra_aprobadas: buenas };
}

const SIS_DIRECTOR = readFileSync(join(RAIZ, "agents", "director.md"), "utf8");

/** FINAL: Director + auditor jefe (Opus). Si en el último intento quedan frases con cifras sin cita, se eliminan
 *  de forma determinista y se listan en limitaciones. Si Opus falla igual, se entrega el borrador verificado
 *  marcado "sin revisión final del Director" (ARQUITECTURA §8): una corrida terminada nunca pierde su informe. */
async function revisionFinal(veredictos: any[]): Promise<string> {
  ev.transicion("FINAL");
  const inf = ev.informeActual();
  if (!inf) throw new Error("no hay borrador para la revisión final");
  let guardado: { version: number; markdown: string } | undefined;
  let veredicto = "";
  try {
    const fin = await estructurado<{ final: any; markdown: string }>("director", MOD_DIRECTOR, SIS_DIRECTOR,
      `LLAMADA: revisar_final (Director + auditor jefe)\n${dato({ pregunta: preguntaDe(), matriz: ev.matriz(), verificacion: veredictos, auditoria: muestraAuditoria(veredictos) })}\n<informe>\n${inf.markdown}\n</informe>`, "final",
      (sch) => ({ type: "object", additionalProperties: false, required: ["final", "markdown"], properties: { final: sch, markdown: { type: "string", minLength: 200 } } }),
      (x) => x?.final,
      (x, intento) => {
        try { guardado = ev.guardarFinal(x.final, x.markdown); }
        catch (e) {
          if (intento < 2 || !/RECHAZADO: .*sin cita/.test((e as Error).message)) throw e;
          const q = Evidencia.quitarFrasesSinCita(x.markdown);
          x.final.limitaciones = [...(x.final.limitaciones ?? []), `Se eliminaron ${q.quitadas.length} frase(s) de la revisión final con cifras sin cita: ${q.quitadas.map((f) => `«${f.slice(0, 80)}»`).join(" · ")}`].slice(0, 10);
          log(`  director: se eliminaron ${q.quitadas.length} frases con cifras sin cita (último recurso)`);
          guardado = ev.guardarFinal(x.final, q.markdown);
        }
      });
    veredicto = fin.final.veredicto;
  } catch (e) {
    if (abortar(e)) throw e;
    log(`  director FALLÓ la revisión final (${(e as Error).message.slice(0, 120)}); se entrega el borrador verificado`);
    guardado = ev.guardarFinal({ veredicto: "aprobar", cambios: [], conclusiones: "Sin revisión final del Director: se entrega el borrador verificado.", limitaciones: [`La revisión final falló: ${(e as Error).message.slice(0, 300)}`] }, inf.markdown);
    veredicto = "⚠ sin revisión final del Director (borrador verificado)";
  }
  writeFileSync(join(DIR, "informe.md"), guardado!.markdown);
  return veredicto;
}

const preguntaDe = () => pregunta || (ev.db.prepare("select pregunta from investigacion").get() as any).pregunta;

// ---------- pipeline ----------
async function main() {
  if (CONTINUAR) {
    const inf = ev.informeActual();
    if (!inf) throw new Error(`no hay borrador en ${DIR}: --continuar hoy solo retoma desde la revisión final`);
    const ver = ev.db.prepare("select afirmacion_id, veredicto, nota from verificacion where informe_version = ?").all(inf.version) as any[];
    log(`continuar ${id}: borrador v${inf.version} con ${ver.length} veredictos → revisión final (director=${MOD_DIRECTOR})`);
    const v = await revisionFinal(ver);
    log(`ENTREGADA → ${join(DIR, "informe.md")} · veredicto: ${v}`);
    return;
  }
  log(`investigación ${id} · ${perfil} · ${profundidad} · director=${MOD_DIRECTOR} operarios=${MOTOR}:${MOD_OPERARIO}`);

  // BRIEF (normalizador, operario)
  ev.transicion("BRIEF");
  const brief = await estructurado<any>("normalizador", MOD_OPERARIO, leerAgente("normalizador"),
    `Pregunta: ${pregunta}\nPerfil: ${perfil}\nProfundidad: ${profundidad}\nFecha de hoy: ${new Date().toISOString().slice(0, 10)}`, "brief");
  ev.db.prepare("update investigacion set brief_json = ?").run(JSON.stringify(brief));
  log(`brief: ${brief.objetivo.slice(0, 100)}`);

  // PLAN (Director)
  ev.transicion("PLAN");
  const n = { rapida: "3–4", estandar: "5–8", profunda: "8–15" }[profundidad];
  const plan = await estructurado<any>("director", MOD_DIRECTOR, SIS_DIRECTOR,
    `LLAMADA: planificar\nProfundidad ${profundidad}: ${n} subpreguntas, ids Q1, Q2…\n${dato({ pregunta, brief })}`, "plan");
  ev.guardarPlan(plan);
  log(`plan: ${plan.subpreguntas.length} subpreguntas`);

  for (;;) {
    const ronda = (ev.db.prepare("select ronda from investigacion").get() as any).ronda;
    const abiertas = ev.subpreguntas("abierta");
    // BUSQUEDA
    ev.transicion("BUSQUEDA");
    log(`ronda ${ronda}: búsqueda en ${abiertas.length} subpreguntas`);
    // Búsqueda determinista: el orquestador ejecuta las consultas del plan (Exa) y el buscador-LLM,
    // sin herramientas, elige y puntúa por ÍNDICE de la lista (no puede inventar URLs).
    await todas(abiertas.map((s) => sem(async () => {
      try {
        const { resultados, errores } = await buscarVarias(s.consultas, 8);
        if (errores.length) log(`  búsqueda ${s.id}: ${errores.length} consultas fallaron (${errores[0].slice(0, 80)})`);
        if (!resultados.length) { log(`  búsqueda ${s.id}: sin resultados`); return; }
        const lista = resultados.slice(0, 24).map((r, i) => ({ i, titulo: r.titulo.slice(0, 120), url: r.url, fecha: r.fecha, extracto: r.extracto }));
        const out = await estructurado<{ elegidas: { indice: number; relevancia: number; autoridad: number; motivo: string }[] }>("buscador", MOD_OPERARIO, leerAgente("buscador"),
          `Perfil: ${perfil}\n${dato({ subpregunta: { id: s.id, texto: s.texto, criterio: s.criterio }, fuentes_preferidas: brief.fuentes_preferidas, dominios_vetados: brief.dominios_vetados })}\nResultados de búsqueda (elige por índice "i"):\n${dato(lista)}`,
          "candidatas", undefined, undefined, (x) => { for (const e of x.elegidas) if (!lista[e.indice]) throw new Error(`índice inexistente: ${e.indice}`); });
        const r = ev.guardarCandidatas(s.id, out.elegidas.map((e) => ({ url: lista[e.indice].url, titulo: lista[e.indice].titulo, relevancia: e.relevancia, autoridad: e.autoridad, motivo: e.motivo })));
        const u = usos.filter((x) => x.rol === "buscador").at(-1);
        log(`  buscador ${s.id}: ${resultados.length} resultados → ${r.guardadas} candidatas${u ? ` · ${(u.tin / 1000).toFixed(0)}k tokens entrada` : ""}`);
      } catch (e) { if (abortar(e)) throw e; log(`  buscador ${s.id} FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
    })));

    // DESCARGA (sin modelo)
    ev.transicion("DESCARGA");
    const cands = ev.candidatasParaDescargar(K);
    const nuevas: { fuente: number; sub: string }[] = [];
    await todas(cands.map((c) => sem(async () => {
      try {
        const d = await descargar(c.url);
        nuevas.push({ fuente: ev.guardarFuente(d, c.autoridad, c.subpreguntaId, c.candidataId), sub: c.subpreguntaId });
      } catch (e) { ev.marcarCandidataFallida(c.candidataId, (e as Error).message); }
    })));
    log(`descarga: ${nuevas.length}/${cands.length} ok`);
    if ((ev.db.prepare("select count(*) n from fuente").get() as any).n === 0)
      throw new Error(`sin evidencia: ${cands.length} candidatas y ninguna fuente descargada en la ronda ${ronda}; revisar buscadores (¿guardaron candidatas?)`);

    // LECTURA: lotes de 2 fuentes
    ev.transicion("LECTURA");
    const porFuente = new Map<number, Set<string>>();
    for (const x of nuevas) { if (!porFuente.has(x.fuente)) porFuente.set(x.fuente, new Set()); porFuente.get(x.fuente)!.add(x.sub); }
    const subsTodas = new Map(ev.subpreguntas().map((s) => [s.id, s]));
    const ids = [...porFuente.keys()];
    const lotes: number[][] = [];
    for (let i = 0; i < ids.length; i += 2) lotes.push(ids.slice(i, i + 2));
    await todas(lotes.map((lote) => sem(async () => {
      const fuentes = lote.map((f) => ({ fuente_id: f, subpreguntas: [...porFuente.get(f)!].map((q) => ({ id: q, texto: subsTodas.get(q)!.texto, criterio: subsTodas.get(q)!.criterio })) }));
      try {
        const d = await operario("lector", { modelo: MOD_OPERARIO, sistema: leerAgente("lector"), herramientas: ["fuente_leer", "afirmacion_agregar"],
          prompt: `Fuentes a leer (ids numéricos para fuente_leer):\n${dato(fuentes)}` });
        log(`  lector ${lote.map((f) => "S" + f).join(",")}: ${String(d.result).trim().slice(0, 100)}`);
      } catch (e) { if (abortar(e)) throw e; log(`  lector ${lote} FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
    })));

    // COTEJO: un operario ve todas las afirmaciones (sin fragmentos) y marca contradicciones entre fuentes.
    ev.transicion("COTEJO");
    const cot = ev.paraCotejo();
    if (new Set(cot.afirmaciones.map((a: any) => a.s)).size >= 2) {
      const antes = (ev.db.prepare("select count(*) n from contradiccion").get() as any).n;
      try {
        const d = await operario("cotejador", { modelo: MOD_OPERARIO, sistema: leerAgente("cotejador"), herramientas: ["contradiccion_marcar"], prompt: dato(cot) });
        const despues = (ev.db.prepare("select count(*) n from contradiccion").get() as any).n;
        log(`cotejador: +${despues - antes} contradicciones · ${String(d.result).trim().slice(0, 90)}`);
      } catch (e) { if (abortar(e)) throw e; log(`cotejador FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
    }

    if (profundidad === "rapida" || ronda >= RONDAS) {
      ev.db.prepare("update subpregunta set estado = 'sin_respuesta' where estado = 'abierta' and id not in (select subpregunta_id from afirmacion)").run();
      ev.transicion("REDACCION");
      break;
    }
    // HUECOS (Director)
    ev.transicion("HUECOS");
    const rev = await estructurado<any>("director", MOD_DIRECTOR, SIS_DIRECTOR,
      `LLAMADA: revisar_huecos\nRonda ${ronda} de ${RONDAS}. Ids nuevos de subpregunta deben continuar la numeración.\n${dato(ev.matriz())}`, "revision");
    const r = ev.guardarRevision(rev);
    log(`huecos: ${r.siguiente} (abiertas ${r.abiertas})`);
    if (r.siguiente !== "BUSQUEDA") break;
  }

  // REDACCION + VERIFICACION (una vuelta de corrección como máximo)
  const subs = ev.subpreguntas().map((s) => ({ id: s.id, texto: s.texto, estado: s.estado }));
  const contrad = ev.db.prepare("select * from contradiccion").all();
  let correcciones = "";
  let veredictos: any = null;
  let verificacionIncompleta = 0;
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    ev.transicion("REDACCION");
    const d = await operario("redactor", { modelo: MOD_OPERARIO, sistema: leerAgente("redactor"), herramientas: ["evidencia_consultar", "informe_guardar"],
      prompt: `Pregunta: ${pregunta}\nPlantilla (${perfil}): ${PLANTILLA[perfil]}\n${dato({ subpreguntas: subs, contradicciones: contrad })}${correcciones}` });
    log(`redactor v${vuelta + 1}: ${String(d.result).trim().slice(0, 100)}`);
    const herrV = ["informe_leer", "evidencia_consultar", "fuente_leer", "verificacion_guardar"];
    let v = await operario("verificador", { modelo: MOD_OPERARIO, sistema: leerAgente("verificador"), herramientas: herrV, prompt: "Verifica el último borrador." });
    // Cobertura obligatoria: toda cita del borrador debe tener veredicto (reintento único con las faltantes).
    let faltan = ev.guardarVerificacion([]).faltan_por_verificar;
    if (faltan.length) {
      log(`verificador dejó ${faltan.length} citas sin veredicto; reintento con esas`);
      v = await operario("verificador", { modelo: MOD_OPERARIO, sistema: leerAgente("verificador"), herramientas: herrV,
        prompt: `Verifica SOLO estas afirmaciones citadas en el último borrador y guarda un veredicto para cada una con verificacion_guardar: ${faltan.join(", ")}` });
      faltan = ev.guardarVerificacion([]).faltan_por_verificar;
    }
    verificacionIncompleta = faltan.length;
    const inf = ev.informeActual();
    if (!inf) throw new Error("el redactor no guardó ningún informe");
    veredictos = ev.db.prepare("select afirmacion_id, veredicto, nota from verificacion where informe_version = ?").all(inf.version) as any[];
    const malas = veredictos.filter((x: any) => x.veredicto !== "respalda");
    log(`verificador: ${veredictos.length} citas; no_respalda=${malas.filter((x: any) => x.veredicto === "no_respalda").length} parcial=${malas.filter((x: any) => x.veredicto === "parcial").length} · ${String(v.result).trim().slice(0, 80)}`);
    if (!malas.some((x: any) => x.veredicto === "no_respalda") && malas.length <= 2) break;
    correcciones = `\n\nCORRECCIONES del verificador al borrador anterior: corrige SOLO estas frases (o quítalas), conserva el resto igual.\n${dato(malas)}\n<borrador_anterior>\n${inf.markdown}\n</borrador_anterior>`;
  }

  const veredictoDirector = await revisionFinal(veredictos);
  // Panel de uso
  const porRol = new Map<string, Uso & { n: number }>();
  for (const u of usos) { const p = porRol.get(u.rol) ?? { ...u, usd: 0, tin: 0, tout: 0, ms: 0, turnos: 0, n: 0 }; p.n++; p.usd += u.usd; p.tin += u.tin; p.tout += u.tout; p.ms += u.ms; p.turnos += u.turnos; porRol.set(u.rol, p); }
  const tabla = [...porRol.values()].map((p) => `| ${p.rol} | ${p.modelo} | ${p.n} | ${p.tin} | ${p.tout} | ${p.usd.toFixed(3)} |`).join("\n");
  appendFileSync(join(DIR, "informe.md"), `\n## Proceso\n\n| Rol | Modelo | Llamadas | Tokens entrada | Tokens salida | USD equivalente API |\n|---|---|---|---|---|---|\n${tabla}\n\nDuración: ${((Date.now() - T0) / 60000).toFixed(1)} min · veredicto del Director: ${veredictoDirector}${verificacionIncompleta ? ` · ⚠ verificación incompleta: ${verificacionIncompleta} citas sin verificar` : ""}\n`);
  log(`ENTREGADA en ${((Date.now() - T0) / 60000).toFixed(1)} min → ${join(DIR, "informe.md")}`);
}

main().catch((e) => {
  if (e instanceof ProveedorNoListo) {
    log(`FALLIDA: el proveedor de los operarios no está listo → ${e.message.slice(0, 250)}`);
    ev.transicion("FALLIDA"); process.exitCode = 3; return;
  }
  if (e instanceof LimiteDeUso) {
    const estado = (ev.db.prepare("select estado from investigacion").get() as any).estado;
    ev.evento("presupuesto", "pausa", { estado, motivo: e.message });
    ev.transicion("PAUSADA");
    log(`PAUSADA en ${estado}: ${e.message}`);
    process.exitCode = 2;
  } else { log(`FALLIDA: ${(e as Error).message}`); ev.transicion("FALLIDA"); process.exitCode = 1; }
}).finally(() => ev.cerrar());
