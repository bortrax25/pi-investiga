// Métricas automáticas de una corrida (ARQUITECTURA §12). Uso: node evals/puntuador/puntuar.ts <carpeta>
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { normalizar } from "../../src/evidencia/normalizar.ts";
import { Evidencia } from "../../src/evidencia/db.ts";

const dir = process.argv[2];
const db = new DatabaseSync(join(dir, "evidencia.db"), { readOnly: true });
const q = (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[];
const n = (sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).n);

const inv = q("select * from investigacion")[0];
const subs = q("select id, estado from subpregunta order by id");
const afs = q("select a.*, f.texto_normalizado from afirmacion a join fuente f on f.id = a.fuente_id");
const fragOk = afs.filter((a) => a.texto_normalizado.indexOf(normalizar(a.fragmento_exacto)) === a.offset).length;
const rechazadas = n("select count(*) n from evento where tipo = 'error' and detalle like '%fragmento_inexistente%'");
const finales = q("select * from informe where estado = 'final' order by version desc");
const borradores = q("select * from informe where estado = 'borrador' order by version");
const ultimoBorr = borradores.at(-1);
const ver = ultimoBorr ? q("select veredicto, count(*) n from verificacion where informe_version = ? group by veredicto", ultimoBorr.version) : [];
const vTot = ver.reduce((s, r) => s + Number(r.n), 0);
const vOk = Number(ver.find((r) => r.veredicto === "respalda")?.n ?? 0);
const cubiertas = subs.filter((s) => n("select count(distinct fuente_id) n from afirmacion where subpregunta_id = ?", s.id) >= 1).length;
const cubiertas2 = subs.filter((s) => n("select count(distinct fuente_id) n from afirmacion where subpregunta_id = ?", s.id) >= 2).length;

// Citas del informe final: cada [S#] debe existir.
const md = existsSync(join(dir, "informe.md")) ? readFileSync(join(dir, "informe.md"), "utf8") : "";
const citasS = [...md.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]));
const sInexist = [...new Set(citasS)].filter((id) => !n("select count(*) n from fuente where id = ?", id));
// Frases del cuerpo con cifras pero sin cita (heurística de hechos sin respaldo).
const cuerpo = md.split(/\n## Fuentes\n/)[0];
// Misma regla que aplica el sistema al guardar (Evidencia.frasesSinCita), sobre [S#] en vez de [A#].
const conCifraSinCita = Evidencia.frasesSinCita(cuerpo.split(/\n## Proceso\n/)[0].replace(/\[S(\d+)\]/g, "[A$1]"));

const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)} %` : "—");
const out = {
  investigacion: inv.id, estado: inv.estado, profundidad: inv.profundidad, rondas: inv.ronda,
  subpreguntas: subs.length, cobertura_1_fuente: pct(cubiertas, subs.length), cobertura_2_fuentes: pct(cubiertas2, subs.length),
  candidatas: n("select count(*) n from candidata"),
  descargas_ok: n("select count(*) n from candidata where descargada = 1"), descargas_fallidas: n("select count(*) n from candidata where descargada = -1"),
  errores_descarga: q("select error, count(*) n from candidata where descargada = -1 group by error order by n desc limit 6"),
  fuentes: n("select count(*) n from fuente"),
  afirmaciones: afs.length, rechazadas_por_fragmento: rechazadas, tasa_aceptacion_lector: pct(afs.length, afs.length + rechazadas),
  fragmentos_reverificados: pct(fragOk, afs.length),
  contradicciones: n("select count(*) n from contradiccion"),
  borradores: borradores.length, verificacion: Object.fromEntries(ver.map((r) => [r.veredicto, Number(r.n)])), citas_respaldadas: pct(vOk, vTot),
  informe_final: !!finales.length, citas_S_en_informe: citasS.length, fuentes_citadas: new Set(citasS).size, citas_S_inexistentes: sInexist,
  frases_con_cifra_sin_cita: conCifraSinCita.length, ejemplos_sin_cita: conCifraSinCita.slice(0, 5),
};
console.log(JSON.stringify(out, null, 2));
