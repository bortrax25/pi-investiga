// Capa de búsqueda determinista con buscadores intercambiables (ARQUITECTURA §16).
// El orquestador ejecuta las consultas del plan y el buscador-LLM solo puntúa una lista compacta.
//   PI_INVESTIGA_BUSCADORES  orden de la cadena, p. ej. "searxng,exa" (por defecto: searxng si hay URL, luego exa)
//   PI_INVESTIGA_SEARXNG     URL de una instancia SearXNG propia (p. ej. http://192.168.1.37:8888), gratis y sin clave
//   EXA_API_KEY / Llavero "exa"  clave de Exa (búsqueda semántica + contenido de páginas; tiene costo por uso)
// Por consulta se prueba cada buscador en orden; si uno falla o no devuelve nada, pasa al siguiente.
import { urlCanonica } from "../evidencia/db.ts";
import { execFileSync } from "node:child_process";

export interface Resultado {
  url: string;
  titulo: string;
  fecha: string | null;
  extracto: string; // recortado: lo justo para puntuar
  consulta: string;
  buscador: string;
}
export interface Buscador { nombre: string; buscar(consulta: string, n: number): Promise<Resultado[]> }

const MAX_EXTRACTO = 280;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const recortar = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_EXTRACTO);

/** Cola con paralelismo y separación mínima entre arranques (los buscadores limitan la tasa). */
function limitador(maxSimultaneas: number, separacionMs: number) {
  let activas = 0, ultimo = 0;
  const cola: (() => void)[] = [];
  return async <T>(f: () => Promise<T>): Promise<T> => {
    if (activas >= maxSimultaneas) await new Promise<void>((r) => cola.push(r));
    activas++;
    const espera = ultimo + separacionMs - Date.now();
    ultimo = Math.max(Date.now(), ultimo + separacionMs);
    if (espera > 0) await dormir(espera);
    try { return await f(); } finally { activas--; cola.shift()?.(); }
  };
}
async function conReintentos<T>(f: () => Promise<T>, intentos: number, noReintentar: (e: unknown) => boolean): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); }
    catch (e) {
      if (noReintentar(e) || i >= intentos - 1 || !/HTTP (429|5\d\d)|fetch failed|timeout|aborted/i.test((e as Error).message)) throw e;
      await dormir(1000 * 2 ** i + Math.random() * 500);
    }
  }
}

// ---------------------------------------------------------------- Exa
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

const EXA_MCP = "https://mcp.exa.ai/mcp";
const turnoExa = limitador(2, 400);

async function llamarExa(herramienta: string, args: object, timeoutMs: number): Promise<string> {
  const clave = exaKey();
  const res = await fetch(EXA_MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(clave ? { authorization: `Bearer ${clave}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: herramienta, arguments: args } }),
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
  return texto;
}

export function parsearExa(texto: string, consulta: string): Resultado[] {
  return texto.split(/\n(?=Title: )/).map((b) => {
    const campo = (k: string) => new RegExp(`^${k}: (.*)$`, "m").exec(b)?.[1]?.trim() ?? "";
    const url = campo("URL");
    const pub = campo("Published");
    const cuerpo = b.split(/\n(?:Highlights|Text|Summary):\s*\n?/)[1] ?? "";
    return { url, titulo: campo("Title") || url, fecha: pub && pub !== "N/A" ? pub.slice(0, 10) : null, extracto: recortar(cuerpo), consulta, buscador: "exa" };
  }).filter((r) => /^https?:\/\//.test(r.url));
}

export const exa: Buscador = {
  nombre: "exa",
  buscar: (consulta, n) => conReintentos(() => turnoExa(async () => parsearExa(await llamarExa("web_search_exa", { query: consulta, numResults: n }, 30000), consulta)), 5, (e) => e instanceof ExaSinCuota),
};

/** Contenido limpio de una página vía Exa (respaldo cuando la descarga directa falla: JS, 403, muros).
 *  Costo aproximado: $1 por cada 1.000 páginas. Devuelve null si Exa tampoco la tiene. */
export async function contenidoExa(url: string, maxCaracteres = 60000): Promise<{ titulo: string; texto: string } | null> {
  if (!exaKey()) return null; // sin clave no se usa la cuota gratuita compartida para esto
  const t = await turnoExa(() => llamarExa("web_fetch_exa", { urls: [url], maxCharacters: maxCaracteres }, 45000));
  if (/^Error fetching|SOURCE_NOT_AVAILABLE/i.test(t.trim()) || t.trim().length < 300) return null;
  const titulo = /^(?:#\s+|Title:\s*)(.+)$/m.exec(t)?.[1]?.trim() ?? url;
  const cuerpo = t.replace(/^(Title|URL|Published|Author):.*$/gm, "").trim();
  return { titulo, texto: cuerpo };
}

// ---------------------------------------------------------------- SearXNG
const turnoSearx = limitador(2, 400); // el servidor de SearXNG en el PC se satura con más (motores en timeout)
export function parsearSearxng(d: any, consulta: string): Resultado[] {
  return (d?.results ?? []).filter((r: any) => /^https?:\/\//.test(r.url ?? "")).map((r: any) => ({
    url: r.url, titulo: String(r.title ?? r.url), fecha: r.publishedDate ? String(r.publishedDate).slice(0, 10) : null,
    extracto: recortar(String(r.content ?? "")), consulta, buscador: `searxng:${r.category ?? "general"}`,
  }));
}

/** "Abro todas las pestañas de todas las secciones": intercala web, académica y noticias en vez de
 *  quedarse con los primeros n (que casi siempre son solo de la web general). */
export function intercalarSecciones(rs: Resultado[], n: number, orden = ["general", "science", "news"]): Resultado[] {
  const grupos = new Map<string, Resultado[]>();
  for (const r of rs) { const c = r.buscador.split(":")[1] ?? "general"; if (!grupos.has(c)) grupos.set(c, []); grupos.get(c)!.push(r); }
  const claves = [...orden.filter((c) => grupos.has(c)), ...[...grupos.keys()].filter((c) => !orden.includes(c))];
  const out: Resultado[] = [];
  for (let i = 0; out.length < n && claves.some((c) => grupos.get(c)!.length > i); i++)
    for (const c of claves) { const r = grupos.get(c)![i]; if (r && out.length < n) out.push(r); }
  return out;
}
export function searxng(base: string): Buscador {
  return {
    nombre: "searxng",
    buscar: (consulta, n) => conReintentos(() => turnoSearx(async () => {
      const u = new URL("/search", base);
      u.searchParams.set("q", consulta);
      u.searchParams.set("format", "json");
      u.searchParams.set("safesearch", "0");
      u.searchParams.set("categories", process.env.PI_INVESTIGA_SEARXNG_CATEGORIAS ?? "general,science,news");
      const res = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(`SearXNG HTTP ${res.status}`);
      const d = await res.json();
      // Motores caídos o con CAPTCHA aparecen en unresponsive_engines: se registran, no se ocultan.
      if ((d.unresponsive_engines ?? []).length && !(d.results ?? []).length) throw new Error(`SearXNG sin resultados; motores sin respuesta: ${JSON.stringify(d.unresponsive_engines).slice(0, 120)}`);
      return intercalarSecciones(parsearSearxng(d, consulta), n);
    }), 3, () => false),
  };
}

// ---------------------------------------------------------------- cadena
export function cadenaPorDefecto(): Buscador[] {
  // Por defecto: el SearXNG propio (túnel scripts/tunel-searxng.sh) y, si no responde, Exa.
  const sx = process.env.PI_INVESTIGA_SEARXNG ?? "http://127.0.0.1:8888";
  const orden = (process.env.PI_INVESTIGA_BUSCADORES ?? "searxng,exa").split(",").map((s) => s.trim()).filter(Boolean);
  return orden.flatMap((n) => (n === "exa" ? [exa] : n === "searxng" && sx ? [searxng(sx)] : []));
}

/** Por consulta: prueba cada buscador en orden hasta obtener resultados. Deduplica por URL canónica. */
export async function buscarVarias(consultas: string[], n = 8, cadena: Buscador[] = cadenaPorDefecto()):
  Promise<{ resultados: Resultado[]; errores: string[]; sinCuota?: ExaSinCuota; porBuscador: Record<string, number> }> {
  const errores: string[] = [];
  let sinCuota: ExaSinCuota | undefined;
  const porBuscador: Record<string, number> = {};
  const listas = await Promise.all(consultas.map(async (q) => {
    for (const b of cadena) {
      try {
        const r = await b.buscar(q, n);
        if (r.length) { porBuscador[b.nombre] = (porBuscador[b.nombre] ?? 0) + 1; return r; }
      } catch (e) {
        if (e instanceof ExaSinCuota) sinCuota = e;
        errores.push(`${b.nombre} «${q}»: ${(e as Error).message}`);
      }
    }
    return [] as Resultado[];
  }));
  const vistos = new Set<string>();
  const resultados: Resultado[] = [];
  for (const r of listas.flat()) {
    let k: string;
    try { k = urlCanonica(r.url); } catch { continue; }
    if (vistos.has(k)) continue;
    vistos.add(k);
    resultados.push(r);
  }
  // Solo es "sin cuota" si nada funcionó: con otro buscador vivo la corrida sigue.
  return { resultados, errores, sinCuota: resultados.length ? undefined : sinCuota, porBuscador };
}

/** Compatibilidad: búsqueda directa en Exa. */
export const buscarExa = (consulta: string, n = 8) => exa.buscar(consulta, n);
