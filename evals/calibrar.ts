// Calibración del triaje con tu criterio (rubricas/README.md).
//   node evals/calibrar.ts exportar <carpeta>              → <carpeta>/calibracion.md con los veredictos del triador
//   node evals/calibrar.ts importar <carpeta>/calibracion.md → cada desacuerdo se agrega a rubricas/ejemplos.json
// En la tabla, completa "Tú" con relevante | dudosa | descartada (vacío = de acuerdo) y "Por qué".
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { RAIZ } from "../src/orquestador/pipeline.ts";

const [modo, ruta] = process.argv.slice(2);
const VEREDICTOS = ["relevante", "dudosa", "descartada"];
const celda = (s: unknown) => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();

if (modo === "exportar" && ruta) {
  const db = new DatabaseSync(join(ruta, "evidencia.db"), { readOnly: true });
  const inv = db.prepare("select id, pregunta, perfil from investigacion").get() as any;
  const filas = db.prepare(`select t.fuente_id, t.veredicto, t.motivo, f.url, f.titulo from triaje t join fuente f on f.id = t.fuente_id order by t.veredicto, t.fuente_id`).all() as any[];
  db.close();
  const md = `# Calibración del triaje

Investigación: ${inv.id} · perfil: ${inv.perfil}
Pregunta: ${inv.pregunta}

Completa **Tú** (relevante | dudosa | descartada; vacío = de acuerdo) y **Por qué**. Luego: \`node evals/calibrar.ts importar ${join(ruta, "calibracion.md")}\`

| S | Triador | Motivo del triador | Página | Tú | Por qué |
|---|---|---|---|---|---|
${filas.map((r) => `| S${r.fuente_id} | ${r.veredicto} | ${celda(r.motivo)} | [${celda(r.titulo).slice(0, 70)}](${r.url}) |  |  |`).join("\n")}
`;
  writeFileSync(join(ruta, "calibracion.md"), md);
  console.log(`${filas.length} veredictos → ${join(ruta, "calibracion.md")}`);
} else if (modo === "importar" && ruta) {
  const md = readFileSync(ruta, "utf8");
  const perfil = /perfil: ([\w-]+)/.exec(md)?.[1] ?? "general";
  const filas = md.split("\n").filter((l) => /^\| S\d+ \|/.test(l)).map((l) => l.split("|").map((c) => c.trim()));
  const ejemplosRuta = join(RAIZ, "rubricas", "ejemplos.json");
  const ej = JSON.parse(readFileSync(ejemplosRuta, "utf8"));
  let acuerdos = 0, nuevos = 0, sinPorque = 0;
  for (const c of filas) {
    const [, , triador, , pagina, tu, porque] = c;
    const url = /\((https?:[^)]+)\)/.exec(pagina)?.[1];
    if (!tu || tu === triador) { acuerdos++; continue; }
    if (!VEREDICTOS.includes(tu)) { console.warn(`veredicto desconocido "${tu}" (${url}); se ignora`); continue; }
    if (!porque) { sinPorque++; continue; }
    ej.ejemplos = ej.ejemplos.filter((e: any) => !(e.url === url && e.perfil === perfil));
    ej.ejemplos.push({ perfil, url, veredicto: tu, porque, validado_por_usuario: true, triador_dijo: triador, origen: dirname(ruta).split("/").pop() });
    nuevos++;
  }
  writeFileSync(ejemplosRuta, JSON.stringify(ej, null, 2) + "\n");
  const total = acuerdos + nuevos + sinPorque;
  console.log(`acuerdo con el triador: ${acuerdos}/${total} (${total ? ((100 * acuerdos) / total).toFixed(0) : 0} %) · ${nuevos} ejemplos nuevos en rubricas/ejemplos.json${sinPorque ? ` · ${sinPorque} desacuerdos sin "Por qué" (no se importaron)` : ""}`);
} else {
  console.error("uso: node evals/calibrar.ts exportar <carpeta> | importar <carpeta>/calibracion.md");
  process.exit(1);
}
