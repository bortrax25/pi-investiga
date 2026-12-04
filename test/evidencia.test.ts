import { test } from "node:test";
import assert from "node:assert/strict";
import { Evidencia } from "../src/evidencia/db.ts";
import { normalizar } from "../src/evidencia/normalizar.ts";
import { comprobarUrl } from "../src/web/descargar.ts";

const brief = { objetivo: "x", alcance: "y", idioma_informe: "es", perfil: "general", profundidad: "rapida", fecha_corte: null, fuentes_preferidas: [], dominios_vetados: ["malo.com"], supuestos: [] };
const plan = { resumen: "r", subpreguntas: [1, 2, 3].map((i) => ({ id: `Q${i}`, texto: `t${i}`, criterio_de_respuesta: "c", consultas: ["q"] })) };
const texto = normalizar("La inflación en Perú cerró 2025 en 1,9 %, según el BCRP. “Esto es una cita” — dijo el presidente.\n\nOtro   párrafo.");

function nueva() {
  const e = new Evidencia(":memory:");
  e.crear("t", "p", "general", "rapida");
  e.db.prepare("update investigacion set brief_json = ?").run(JSON.stringify(brief));
  e.guardarPlan(plan);
  const f = e.guardarFuente({ url: "https://bcrp.gob.pe/nota?utm_source=x", titulo: "Nota", autor: null, fechaPublicacion: null, texto }, 5, "Q1");
  return { e, f };
}

test("normaliza comillas, guiones y espacios", () => {
  assert.equal(normalizar("“a”  —\n b"), '"a" - b');
});
test("acepta fragmento literal aunque venga con tipografía distinta", () => {
  const { e, f } = nueva();
  const id = e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: f, texto: "Inflación 2025: 1,9 %", fragmento_exacto: "“Esto es una cita” — dijo", confianza: "alta", fecha_dato: "2025" });
  assert.ok(id > 0);
});
test("rechaza fragmento parafraseado", () => {
  const { e, f } = nueva();
  assert.throws(() => e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: f, texto: "x", fragmento_exacto: "La inflación de Perú cerró 2025 en 1,9 %", confianza: "alta", fecha_dato: null }), /RECHAZADA/);
});
test("deduplica fuente por URL canónica", () => {
  const { e, f } = nueva();
  const g = e.guardarFuente({ url: "https://www.bcrp.gob.pe/nota", titulo: "Nota", autor: null, fechaPublicacion: null, texto: texto + " extra" }, 5, "Q2");
  assert.equal(g, f);
});
test("rechaza dominios vetados y plan inválido", () => {
  const { e } = nueva();
  assert.equal(e.guardarCandidatas("Q1", [{ url: "https://sub.malo.com/a", relevancia: 5, autoridad: 5 }]).guardadas, 0);
  assert.throws(() => e.guardarPlan({ resumen: "r", subpreguntas: [] }), /esquema plan/);
});
test("informe rechaza citas inexistentes y exporta [S#]", () => {
  const { e, f } = nueva();
  const a = e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: f, texto: "t", fragmento_exacto: "según el BCRP", confianza: "alta", fecha_dato: null });
  assert.throws(() => e.guardarInforme("Hecho [A999]."), /inexistentes/);
  e.guardarInforme(`Hecho [A${a}].`);
  const r = e.guardarFinal({ veredicto: "aprobar", cambios: [], conclusiones: "c", limitaciones: [] }, `Hecho [A${a}][A${a}].`);
  assert.match(r.markdown, new RegExp(`Hecho \\[S${f}\\]\\.`));
});
test("SSRF: bloquea IPs privadas y protocolos raros", async () => {
  for (const u of ["http://127.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd", "http://localhost:8080"])
    await assert.rejects(comprobarUrl(u));
});
test("detecta frases con cifras sin cita", () => {
  const md = "# Título 2025\n\nEl PBI creció 3,44% en 2025 según el INEI.\n\n- Construcción creció 6,7% [A3].\n\n### Q1: sobre 2025\n\nNo hay datos suficientes para concluir.";
  assert.deepEqual(Evidencia.frasesSinCita(md), ["El PBI creció 3,44% en 2025 según el INEI."]);
});
test("contradicciones: tipadas, entre fuentes distintas y sin duplicar", () => {
  const { e, f } = nueva();
  const g = e.guardarFuente({ url: "https://gestion.pe/x", titulo: "G", autor: null, fechaPublicacion: null, texto: "El PBI de 2024 creció 3,5 % según el medio." }, 4, "Q1");
  const a = e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: f, texto: "PBI 2024: 3,33 %", fragmento_exacto: "según el BCRP", confianza: "alta", fecha_dato: "2024" });
  const a2 = e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: f, texto: "otra", fragmento_exacto: "Otro párrafo.", confianza: "media", fecha_dato: null });
  const b = e.agregarAfirmacion({ subpregunta_id: "Q1", fuente_id: g, texto: "PBI 2024: 3,5 %", fragmento_exacto: "creció 3,5 % según el medio", confianza: "media", fecha_dato: "2024" });
  assert.ok(e.marcarContradiccion(b, a, "dato", "3,5 vs 3,33"));
  assert.throws(() => e.marcarContradiccion(a, b, "dato", "otra vez"), /duplicada/);
  assert.throws(() => e.marcarContradiccion(a, a2, "dato", "misma fuente"), /misma fuente/);
  assert.throws(() => e.marcarContradiccion(a, b, "opinion", "x"), /tipo inválido/);
  assert.equal(e.matriz().subpreguntas[0].contradicciones[0].tipo, "dato");
});
import { validarArgumentos } from "../src/comun/validar.ts";
test("argumentos de herramientas: error nombra faltantes, sobrantes y firma", () => {
  const esq = { type: "object", additionalProperties: false, required: ["items"], properties: { items: { type: "array", items: { type: "object", additionalProperties: false, required: ["afirmacion_id", "veredicto"], properties: { afirmacion_id: { type: "integer" }, veredicto: { enum: ["respalda", "parcial", "no_respalda"] } } } } } };
  assert.doesNotThrow(() => validarArgumentos("v", esq, { items: [{ afirmacion_id: 1, veredicto: "respalda" }] }));
  assert.throws(() => validarArgumentos("v", esq, { verificaciones: [] }), /Faltan: items\. No existen: verificaciones\..*Firma esperada: \{items: \[\{afirmacion_id: integer, veredicto: respalda\|parcial\|no_respalda\}\]\}/);
  assert.throws(() => validarArgumentos("v", esq, { items: [{ afirmacion_id: 1, estado: "respalda" }] }), /Faltan: items\/0\/veredicto\. No existen: items\/0\/estado/);
});
test("quitarFrasesSinCita elimina solo los hechos sin cita", () => {
  const md = "## Respuesta\n\nSegún el INEI, la economía creció **3,4% en 2025**. La construcción creció 6,7% [A3].\n\n- El MEF proyectaba 4,0%.\n- Exportaciones +5,9% [A4].";
  const r = Evidencia.quitarFrasesSinCita(md);
  assert.equal(r.quitadas.length, 2);
  assert.equal(Evidencia.frasesSinCita(r.markdown).length, 0);
  assert.match(r.markdown, /construcción creció 6,7% \[A3\]/);
  assert.match(r.markdown, /Exportaciones \+5,9% \[A4\]/);
});
import { ultimoJSON } from "../src/orquestador/pipeline.ts";
test("ultimoJSON: último objeto válido, cadenas con llaves y texto patológico en tiempo lineal", () => {
  assert.deepEqual(ultimoJSON('Hola {"a":1} y luego {"b":"con } llave {"} fin'), { b: "con } llave {" });
  assert.deepEqual(ultimoJSON('```json\n{"x":[1,{"y":2}]}\n```'), { x: [1, { y: 2 }] });
  assert.equal(ultimoJSON("sin json"), null);
  const t0 = Date.now();
  const patologico = "{".repeat(50_000) + "texto " + "} {".repeat(50_000) + ' {"ok":true}';
  assert.deepEqual(ultimoJSON(patologico), { ok: true });
  assert.ok(Date.now() - t0 < 2000, `tardó ${Date.now() - t0} ms`);
});
import { esTransitorio } from "../src/orquestador/pipeline.ts";
test("429 transitorio se reintenta; cuota agotada no", () => {
  assert.equal(esTransitorio('429: {"type":"rate_limit_error","message":"Rate limit exceeded. Please try again later."}'), true);
  assert.equal(esTransitorio("You've hit your weekly limit · resets 8pm"), false);
  assert.equal(esTransitorio("Individual quota reached"), false);
});
import { esFalloDeRed } from "../src/orquestador/pipeline.ts";
test("fallos de red/streaming se reintentan; errores de configuración no", () => {
  assert.equal(esFalloDeRed("verificador: Stream ended without finish_reason"), true);
  assert.equal(esFalloDeRed("502 Bad Gateway"), true);
  assert.equal(esFalloDeRed("Model access is disabled"), false);
  assert.equal(esFalloDeRed("lector: sin respuesta tras 10 min (proceso 123)"), true);
});
import { muestraFuente } from "../src/orquestador/pipeline.ts";
import { buscarVarias, parsearSearxng, type Buscador } from "../src/web/buscar.ts";
test("triaje: veredictos guardados y lista de descartes auditable", () => {
  const { e, f } = nueva();
  e.guardarTriaje(f, "descartada", "Índice de series sin el dato", ["listado sin datos"]);
  const c = e.guardarCandidatas("Q2", [{ url: "https://ejemplo.pe/x", relevancia: 3, autoridad: 3 }]);
  const cid = (e.db.prepare("select id from candidata where url_canonica like '%ejemplo.pe%'").get() as any).id;
  e.marcarCandidataFallida(cid, "HTTP 403");
  const d = e.descartes();
  assert.equal(c.guardadas, 1);
  assert.deepEqual(d.map((x) => x.etapa), ["triaje", "descarga"]);
  assert.match(d[0].motivo, /Índice de series/);
  assert.equal(e.triajes()[0].veredicto, "descartada");
});
test("muestraFuente: inicio + ventana con los términos de la subpregunta", () => {
  const texto = "intro ".repeat(400) + "relleno ".repeat(800) + " la inflación de Lima Metropolitana fue 1,97% en 2024 " + "relleno ".repeat(800);
  const m = muestraFuente(texto, ["inflación", "Lima", "Metropolitana"]);
  assert.match(m, /^intro/);
  assert.match(m, /1,97%/);
  assert.ok(m.length < 3200);
});
test("cadena de buscadores: si el primero falla o no trae nada, usa el siguiente", async () => {
  const roto: Buscador = { nombre: "searxng", buscar: async () => { throw new Error("SearXNG HTTP 502"); } };
  const vacio: Buscador = { nombre: "vacio", buscar: async () => [] };
  const ok: Buscador = { nombre: "exa", buscar: async (q) => [{ url: "https://inei.gob.pe/a", titulo: "A", fecha: null, extracto: "x", consulta: q, buscador: "exa" }] };
  const r = await buscarVarias(["q1", "q2"], 5, [roto, vacio, ok]);
  assert.equal(r.resultados.length, 1); // deduplicado por URL
  assert.deepEqual(r.porBuscador, { exa: 2 });
  assert.equal(r.errores.length, 2);
  assert.equal(parsearSearxng({ results: [{ url: "https://bcrp.gob.pe", title: "BCRP", content: "tasa 5%" }, { url: "javascript:x" }] }, "q").length, 1);
});
import { seriesRelevantes, periodo, documentoSerie, CATALOGO } from "../src/datos/bcrp.ts";
test("BCRP: selección de series, periodo y documento citable", () => {
  assert.deepEqual(seriesRelevantes("¿Cuál fue la inflación de Perú en 2024?").map((s) => s.codigo), ["PN01273PM"]);
  assert.ok(seriesRelevantes("tasa de referencia del BCRP en 2024").some((s) => s.codigo === "PD04722MM"));
  assert.deepEqual(seriesRelevantes("inflación en Argentina 2024"), []); // el BCRP solo informa sobre Perú
  const ipc = CATALOGO.find((s) => s.codigo === "PN01273PM")!;
  assert.deepEqual(periodo(ipc, "inflación de 2024"), ["2023-1", "2024-12"]);
  const pbi = CATALOGO.find((s) => s.codigo === "PM04863AA")!;
  assert.deepEqual(periodo(pbi, "PBI 2024"), ["2023", "2024"]);
  const doc = documentoSerie(ipc, { config: { series: [{ name: "IPC (var% 12 meses)" }] }, periods: [{ name: "Nov.2024", values: ["2.27"] }, { name: "Dic.2024", values: ["1.96630270142824"] }, { name: "Ene.2025", values: ["n.d."] }] }, "https://x");
  assert.ok(doc);
  assert.match(doc!.texto, /Dic\.2024: 1\.97 %/);
  assert.equal(doc!.ultimo, "Dic.2024: 1.97 %");
  assert.doesNotMatch(doc!.texto, /n\.d\./);
});
import { primerObjetoJSON } from "../src/datos/bcrp.ts";
test("BCRP: tolera HTML de advertencias de PHP después del JSON", () => {
  assert.deepEqual(JSON.parse(primerObjetoJSON('{"a":{"b":"x}y"}}<br />\n<font size=\'1\'><table>{basura}</table>')), { a: { b: "x}y" } });
});
import { intercalarSecciones } from "../src/web/buscar.ts";
import { nivelAcademico } from "../src/web/academico.ts";
test("secciones intercaladas y validación académica determinista", () => {
  const r = (u: string, c: string) => ({ url: u, titulo: u, fecha: null, extracto: "", consulta: "q", buscador: `searxng:${c}` });
  const rs = [r("g1", "general"), r("g2", "general"), r("g3", "general"), r("s1", "science"), r("s2", "science"), r("n1", "news")];
  assert.deepEqual(intercalarSecciones(rs, 4).map((x) => x.url), ["g1", "s1", "n1", "g2"]);
  assert.equal(nivelAcademico("https://dl.acm.org/doi/10.1145/123").nivel, "revisado_por_pares");
  assert.equal(nivelAcademico("https://ieeexplore.ieee.org/document/1").editorial, "IEEE");
  assert.equal(nivelAcademico("https://www.ias.edu/scholars/x").editorial, "Institute for Advanced Study (IAS)");
  assert.equal(nivelAcademico("https://link.springer.com/article/x").editorial, "Springer");
  assert.equal(nivelAcademico("https://arxiv.org/abs/2401.1").nivel, "preprint");
  assert.equal(nivelAcademico("https://www.pucp.edu.pe/x").nivel, "institucional");
  assert.equal(nivelAcademico("https://revista.ejemplo.pe/art", { doi: "10.1234/abc", revista: "Revista X", citation: true }).nivel, "revisado_por_pares");
  assert.equal(nivelAcademico("https://blog.ejemplo.com/x").nivel, null);
  assert.equal(nivelAcademico("https://x.com/a", {}, "Disponible en doi: 10.1016/j.jeconom.2020.01.002.").doi, "10.1016/j.jeconom.2020.01.002");
});
import { urlCanonica } from "../src/evidencia/db.ts";
test("arXiv: abs, html, pdf, ar5iv y versiones son la misma fuente", () => {
  const a = "https://arxiv.org/abs/2205.14135";
  for (const u of ["https://arxiv.org/html/2205.14135v2", "https://arxiv.org/pdf/2205.14135", "https://arxiv.org/pdf/2205.14135v3.pdf", "https://ar5iv.labs.arxiv.org/html/2205.14135", "https://www.arxiv.org/abs/2205.14135v1"])
    assert.equal(urlCanonica(u), a, u);
  assert.equal(urlCanonica("https://arxiv.org/abs/hep-th/9901001v2"), "https://arxiv.org/abs/hep-th/9901001");
});
import { senalOficial } from "../src/web/academico.ts";
test("SPIJ: fuente oficial exenta de la regla del título legible", () => {
  assert.equal(senalOficial("https://spijweb.minjus.gob.pe/wp-content/uploads/2021/05/LEY_26887.pdf")?.excepcionForma, true);
  assert.equal(senalOficial("https://spij.minjus.gob.pe/x")?.excepcionForma, true);
  assert.equal(senalOficial("https://docs.peru.justia.com/federales/leyes/26887.pdf"), null);
});
test("la numeración de listas no cuenta como cifra sin cita", () => {
  assert.deepEqual(Evidencia.frasesSinCita("1.organizar los experimentos con issues y project boards;\n2) documentar cada cambio en el repositorio;"), []);
  assert.equal(Evidencia.frasesSinCita("1. El 71% usa Python.").length, 1);
});
