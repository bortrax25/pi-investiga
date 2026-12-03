// Búsqueda determinista (ARQUITECTURA §4, hallazgo 12): el orquestador ejecuta las consultas del plan
// y el modelo solo puntúa una lista compacta. Proveedor por defecto: Exa MCP público (sin clave),
// el mismo que usa pi-web-access en modo zero-config.
import { urlCanonica } from "../evidencia/db.ts";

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
      const reintentable = /HTTP (429|5\d\d)|fetch failed|timeout|aborted/i.test((e as Error).message);
      if (!reintentable || i >= REINTENTOS - 1) throw e;
      await dormir(1000 * 2 ** i + Math.random() * 500); // 1 s, 2 s, 4 s, 8 s (+ jitter)
    }
  }
}

async function buscarExaUnaVez(consulta: string, n: number, timeoutMs: number): Promise<Resultado[]> {
  const res = await fetch(EXA_MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "web_search_exa", arguments: { query: consulta, numResults: n } } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const crudo = await res.text();
  const json = crudo.includes("data: ") ? crudo.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("") : crudo;
  const d = JSON.parse(json);
  if (d.error) throw new Error(`Exa: ${d.error.message ?? JSON.stringify(d.error)}`);
  const texto = (d.result?.content ?? []).map((c: any) => c.text ?? "").join("\n");
  if (d.result?.isError) throw new Error(`Exa: ${texto.slice(0, 200)}`);
  return parsearExa(texto, consulta);
}

/** Ejecuta varias consultas y deduplica por URL canónica (conserva la primera aparición). */
export async function buscarVarias(consultas: string[], n = 8): Promise<{ resultados: Resultado[]; errores: string[] }> {
  const errores: string[] = [];
  const listas = await Promise.all(consultas.map((q) => buscarExa(q, n).catch((e) => { errores.push(`${q}: ${(e as Error).message}`); return [] as Resultado[]; })));
  const vistos = new Set<string>();
  const resultados: Resultado[] = [];
  for (const r of listas.flat()) {
    let k: string;
    try { k = urlCanonica(r.url); } catch { continue; }
    if (vistos.has(k)) continue;
    vistos.add(k);
    resultados.push(r);
  }
  return { resultados, errores };
}
