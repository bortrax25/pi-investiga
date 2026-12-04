// Entregable de una investigación: una carpeta con el tema, un informe.html y los PDF de las fuentes citadas.
// Uso: node src/exportar/carpeta.ts <carpeta-de-investigación> [--destino ~/Documents/Investigaciones]
//
// PDF de cada fuente citada, por la mejor vía disponible:
//   1. la URL ya es un PDF → se descarga;
//   2. arXiv → el PDF del paper (arxiv.org/pdf/<id>);
//   3. página académica con <meta name="citation_pdf_url"> (Highwire/Google Scholar) → ese PDF;
//   4. si no, la página web se imprime a PDF con Chrome sin interfaz y con un perfil temporal (sin cuentas del usuario).
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, rmSync, mkdtempSync, copyFileSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir, tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { marked } from "marked";
import { comprobarUrl } from "../web/descargar.ts";
import { urlCanonica } from "../evidencia/db.ts";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_PDF = 40 * 1024 * 1024;

const slug = (s: string, n = 60) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, n).replace(/-+$/, "");
const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function bajarPdf(url: string, destino: string): Promise<boolean> {
  try {
    await comprobarUrl(url);
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/pdf,*/*" }, signal: AbortSignal.timeout(60000), redirect: "follow" });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_PDF || buf.subarray(0, 5).toString() !== "%PDF-") return false;
    writeFileSync(destino, buf);
    return true;
  } catch { return false; }
}

async function pdfDeLaPagina(url: string): Promise<string | null> {
  try {
    await comprobarUrl(url);
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(30000), redirect: "follow" });
    if (!res.ok || !/html/.test(res.headers.get("content-type") ?? "")) return null;
    const html = await res.text();
    const m = /<meta[^>]+name=["']citation_pdf_url["'][^>]+content=["']([^"']+)["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']citation_pdf_url["']/i.exec(html);
    return m ? new URL(m[1], res.url).toString() : null;
  } catch { return null; }
}

function imprimirConChrome(url: string, destino: string): Promise<boolean> {
  if (!existsSync(CHROME)) return Promise.resolve(false);
  const perfil = mkdtempSync(join(tmpdir(), "pi-investiga-chrome-"));
  return new Promise((res) => {
    execFile(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${perfil}`,
      "--no-pdf-header-footer", "--virtual-time-budget=10000", `--print-to-pdf=${destino}`, url], { timeout: 90000 }, () => {
      rmSync(perfil, { recursive: true, force: true });
      try { res(statSync(destino).size > 2000); } catch { res(false); }
    });
  });
}

/** ¿El PDF es en realidad una página de verificación anti-bots? (no se evade: se descarta). */
async function esPaginaAntiBots(archivo: string): Promise<boolean> {
  try {
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(readFileSync(archivo)), { mergePages: true });
    const t = String(text).slice(0, 3000);
    return /Verificación de seguridad en curso|Verifying you are human|Just a moment|Pardon Our Interruption|Attention Required|protegerse contra bots|security check|captcha/i.test(t);
  } catch { return false; }
}

/** Copia de trabajo: el texto que el sistema obtuvo de la fuente durante la investigación, impreso a PDF. */
async function copiaDeTrabajo(f: any, texto: string, destino: string): Promise<boolean> {
  if (!texto || texto.length < 300) return false;
  const tmp = join(mkdtempSync(join(tmpdir(), "pi-investiga-copia-")), "copia.html");
  writeFileSync(tmp, `<!doctype html><meta charset="utf-8"><title>${esc(f.titulo)}</title>
<style>body{font:12px/1.5 Georgia,serif;max-width:720px;margin:24px auto;color:#111}h1{font:600 18px system-ui}.aviso{font:11px system-ui;color:#555;border:1px solid #ccc;padding:8px;border-radius:6px}</style>
<h1>${esc(f.titulo)}</h1><p class="aviso">Copia de trabajo de pi-investiga: es el texto que el sistema obtuvo de la fuente durante la investigación (la página original no permitió una copia directa). Original: ${esc(f.url)}</p>
<p>${esc(texto).replace(/\n/g, "<br>")}</p>`);
  const ok = await imprimirConChrome(`file://${tmp}`, destino);
  rmSync(tmp, { force: true });
  return ok;
}

async function obtenerPdf(url: string, destino: string, f?: any, texto = ""): Promise<string> {
  const valido = async () => { if (await esPaginaAntiBots(destino)) { rmSync(destino, { force: true }); return false; } return true; };
  if (/\.pdf($|\?)/i.test(url) && (await bajarPdf(url, destino)) && (await valido())) return "pdf original";
  let arxiv: string | undefined;
  try { arxiv = /arxiv\.org\/abs\/([^?#]+)/.exec(urlCanonica(url))?.[1]; } catch {}
  if (arxiv && (await bajarPdf(`https://arxiv.org/pdf/${arxiv}`, destino)) && (await valido())) return "pdf del paper (arXiv)";
  const citada = await pdfDeLaPagina(url);
  if (citada && (await bajarPdf(citada, destino)) && (await valido())) return "pdf del artículo (citation_pdf_url)";
  if ((await bajarPdf(url, destino)) && (await valido())) return "pdf original";
  if ((await imprimirConChrome(url, destino)) && (await valido())) return "página web impresa a PDF";
  if (f && (await copiaDeTrabajo(f, texto, destino))) return "copia de trabajo (texto obtenido; el sitio bloquea copias directas)";
  return "";
}

export async function exportarCarpeta(dirInv: string, destinoBase = join(homedir(), "Documents", "Investigaciones")) {
  const db = new DatabaseSync(join(dirInv, "evidencia.db"), { readOnly: true });
  const inv = db.prepare("select id, pregunta, perfil, profundidad from investigacion").get() as any;
  const md = readFileSync(join(dirInv, "informe.md"), "utf8");
  const titulo = /^#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? inv.pregunta;
  const carpeta = join(destinoBase, slug(titulo, 80) || inv.id);
  const dirPdf = join(carpeta, "fuentes");
  mkdirSync(dirPdf, { recursive: true });

  // Fuentes citadas en el cuerpo del informe.
  const cuerpo = md.split(/\n## Fuentes\n/)[0];
  const ids = [...new Set([...cuerpo.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const fuentes = ids.map((id) => {
    const f = db.prepare("select id, url, titulo, autor, fecha_publicacion, meta_json, texto_normalizado from fuente where id = ?").get(id) as any;
    const meta = (() => { try { return JSON.parse(f?.meta_json ?? "{}"); } catch { return {}; } })();
    return f ? { ...f, meta } : null;
  }).filter(Boolean) as any[];
  const descartes = (db.prepare("select f.url, f.titulo, t.motivo from triaje t join fuente f on f.id = t.fuente_id where t.veredicto = 'descartada'").all() as any[]);
  db.close();

  // PDF de cada fuente (3 en paralelo).
  const resultado = new Map<number, { archivo: string; via: string }>();
  let i = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < fuentes.length) {
      const f = fuentes[i++];
      const archivo = `S${String(f.id).padStart(2, "0")}-${slug(f.titulo, 50) || "fuente"}.pdf`;
      // Re-exportar no vuelve a descargar: se reutiliza el PDF ya guardado (la vía queda en fuentes.json).
      const previo = (() => { try { return JSON.parse(readFileSync(join(carpeta, "fuentes.json"), "utf8")).find((x: any) => x.id === `S${f.id}` && x.pdf === archivo)?.via; } catch { return undefined; } })();
      const via = previo && existsSync(join(dirPdf, archivo)) ? previo : await obtenerPdf(f.url, join(dirPdf, archivo), f, f.texto_normalizado);
      if (via) resultado.set(f.id, { archivo, via });
      process.stdout.write(`  S${f.id}: ${via || "sin PDF"} — ${f.url.slice(0, 80)}\n`);
    }
  }));

  // HTML.
  const sinFuentes = md.split(/\n## Fuentes\n/)[0];
  const resto = md.split(/\n## Fuentes\n/)[1]?.split(/\n## /).slice(1).map((s) => "## " + s).join("\n") ?? "";
  const enlazar = (h: string) => h.replace(/\[S(\d+)\]/g, (_, n) => `<a class="cita" href="#S${n}">[S${n}]</a>`);
  const cuerpoHtml = enlazar(await marked.parse(sinFuentes.replace(/^#\s+.+\n/, "")));
  const anexosHtml = enlazar(await marked.parse(resto));
  const fila = (f: any) => {
    const r = resultado.get(f.id);
    const ac = f.meta?.academico?.editorial ? `<span class="sello">${esc(f.meta.academico.editorial)}</span>` : "";
    let dominio = ""; try { dominio = new URL(f.url).hostname.replace(/^www\./, ""); } catch {}
    return `<li id="S${f.id}"><span class="sid">S${f.id}</span><div><div class="ft">${esc(f.titulo)} ${ac}</div>
      <div class="fm">${esc(dominio)}${f.fecha_publicacion ? " · " + esc(String(f.fecha_publicacion).slice(0, 10)) : ""}</div>
      <div class="fl">${r ? `<a href="fuentes/${encodeURI(r.archivo)}">PDF local</a> <span class="via">(${esc(r.via)})</span> · ` : `<span class="via">sin PDF</span> · `}<a href="${esc(f.url)}">página original</a></div></div></li>`;
  };
  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<style>
:root{--fondo:#faf9f6;--texto:#1d1d1b;--suave:#6b6a66;--linea:#e4e1da;--acento:#1f5fbf;--sello:#eef3fb;--panel:#ffffff}
@media (prefers-color-scheme:dark){:root{--fondo:#141414;--texto:#e9e7e2;--suave:#9b9993;--linea:#2c2b28;--acento:#7fb0ff;--sello:#1d2738;--panel:#1b1b1a}}
*{box-sizing:border-box}body{margin:0;background:var(--fondo);color:var(--texto);font:17px/1.65 Charter,"Iowan Old Style",Georgia,serif}
main{max-width:780px;margin:0 auto;padding:48px 20px 80px}
header{border-bottom:1px solid var(--linea);padding-bottom:20px;margin-bottom:28px}
h1{font:600 30px/1.25 -apple-system,"SF Pro Display",system-ui,sans-serif;margin:0 0 10px}
.meta{color:var(--suave);font:14px/1.5 -apple-system,system-ui,sans-serif}
h2{font:600 21px/1.3 -apple-system,system-ui,sans-serif;margin:40px 0 12px;padding-top:8px;border-top:1px solid var(--linea)}
h3{font:600 17px/1.35 -apple-system,system-ui,sans-serif;margin:28px 0 8px}
a{color:var(--acento);text-decoration:none}a:hover{text-decoration:underline}
a.cita{font:600 12px -apple-system,system-ui,sans-serif;vertical-align:super;margin-left:1px}
table{border-collapse:collapse;width:100%;font:14px/1.45 -apple-system,system-ui,sans-serif;margin:16px 0}
th,td{border-bottom:1px solid var(--linea);padding:7px 8px;text-align:left;vertical-align:top}
ol.fuentes{list-style:none;padding:0;font:15px/1.45 -apple-system,system-ui,sans-serif}
ol.fuentes li{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--linea)}
.sid{font-weight:700;min-width:36px;color:var(--suave)}.ft{font-weight:600}.fm,.via{color:var(--suave);font-size:13px}
.sello{display:inline-block;background:var(--sello);color:var(--acento);font-size:11px;font-weight:600;padding:1px 7px;border-radius:9px;margin-left:4px}
details{background:var(--panel);border:1px solid var(--linea);border-radius:10px;padding:10px 16px;margin:28px 0}
summary{cursor:pointer;font:600 15px -apple-system,system-ui,sans-serif}
details h2{border:0;margin-top:16px}
header + h2{border-top:0;margin-top:8px}
</style></head><body><main>
<header><h1>${esc(titulo)}</h1>
<div class="meta">Pregunta: ${esc(inv.pregunta)}<br>Perfil ${esc(inv.perfil)} · profundidad ${esc(inv.profundidad)} · ${fuentes.length} fuentes citadas · ${resultado.size} PDF en <code>fuentes/</code> · generado ${new Date().toLocaleDateString("es-PE")}</div></header>
${cuerpoHtml}
<h2>Fuentes</h2>
<ol class="fuentes">${fuentes.map(fila).join("\n")}</ol>
<details><summary>Revisión independiente, fuentes descartadas y proceso</summary>${anexosHtml}</details>
</main></body></html>`;
  writeFileSync(join(carpeta, "informe.html"), html);
  writeFileSync(join(carpeta, "informe.md"), md);
  writeFileSync(join(carpeta, "fuentes.json"), JSON.stringify(fuentes.map((f) => ({ id: `S${f.id}`, titulo: f.titulo, url: f.url, pdf: resultado.get(f.id)?.archivo ?? null, via: resultado.get(f.id)?.via ?? null, academico: f.meta?.academico ?? null })), null, 2));
  return { carpeta, citadas: fuentes.length, pdfs: resultado.size, descartadas: descartes.length };
}

if (process.argv[1]?.endsWith("carpeta.ts")) {
  const dir = process.argv[2];
  if (!dir) { console.error("uso: node src/exportar/carpeta.ts <carpeta-de-investigación> [--destino <dir>]"); process.exit(1); }
  const i = process.argv.indexOf("--destino");
  const r = await exportarCarpeta(dir, i > 0 ? process.argv[i + 1] : undefined);
  console.log(`\n${r.carpeta}\n${r.citadas} fuentes citadas · ${r.pdfs} PDF · informe.html`);
}
