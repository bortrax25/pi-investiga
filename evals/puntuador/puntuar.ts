// Métricas automáticas de una corrida (ARQUITECTURA §12). CLI: node evals/puntuador/puntuar.ts <carpeta>
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { normalizar } from "../../src/evidencia/normalizar.ts";
import { Evidencia } from "../../src/evidencia/db.ts";

export interface Metricas {
  investigacion: string; estado: string; profundidad: string; rondas: number;
  subpreguntas: number; cobertura_1_fuente: number; cobertura_2_fuentes: number;
  candidatas: number; descargas_ok: number; descargas_fallidas: number; errores_descarga: { error: string; n: number }[];
  fuentes: number; afirmaciones: number; rechazadas_por_fragmento: number; fragmentos_reverificados: number;
  contradicciones: number; borradores: number; verificacion: Record<string, number>; citas_respaldadas: number;
  informe_final: boolean; citas_S_en_informe: number; fuentes_citadas: number; citas_S_inexistentes: number[];
  frases_con_cifra_sin_cita: number; ejemplos_sin_cita: string[]; dominios_citados: string[];
}

/** Proporciones en 0–1 (null si no aplica). */
export function puntuar(dir: string): Metricas {
  const db = new DatabaseSync(join(dir, "evidencia.db"), { readOnly: true });
  try {
    const q = (sql: string, ...a: any[]) => db.prepare(sql).all(...a) as any[];
    const n = (sql: string, ...a: any[]) => Number((db.prepare(sql).get(...a) as any).n);
    const inv = q("select * from investigacion")[0];
    const subs = q("select id from subpregunta");
    const afs = q("select a.*, f.texto_normalizado from afirmacion a join fuente f on f.id = a.fuente_id");
    const fragOk = afs.filter((a) => a.texto_normalizado.indexOf(normalizar(a.fragmento_exacto)) === a.offset).length;
    const borradores = q("select version from informe where estado = 'borrador' order by version");
    const ult = borradores.at(-1);
    const ver = ult ? q("select veredicto, count(*) n from verificacion where informe_version = ? group by veredicto", ult.version) : [];
    const vTot = ver.reduce((s, r) => s + Number(r.n), 0);
    const fuentesPorSub = (id: string) => n("select count(distinct fuente_id) n from afirmacion where subpregunta_id = ?", id);
    const md = existsSync(join(dir, "informe.md")) ? readFileSync(join(dir, "informe.md"), "utf8") : "";
    const cuerpo = md.split(/\n## Fuentes\n/)[0].split(/\n## Proceso\n/)[0];
    const citasS = [...cuerpo.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]));
    const sinCita = Evidencia.frasesSinCita(cuerpo.replace(/\[S(\d+)\]/g, "[A$1]"));
    const citadas = [...new Set(citasS)];
    const dominios = [...new Set(citadas.map((id) => (q("select url from fuente where id = ?", id)[0]?.url as string | undefined))
      .filter(Boolean).map((u) => { try { return new URL(u!).hostname.replace(/^www\./, ""); } catch { return ""; } }).filter(Boolean))];
    const prop = (a: number, b: number) => (b ? a / b : 0);
    return {
      investigacion: inv.id, estado: inv.estado, profundidad: inv.profundidad, rondas: inv.ronda,
      subpreguntas: subs.length,
      cobertura_1_fuente: prop(subs.filter((s) => fuentesPorSub(s.id) >= 1).length, subs.length),
      cobertura_2_fuentes: prop(subs.filter((s) => fuentesPorSub(s.id) >= 2).length, subs.length),
      candidatas: n("select count(*) n from candidata"),
      descargas_ok: n("select count(*) n from candidata where descargada = 1"),
      descargas_fallidas: n("select count(*) n from candidata where descargada = -1"),
      errores_descarga: q("select error, count(*) n from candidata where descargada = -1 group by error order by n desc limit 6"),
      fuentes: n("select count(*) n from fuente"),
      afirmaciones: afs.length,
      rechazadas_por_fragmento: n("select count(*) n from evento where tipo = 'error' and detalle like '%fragmento_inexistente%'"),
      fragmentos_reverificados: prop(fragOk, afs.length),
      contradicciones: n("select count(*) n from contradiccion"),
      borradores: borradores.length,
      verificacion: Object.fromEntries(ver.map((r) => [r.veredicto, Number(r.n)])),
      citas_respaldadas: prop(Number(ver.find((r) => r.veredicto === "respalda")?.n ?? 0), vTot),
      informe_final: !!md,
      citas_S_en_informe: citasS.length,
      fuentes_citadas: citadas.length,
      citas_S_inexistentes: citadas.filter((id) => !n("select count(*) n from fuente where id = ?", id)),
      frases_con_cifra_sin_cita: sinCita.length,
      ejemplos_sin_cita: sinCita.slice(0, 5),
      dominios_citados: dominios,
    };
  } finally { db.close(); }
}

if (import.meta.main ?? process.argv[1]?.endsWith("puntuar.ts")) {
  const dir = process.argv[2];
  if (dir) console.log(JSON.stringify(puntuar(dir), null, 2));
}
