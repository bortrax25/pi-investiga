// Búsqueda determinista (ARQUITECTURA §4, hallazgo 12): el orquestador ejecuta las consultas del plan
// y el modelo solo puntúa una lista compacta. Proveedor por defecto: Exa MCP público (sin clave),
// el mismo que usa pi-web-access en modo zero-config.
import { urlCanonica } from "../evidencia/db.ts";
import { execFileSync } from "node:child_process";

/** Clave de Exa (opcional): EXA_API_KEY o el Llavero de macOS (servicio "exa"). Sin clave se usa la cuota
 *  gratuita compartida del MCP público, que se agota rápido (429 "free MCP rate limit"). */
let claveExa: string | null | undefined;
function exaKey(): string | null {
  if (claveExa !== undefined) return claveExa;
  claveExa = process.env.EXA_API_KEY ?? null;
  if (!claveExa && process.platform === "darwin") {
    try { claveExa = execFileSync("security", ["find-generic-password", "-ws", "exa"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim() || null; } catch { claveExa = null; }
  }
  return claveExa;
}

/** La cuota gratuita sin cuenta se agotó: reintentar no sirve (falla de inmediato con instrucciones). */
export class ExaSinCuota extends Error {}

export interface Resultado {
  url: string;
  titulo: string;
  fecha: string | null;
  extracto: string; // recortado: lo justo para puntuar
  consulta: string;
}

const EXA_MCP = "https://mcp.exa.ai/mcp";
const MAX_EXTRACTO = 280;

function parsearExa(texto: string, consulta: string): Resultado[] {
  return texto.split(/\n(?=Title: )/).map((b) => {
    const campo = (k: string) => new RegExp(`^${k}: (.*)$`, "m").exec(b)?.[1]?.trim() ?? "";
    const url = campo("URL");
    const pub = campo("Published");
    const cuerpo = b.split(/\n(?:Highlights|Text|Summary):\s*\n?/)[1] ?? "";
    return {
      url, titulo: campo("Title") || url, fecha: pub && pub !== "N/A" ? pub.slice(0, 10) : null,
      extracto: cuerpo.replace(/\s+/g, " ").trim().slice(0, MAX_EXTRACTO), consulta,
    };
  }).filter((r) => /^https?:\/\//.test(r.url));
}

// Exa público limita la tasa (429 en r4 con ~13 consultas simultáneas): cola global con 2 en paralelo,
// separación mínima entre arranques y reintento con espera exponencial ante 429 / 5xx.
const MAX_SIMULTANEAS = 2, SEPARACION_MS = 400, REINTENTOS = 5;
let activas = 0, ultimoArranque = 0;
const cola: (() => void)[] = [];
async function turno<T>(f: () => Promise<T>): Promise<T> {
  if (activas >= MAX_SIMULTANEAS) await new Promise<void>((r) => cola.push(r));
  activas++;
  const espera = ultimoArranque + SEPARACION_MS - Date.now();
  ultimoArranque = Math.max(Date.now(), ultimoArranque + SEPARACION_MS);
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  try { return await f(); } finally { activas--; cola.shift()?.(); }
}
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function buscarExa(consulta: string, n = 8, timeoutMs = 30000): Promise<Resultado[]> {
  for (let i = 0; ; i++) {
    try { return await turno(() => buscarExaUnaVez(consulta, n, timeoutMs)); }
    catch (e) {
      if (e instanceof ExaSinCuota) throw e;
      const reintentable = /HTTP (429|5\d\d)|fetch failed|timeout|aborted/i.test((e as Error).message);
      if (!reintentable || i >= REINTENTOS - 1) throw e;
      await dormir(1000 * 2 ** i + Math.random() * 500); // 1 s, 2 s, 4 s, 8 s (+ jitter)
    }
  }
}

async function buscarExaUnaVez(consulta: string, n: number, timeoutMs: number): Promise<Resultado[]> {
  const clave = exaKey();
  const res = await fetch(EXA_MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(clave ? { authorization: `Bearer ${clave}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "web_search_exa", arguments: { query: consulta, numResults: n } } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const crudo = await res.text();
  if (/free MCP rate limit/i.test(crudo))
    throw new ExaSinCuota("Exa: se agotó la cuota gratuita sin cuenta. Crea una clave gratis en https://dashboard.exa.ai/api-keys y guárdala con: security add-generic-password -U -a \"$USER\" -s exa -w");
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const json = crudo.includes("data: ") ? crudo.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("") : crudo;
  const d = JSON.parse(json);
  if (d.error) throw new Error(`Exa: ${d.error.message ?? JSON.stringify(d.error)}`);
  const texto = (d.result?.content ?? []).map((c: any) => c.text ?? "").join("\n");
  if (d.result?.isError) throw new Error(`Exa: ${texto.slice(0, 200)}`);
  return parsearExa(texto, consulta);
}

/** Ejecuta varias consultas y deduplica por URL canónica (conserva la primera aparición). */
export async function buscarVarias(consultas: string[], n = 8): Promise<{ resultados: Resultado[]; errores: string[]; sinCuota?: ExaSinCuota }> {
  const errores: string[] = [];
  let sinCuota: ExaSinCuota | undefined;
  const listas = await Promise.all(consultas.map((q) => buscarExa(q, n).catch((e) => { if (e instanceof ExaSinCuota) sinCuota = e; errores.push(`${q}: ${(e as Error).message}`); return [] as Resultado[]; })));
  const vistos = new Set<string>();
  const resultados: Resultado[] = [];
  for (const r of listas.flat()) {
    let k: string;
    try { k = urlCanonica(r.url); } catch { continue; }
    if (vistos.has(k)) continue;
    vistos.add(k);
    resultados.push(r);
  }
  return { resultados, errores, sinCuota };
}
