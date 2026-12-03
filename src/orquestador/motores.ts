// Motores por PROCESO (un proceso por llamada). Sirven para simular y para el Director en "modo sesión":
//   claude → `claude -p` (Haiku como operario simulado; Opus como Director con tu Pro, cliente oficial)
//   agy    → Google Antigravity CLI (Gemini)
//   piCli  → `pi -p` con DeepSeek por OpenCode Go (en el paquete de pi se usa el motor SDK, sin procesos)
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RAIZ, ultimoJSON, errorDeProveedor, type Motor, type Respuesta, type Uso } from "./pipeline.ts";

const SERVIDOR_MCP = join(RAIZ, "src/sim/servidor-mcp.ts");
const fallar = (rol: string, m: string, u?: Uso) => Object.assign(errorDeProveedor(rol, m), { _uso: u });
const PLAZO_MS = 10 * 60_000; // una llamada normal tarda < 5 min; más es un proveedor colgado
/** Plazo duro: pase lo que pase con el proceso, la promesa se resuelve (no hay esperas infinitas). */
function conPlazo(p: import("node:child_process").ChildProcess, rol: string, rej: (e: unknown) => void) {
  return setTimeout(() => { try { p.kill("SIGKILL"); } catch {} rej(fallar(rol, `sin respuesta tras ${PLAZO_MS / 60000} min (proceso ${p.pid})`)); }, PLAZO_MS);
}

export const motorClaude: Motor = (rol, opts, { dir }) => {
  const mcp = JSON.stringify({ mcpServers: { evidencia: { type: "stdio", command: "node", args: [SERVIDOR_MCP], env: { ROL: rol, INVESTIGACION_DIR: dir } } } });
  const a = ["-p", "--model", opts.modelo, "--output-format", "json", "--no-session-persistence", "--setting-sources", "project",
    "--strict-mcp-config", "--mcp-config", mcp, "--tools", "", "--system-prompt", opts.sistema];
  if (opts.herramientas?.length) a.push("--allowedTools", opts.herramientas.map((h) => `mcp__evidencia__${h}`).join(","));
  if (opts.esquema) a.push("--json-schema", JSON.stringify(opts.esquema));
  if (opts.esfuerzo) a.push("--effort", opts.esfuerzo);
  a.push("--", opts.prompt);
  const t = Date.now();
  return new Promise<Respuesta>((res, rej) => {
    const p = spawn("claude", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const to = conPlazo(p, rol, rej);
    p.on("error", (e) => { clearTimeout(to); rej(fallar(rol, `no se pudo lanzar claude: ${e.message}`)); });
    p.on("close", (code) => {
      clearTimeout(to);
      let d: any;
      try { d = JSON.parse(out); } catch { return rej(fallar(rol, `salida no JSON (code ${code}): ${(err || out).slice(0, 300)}`)); }
      const mu = d.modelUsage ?? {};
      const u: Uso = {
        rol, modelo: Object.keys(mu).join("+") || opts.modelo, usd: d.total_cost_usd ?? 0, ms: Date.now() - t, turnos: d.num_turns ?? 0,
        tin: Object.values<any>(mu).reduce((s, m) => s + (m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), 0),
        tout: Object.values<any>(mu).reduce((s, m) => s + (m.outputTokens ?? 0), 0),
      };
      if (d.is_error) return rej(fallar(rol, String(d.result).trim(), u));
      res({ result: String(d.result ?? ""), structured_output: d.structured_output, num_turns: d.num_turns, _uso: u });
    });
  });
};

let nTrabajo = 0;
/** Aislamiento: carpeta propia con .agents/mcp_config.json (ROL) + deny de terminal, archivos y URLs;
 *  allow solo del servidor propio (en -p agy rechaza las herramientas MCP sin regla allow). */
export const motorAgy: Motor = (rol, opts, { dir }) => {
  const trabajo = join(dir, "trabajo", `${String(++nTrabajo).padStart(3, "0")}-${rol}`);
  mkdirSync(join(trabajo, ".agents"), { recursive: true });
  if (opts.herramientas?.length)
    writeFileSync(join(trabajo, ".agents", "mcp_config.json"), JSON.stringify({ mcpServers: { evidencia: { command: "node", args: [SERVIDOR_MCP], env: { ROL: rol, INVESTIGACION_DIR: dir } } } }));
  const deny = ["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "edit_file(*)", "read_url(*)", "download_url(*)", "execute_url(*)"];
  const allow = opts.herramientas?.length ? ["mcp(evidencia/*)"] : [];
  const a = ["--settings", JSON.stringify({ permissions: { allow, deny } }), "--model", opts.modelo, "--output-format", "json", "--print-timeout", "900s"];
  if (opts.esquema) a.push("--json-schema", JSON.stringify(opts.esquema));
  a.push("-p", `${opts.sistema}\n\nHerramientas permitidas: ${(opts.herramientas ?? []).join(", ") || "ninguna"}. No intentes usar otras.\n\n---\n\n${opts.prompt}`);
  const t = Date.now();
  return new Promise<Respuesta>((res, rej) => {
    const p = spawn("agy", a, { cwd: trabajo, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const to = conPlazo(p, rol, rej);
    p.on("error", (e) => { clearTimeout(to); rej(fallar(rol, `no se pudo lanzar agy: ${e.message}`)); });
    p.on("close", (code) => {
      clearTimeout(to);
      let d: any;
      try { d = JSON.parse(out.slice(out.indexOf("{"))); } catch { return rej(fallar(rol, (err || out).trim().slice(0, 300) || `salida vacía (code ${code})`)); }
      const us = d.usage ?? {};
      const u: Uso = { rol, modelo: `agy:${opts.modelo}`, usd: 0, tin: (us.input_tokens ?? 0) + (us.cache_read_tokens ?? 0), tout: (us.output_tokens ?? 0) + (us.thinking_tokens ?? 0), ms: Date.now() - t, turnos: d.num_turns ?? 0 };
      if (d.status !== "SUCCESS") return rej(fallar(rol, `${d.status}: ${String(d.error ?? d.response ?? "")}`, u));
      res({ result: d.response ?? "", structured_output: opts.esquema ? ultimoJSON(String(d.response ?? "")) : undefined, num_turns: d.num_turns, _uso: u });
    });
  });
};

/** `pi -p` por proceso: herramientas de evidencia nativas vía src/pi/herramientas.ts, sin herramientas integradas. */
export const motorPiCli: Motor = (rol, opts, { dir }) => {
  const a = ["-p", "--mode", "json", "--no-session", "--no-extensions", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-themes", "--no-mcp",
    "--model", opts.modelo, "--thinking", opts.thinking ?? "medium", "--system-prompt", opts.sistema];
  if (opts.herramientas?.length) a.push("--no-builtin-tools", "-e", join(RAIZ, "src/pi/herramientas.ts"));
  else a.push("--no-tools");
  a.push("--", opts.esquema ? `${opts.prompt}\n\nResponde SOLO con un objeto JSON que cumpla este esquema (sin texto adicional):\n${JSON.stringify(opts.esquema)}` : opts.prompt);
  const t = Date.now();
  return new Promise<Respuesta>((res, rej) => {
    const p = spawn("pi", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ROL: rol, INVESTIGACION_DIR: dir } });
    let out = "", err = "";
    const dbg = (m: string) => { if (process.env.PI_INVESTIGA_DEBUG) console.error(`[motorPiCli ${rol} pid=${p.pid} ${((Date.now() - t) / 1000).toFixed(1)}s] ${m}`); };
    dbg("spawn");
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const to = conPlazo(p, rol, rej);
    p.on("error", (e) => { dbg(`error ${e.message}`); clearTimeout(to); rej(fallar(rol, `no se pudo lanzar pi: ${e.message}`)); });
    p.on("exit", (c, sg) => dbg(`exit ${c} ${sg ?? ""} out=${out.length}B`));
    p.on("close", (code) => {
      dbg(`close ${code}`);
      clearTimeout(to);
      const r = resumirMensajes(out.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((e) => e?.type === "message_end" && e.message?.role === "assistant").map((e) => e.message), rol, opts.modelo, t);
      const extErr = out.split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((e) => e?.type === "extension_error");
      const error = r.error || (extErr ? `extensión: ${extErr.error}` : "");
      if (error || (!r.texto && code !== 0)) return rej(fallar(rol, error || (err || out).slice(0, 300), r.uso));
      res({ result: r.texto, structured_output: opts.esquema ? ultimoJSON(r.texto) : undefined, num_turns: r.uso.turnos, _uso: r.uso });
    });
  });
};

/** Suma uso y costo de los mensajes del asistente de pi (los informa el propio pi, con precios del catálogo). */
export function resumirMensajes(msgs: any[], rol: string, modelo: string, t0: number) {
  let texto = "", error = "", tin = 0, tout = 0, usd = 0, mod = modelo;
  for (const m of msgs) {
    const u = m.usage ?? {};
    tin += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0); tout += u.output ?? 0; usd += u.cost?.total ?? 0;
    if (m.model) mod = `${m.provider ?? "pi"}/${m.model}`;
    if (m.stopReason === "error") error = String(m.errorMessage ?? "error del proveedor");
    const tx = (m.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    if (tx) texto = tx;
  }
  return { texto, error, uso: { rol, modelo: `pi:${mod}`, usd, tin, tout, ms: Date.now() - t0, turnos: msgs.length } as Uso };
}
