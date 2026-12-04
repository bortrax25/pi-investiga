// Descarga determinista: HTTP → Readability → texto normalizado (ARQUITECTURA §9).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { parseHTML } from "linkedom";
import { Readability } from "@mozilla/readability";
import { normalizar } from "../evidencia/normalizar.ts";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECCIONES = 5;
const TIPOS = ["text/html", "application/xhtml+xml", "text/plain", "application/pdf"];

async function leerBytes(res: Response): Promise<Uint8Array> {
  const reader = res.body!.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES * 4) { await reader.cancel(); throw new Error("PDF mayor a 20 MB"); }
    partes.push(value);
  }
  return new Uint8Array(Buffer.concat(partes));
}

async function pdfATexto(bytes: Uint8Array, url: string) {
  const { extractText, getMeta } = await import("unpdf");
  // pdf.js avisa por consola cuando faltan fuentes estándar (solo afectan al renderizado, no al texto): silenciar.
  const warn = console.warn, log = console.log;
  const ruido = (f: (...a: any[]) => void) => (...a: any[]) => { if (!/standardFontDataUrl|TT: |Warning: /.test(String(a[0]))) f(...a); };
  console.warn = ruido(warn); console.log = ruido(log);
  let text: string | string[];
  try { ({ text } = await extractText(bytes, { mergePages: true })); } finally { console.warn = warn; console.log = log; }
  let titulo = url.split("/").pop() ?? url;
  let autor: string | null = null, asunto: string | null = null;
  try { const m = await getMeta(bytes); const i = m.info as any; titulo = i?.Title || titulo; autor = i?.Author || null; asunto = i?.Subject || null; } catch {}
  const t = normalizar(text as string);
  const presentacion: Presentacion = { descripcion: asunto, sitio: null, logo: false, idioma: null, doi: /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/.exec(t.slice(0, 20000))?.[0]?.replace(/[.,;)]+$/, "") ?? null, revista: null, citation: false };
  return { titulo, autor, fechaPublicacion: null, texto: t, presentacion };
}

/** Señales de presentación (criterio del usuario: "veo la calidad del título, la breve descripción, el logo,
 *  el nombre… el insumo de calidad lo refleja en toda su presentación, en forma y en fondo"). */
export interface Presentacion {
  descripcion: string | null; // meta description / og:description
  sitio: string | null;       // og:site_name / application-name
  logo: boolean;              // og:image, apple-touch-icon o <img> de logo
  idioma: string | null;
  doi: string | null;         // citation_doi / dc.identifier
  revista: string | null;     // citation_journal_title / conference / publisher
  citation: boolean;          // tiene etiquetas citation_* (Google Scholar)
}
export interface Descarga {
  url: string;
  urlFinal: string;
  titulo: string;
  autor: string | null;
  fechaPublicacion: string | null;
  texto: string; // normalizado
  presentacion?: Presentacion;
}

function ipPrivada(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return ipPrivada(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}

export async function comprobarUrl(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`protocolo no permitido: ${u.protocol}`);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local")) throw new Error("host local bloqueado");
  const ips = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  for (const { address } of ips) if (ipPrivada(address)) throw new Error(`IP privada bloqueada: ${address}`);
  return u;
}

async function leerLimitado(res: Response): Promise<string> {
  const reader = res.body!.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { await reader.cancel(); throw new Error("página mayor a 5 MB"); }
    partes.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(partes));
}

function htmlATexto(html: string, url: string) {
  // Separadores de bloque para que el textContent no pegue párrafos.
  const conSaltos = html.replace(/<\/(p|div|li|h[1-6]|tr|td|th|section|article|blockquote|pre|figcaption|dd|dt)>|<br\s*\/?>/gi, (m) => m + "\n");
  const { document } = parseHTML(conSaltos);
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content")?.trim() || null;
  // Señales de presentación ANTES de que Readability modifique el documento.
  const logo = !!(meta('meta[property="og:image"]') || document.querySelector('link[rel~="apple-touch-icon"], link[rel="icon"][sizes], img[src*="logo" i], img[alt*="logo" i], img[class*="logo" i], [class*="logo" i] img, svg[class*="logo" i]'));
  const presentacion: Presentacion = {
    descripcion: meta('meta[name="description"]') ?? meta('meta[property="og:description"]'),
    sitio: meta('meta[property="og:site_name"]') ?? meta('meta[name="application-name"]') ?? meta('meta[name="citation_publisher"]'),
    logo,
    idioma: document.documentElement?.getAttribute("lang") ?? null,
    doi: meta('meta[name="citation_doi"]') ?? meta('meta[name="dc.identifier"]') ?? meta('meta[name="DC.identifier"]'),
    revista: meta('meta[name="citation_journal_title"]') ?? meta('meta[name="citation_conference_title"]') ?? meta('meta[name="citation_publisher"]'),
    citation: !!document.querySelector('meta[name^="citation_"]'),
  };
  const art = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  const texto = art?.textContent ?? document.body?.textContent ?? "";
  return {
    titulo: art?.title || document.title || url,
    autor: art?.byline || meta('meta[name="author"]'),
    fechaPublicacion: art?.publishedTime || meta('meta[property="article:published_time"]') || meta('meta[name="citation_publication_date"]') || meta('meta[name="citation_date"]'),
    texto: normalizar(texto),
    presentacion,
  };
}

// ---- Cadena TLS incompleta (común en sitios estatales): AIA chasing como hace macOS ----
// La verificación TLS sigue activa: solo se agrega el intermedio que el propio certificado declara.
import tls from "node:tls";
import https from "node:https";
import { X509Certificate } from "node:crypto";

const intermedios = new Map<string, string[]>(); // host → PEMs
async function intermediosDe(host: string, port: number): Promise<string[]> {
  if (intermedios.has(host)) return intermedios.get(host)!;
  const leaf = await new Promise<tls.PeerCertificate>((res, rej) => {
    const s = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => { res(s.getPeerCertificate()); s.end(); });
    s.on("error", rej); s.setTimeout(10000, () => s.destroy(new Error("timeout TLS")));
  });
  const pems: string[] = [];
  let aia: string | undefined = (leaf.infoAccess as Record<string, string[]> | undefined)?.["CA Issuers - URI"]?.[0];
  for (let i = 0; aia && i < 3; i++) {
    if (!/^https?:/.test(aia)) break;
    await comprobarUrl(aia);
    const der = Buffer.from(await (await fetch(aia, { signal: AbortSignal.timeout(10000) })).arrayBuffer());
    let cert: X509Certificate;
    try { cert = new X509Certificate(der); } catch { break; } // p. ej. .p7c de una raíz: la raíz ya está en el almacén
    pems.push(cert.toString());
    if (cert.issuer === cert.subject) break;
    aia = /CA Issuers - URI:(\S+)/.exec(cert.infoAccess ?? "")?.[1];
  }
  intermedios.set(host, pems);
  return pems;
}

function errorDeCadena(e: unknown): boolean {
  const c = (e as any)?.cause?.code ?? (e as any)?.code;
  return c === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || c === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY";
}

/** fetch() con reintento por https + intermedios descargados cuando la cadena viene incompleta. */
async function pedir(u: URL, timeoutMs: number): Promise<Response> {
  const headers = { "user-agent": "Mozilla/5.0 (compatible; pi-investiga/0.0)", accept: "text/html,application/pdf,text/plain;q=0.9" };
  try {
    return await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers });
  } catch (e) {
    if (u.protocol !== "https:" || !errorDeCadena(e)) throw e;
    const extra = await intermediosDe(u.hostname, Number(u.port) || 443);
    if (!extra.length) throw e;
    return await new Promise<Response>((res, rej) => {
      const req = https.get(u, { headers, ca: [...tls.rootCertificates, ...extra], timeout: timeoutMs }, (r) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(r.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(", ") : String(v));
        const body = new ReadableStream<Uint8Array>({
          start(c) { r.on("data", (d: Buffer) => c.enqueue(new Uint8Array(d))); r.on("end", () => c.close()); r.on("error", (er) => c.error(er)); },
          cancel() { r.destroy(); },
        });
        res(new Response(r.statusCode === 204 || r.statusCode === 304 ? null : body, { status: r.statusCode ?? 500, headers: h }));
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", rej);
    });
  }
}

export async function descargar(url: string, timeoutMs = 20000): Promise<Descarga> {
  let actual = await comprobarUrl(url);
  for (let i = 0; i <= MAX_REDIRECCIONES; i++) {
    const res = await pedir(actual, timeoutMs);
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      actual = await comprobarUrl(new URL(res.headers.get("location")!, actual).toString());
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let tipo = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (tipo === "application/octet-stream" && actual.pathname.toLowerCase().endsWith(".pdf")) tipo = "application/pdf";
    if (!TIPOS.includes(tipo)) throw new Error(`tipo no soportado: ${tipo || "desconocido"}`);
    const r = tipo === "application/pdf"
      ? await pdfATexto(await leerBytes(res), actual.toString())
      : tipo === "text/plain"
        ? { titulo: actual.toString(), autor: null, fechaPublicacion: null, texto: normalizar(await leerLimitado(res)) }
        : htmlATexto(await leerLimitado(res), actual.toString());
    // Protección anti-bots (Imperva, Cloudflare, etc.): se reconoce y se informa, no se intenta evadir.
    if (/Pardon Our Interruption|_Incapsula_Resource|Incapsula incident|cf-browser-verification|Just a moment\.\.\.|Attention Required! \| Cloudflare|captcha/i.test(r.texto + " " + r.titulo))
      throw new Error("bloqueada por protección anti-bots del sitio (no se evade; buscar otra fuente o la API oficial)");
    if (r.texto.length < 300) throw new Error("texto útil insuficiente (¿página con JS o muro de pago?)");
    return { url, urlFinal: actual.toString(), ...r };
  }
  throw new Error("demasiadas redirecciones");
}

const REDIRECTORES = [/(^|\.)vertexaisearch\.cloud\.google\.com$/];
/** Si la URL es un redirector conocido de buscadores, devuelve el destino real (sin descargar el cuerpo). */
export async function resolverRedireccion(url: string, timeoutMs = 8000): Promise<string> {
  let u: URL;
  try { u = new URL(url); } catch { return url; }
  if (!REDIRECTORES.some((r) => r.test(u.hostname))) return url;
  try {
    for (let i = 0; i < 3; i++) {
      await comprobarUrl(u.toString());
      const res = await fetch(u, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      await res.body?.cancel();
      const loc = res.headers.get("location");
      if (!(res.status >= 300 && res.status < 400 && loc)) break;
      u = new URL(loc, u);
      if (!REDIRECTORES.some((r) => r.test(u.hostname))) return u.toString();
    }
  } catch {}
  return url;
}
