// Almacén de evidencia: una SQLite por investigación (ARQUITECTURA §7).
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { normalizar } from "./normalizar.ts";
import { validar } from "../comun/validar.ts";

const ESQUEMA_SQL = `
pragma busy_timeout = 10000;
pragma journal_mode = wal;
pragma foreign_keys = on;
create table if not exists investigacion (
  id text primary key, pregunta text not null, perfil text not null, profundidad text not null,
  estado text not null, ronda integer not null default 1, brief_json text, plan_resumen text,
  creada text not null, actualizada text not null);
create table if not exists subpregunta (
  id text primary key, padre_id text, texto text not null, criterio text not null,
  consultas_json text not null, estado text not null default 'abierta', ronda_creada integer not null);
create table if not exists candidata (
  id integer primary key, subpregunta_id text not null references subpregunta(id), url text not null,
  url_canonica text not null, titulo text, relevancia integer not null, autoridad integer not null,
  motivo text, ronda integer not null, descargada integer not null default 0, error text,
  unique (subpregunta_id, url_canonica));
create table if not exists fuente (
  id integer primary key, url text not null, url_canonica text not null unique, titulo text,
  autor text, fecha_publicacion text, autoridad integer not null default 3, hash text not null unique,
  texto_normalizado text not null, creada text not null);
create table if not exists fuente_subpregunta (
  fuente_id integer not null references fuente(id), subpregunta_id text not null references subpregunta(id),
  primary key (fuente_id, subpregunta_id));
create table if not exists afirmacion (
  id integer primary key, subpregunta_id text not null references subpregunta(id),
  fuente_id integer not null references fuente(id), texto text not null, fragmento_exacto text not null,
  offset integer not null, confianza text not null, fecha_dato text, ronda integer not null,
  unique (fuente_id, offset, subpregunta_id));
create table if not exists contradiccion (
  id integer primary key, afirmacion_a integer not null references afirmacion(id),
  afirmacion_b integer not null references afirmacion(id), tipo text not null, nota text not null,
  unique (afirmacion_a, afirmacion_b));
create table if not exists informe (
  version integer primary key, markdown text not null, estado text not null, creada text not null);
create table if not exists verificacion (
  informe_version integer not null, afirmacion_id integer not null, veredicto text not null, nota text,
  primary key (informe_version, afirmacion_id));
create table if not exists director (
  id integer primary key, llamada text not null, ronda integer not null, salida_json text not null, creada text not null);
create table if not exists evento (
  id integer primary key, ts text not null, estado text, actor text not null, tipo text not null, detalle text);
create table if not exists triaje (
  fuente_id integer primary key references fuente(id), veredicto text not null, motivo text not null,
  criterios_json text, ronda integer not null, creada text not null);
create virtual table if not exists afirmacion_fts using fts5(texto, content='afirmacion', content_rowid='id');
create trigger if not exists afirmacion_ai after insert on afirmacion begin
  insert into afirmacion_fts(rowid, texto) values (new.id, new.texto); end;
`;

export const ahora = () => new Date().toISOString();

/** Variantes del mismo paper de arXiv (abs, html, pdf, ar5iv, con o sin versión) → una sola URL. */
const ARXIV = /^(?:www\.|export\.)?(?:arxiv\.org|ar5iv\.labs\.arxiv\.org|ar5iv\.org)$/;
export function urlCanonica(url: string): string {
  const u = new URL(url);
  if (ARXIV.test(u.hostname.toLowerCase())) {
    const id = /\/(?:abs|html|pdf)\/([a-z-]+\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i.exec(u.pathname)?.[1];
    if (id) return `https://arxiv.org/abs/${id}`;
  }
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/.test(k)) u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  return u.toString().replace(/\/$/, "");
}

const RONDAS_MAX = { rapida: 1, estandar: 2, profunda: 3 } as const;
const CONF = { alta: 3, media: 2, baja: 1 } as const;

export class Evidencia {
  db: DatabaseSync;
  constructor(ruta: string) {
    this.db = new DatabaseSync(ruta);
    this.db.exec(ESQUEMA_SQL);
    // Migración: señales de presentación y académicas por fuente (2026-12-04). Las BD viejas no la tienen.
    try { this.db.exec("alter table fuente add column meta_json text"); } catch {}
  }
  cerrar() { this.db.close(); }

  private inv() {
    const r = this.db.prepare("select * from investigacion limit 1").get() as any;
    if (!r) throw new Error("no hay investigación creada");
    return r;
  }
  evento(actor: string, tipo: string, detalle: unknown) {
    const estado = (this.db.prepare("select estado from investigacion limit 1").get() as any)?.estado ?? null;
    this.db.prepare("insert into evento (ts, estado, actor, tipo, detalle) values (?,?,?,?,?)")
      .run(ahora(), estado, actor, tipo, typeof detalle === "string" ? detalle : JSON.stringify(detalle));
  }
  transicion(estado: string) {
    this.db.prepare("update investigacion set estado = ?, actualizada = ?").run(estado, ahora());
    this.evento("orquestador", "transicion", estado);
  }

  crear(id: string, pregunta: string, perfil: string, profundidad: string) {
    this.db.prepare("insert into investigacion (id, pregunta, perfil, profundidad, estado, creada, actualizada) values (?,?,?,?,?,?,?)")
      .run(id, pregunta, perfil, profundidad, "CREADA", ahora(), ahora());
    this.evento("orquestador", "transicion", "CREADA");
  }

  guardarPlan(plan: unknown) {
    const p = validar<{ resumen: string; subpreguntas: any[] }>("plan", plan);
    const ronda = this.inv().ronda;
    this.db.exec("begin");
    try {
      for (const s of p.subpreguntas) {
        this.db.prepare("insert into subpregunta (id, padre_id, texto, criterio, consultas_json, ronda_creada) values (?,?,?,?,?,?)")
          .run(s.id, s.padre_id ?? null, s.texto, s.criterio_de_respuesta, JSON.stringify(s.consultas), ronda);
      }
      this.db.prepare("insert into director (llamada, ronda, salida_json, creada) values ('planificar', ?, ?, ?)").run(ronda, JSON.stringify(p), ahora());
      this.db.prepare("update investigacion set plan_resumen = ?").run(p.resumen);
      this.db.exec("commit");
    } catch (e) { this.db.exec("rollback"); throw e; }
    this.transicion("BUSQUEDA");
    return p.subpreguntas.length;
  }

  subpreguntas(estado?: string) {
    const rows = this.db.prepare(`select * from subpregunta ${estado ? "where estado = ?" : ""} order by id`).all(...(estado ? [estado] : [])) as any[];
    return rows.map((r) => ({ id: r.id, texto: r.texto, criterio: r.criterio, consultas: JSON.parse(r.consultas_json), estado: r.estado }));
  }

  guardarCandidatas(subpreguntaId: string, candidatas: { url: string; titulo?: string; relevancia: number; autoridad: number; motivo?: string }[]) {
    if (!this.db.prepare("select 1 from subpregunta where id = ?").get(subpreguntaId)) throw new Error(`subpregunta inexistente: ${subpreguntaId}`);
    const vetados: string[] = JSON.parse(this.inv().brief_json ?? "{}").dominios_vetados ?? [];
    const ronda = this.inv().ronda;
    let n = 0; const rechazadas: string[] = [];
    for (const c of candidatas) {
      let canon: string;
      try { canon = urlCanonica(c.url); } catch { rechazadas.push(`${c.url}: URL inválida`); continue; }
      const host = new URL(canon).hostname;
      if (vetados.some((d) => host === d || host.endsWith("." + d))) { rechazadas.push(`${c.url}: dominio vetado`); continue; }
      const clamp = (x: number) => Math.max(1, Math.min(5, Math.round(x)));
      const r = this.db.prepare("insert or ignore into candidata (subpregunta_id, url, url_canonica, titulo, relevancia, autoridad, motivo, ronda) values (?,?,?,?,?,?,?,?)")
        .run(subpreguntaId, c.url, canon, c.titulo ?? null, clamp(c.relevancia), clamp(c.autoridad), c.motivo ?? null, ronda);
      n += Number(r.changes);
    }
    this.evento("buscador", "herramienta", { subpreguntaId, guardadas: n, rechazadas: rechazadas.length });
    return { guardadas: n, rechazadas };
  }

  /** Elige de forma determinista las K mejores candidatas pendientes por subpregunta. */
  candidatasParaDescargar(k: number) {
    const ronda = this.inv().ronda;
    const out: { candidataId: number; subpreguntaId: string; url: string; autoridad: number }[] = [];
    for (const s of this.subpreguntas("abierta")) {
      const rows = this.db.prepare(
        `select id, subpregunta_id, url, autoridad from candidata where subpregunta_id = ? and ronda = ? and descargada = 0
         order by (relevancia * 2 + autoridad) desc, id limit ?`).all(s.id, ronda, k) as any[];
      for (const r of rows) out.push({ candidataId: r.id, subpreguntaId: r.subpregunta_id, url: r.url, autoridad: r.autoridad });
    }
    return out;
  }

  guardarFuente(d: { url: string; titulo: string; autor: string | null; fechaPublicacion: string | null; texto: string; meta?: unknown }, autoridad: number, subpreguntaId: string, candidataId?: number) {
    const hash = createHash("sha256").update(d.texto).digest("hex");
    const canon = urlCanonica(d.url);
    let f = this.db.prepare("select id from fuente where hash = ? or url_canonica = ?").get(hash, canon) as any;
    if (!f) {
      const r = this.db.prepare("insert into fuente (url, url_canonica, titulo, autor, fecha_publicacion, autoridad, hash, texto_normalizado, creada, meta_json) values (?,?,?,?,?,?,?,?,?,?)")
        .run(d.url, canon, d.titulo, d.autor, d.fechaPublicacion, autoridad, hash, d.texto, ahora(), d.meta ? JSON.stringify(d.meta) : null);
      f = { id: Number(r.lastInsertRowid) };
    }
    this.db.prepare("insert or ignore into fuente_subpregunta values (?, ?)").run(f.id, subpreguntaId);
    if (candidataId) this.db.prepare("update candidata set descargada = 1 where id = ?").run(candidataId);
    return f.id as number;
  }
  /** Pasada 1 del filtro (triaje): veredicto por fuente según la rúbrica. Idempotente por fuente. */
  guardarTriaje(fuenteId: number, veredicto: "relevante" | "dudosa" | "descartada", motivo: string, criterios: string[] = []) {
    if (!this.db.prepare("select 1 from fuente where id = ?").get(fuenteId)) throw new Error(`fuente inexistente: S${fuenteId}`);
    this.db.prepare("insert or replace into triaje (fuente_id, veredicto, motivo, criterios_json, ronda, creada) values (?,?,?,?,?,?)")
      .run(fuenteId, veredicto, motivo, JSON.stringify(criterios), this.inv().ronda, ahora());
  }
  triajes() {
    return this.db.prepare(`select t.fuente_id, t.veredicto, t.motivo, t.criterios_json, t.ronda, f.url, f.titulo,
      (select group_concat(subpregunta_id) from fuente_subpregunta fs where fs.fuente_id = f.id) as subpreguntas
      from triaje t join fuente f on f.id = t.fuente_id order by t.fuente_id`).all() as any[];
  }
  /** Descartes para la auditoría del filtro: triaje "descartada" + candidatas que no se pudieron descargar. */
  descartes() {
    const triaje = (this.db.prepare(`select f.url, f.titulo, t.motivo from triaje t join fuente f on f.id = t.fuente_id where t.veredicto = 'descartada' order by f.id`).all() as any[])
      .map((r) => ({ url: r.url, titulo: r.titulo, etapa: "triaje", motivo: r.motivo }));
    const descarga = (this.db.prepare(`select url, titulo, error from candidata where descargada = -1 order by id`).all() as any[])
      .map((r) => ({ url: r.url, titulo: r.titulo ?? r.url, etapa: "descarga", motivo: r.error }));
    return [...triaje, ...descarga];
  }

  marcarCandidataFallida(candidataId: number, error: string) {
    this.db.prepare("update candidata set descargada = -1, error = ? where id = ?").run(error, candidataId);
  }

  fuentes() {
    return (this.db.prepare(`select f.id, f.url, f.titulo, f.autoridad, length(f.texto_normalizado) as caracteres,
      group_concat(fs.subpregunta_id) as subpreguntas from fuente f left join fuente_subpregunta fs on fs.fuente_id = f.id group by f.id order by f.id`).all() as any[]);
  }

  /** Señales de presentación y académicas guardadas al descargar (null si no hay). */
  metaFuente(id: number): any {
    const r = this.db.prepare("select meta_json from fuente where id = ?").get(id) as any;
    try { return r?.meta_json ? JSON.parse(r.meta_json) : null; } catch { return null; }
  }

  /** Datos completos de una fuente para volver a vincularla a otra subpregunta (guardarFuente es idempotente). */
  leerFuenteCompleta(id: number) {
    const f = this.db.prepare("select url, titulo, autor, fecha_publicacion, texto_normalizado from fuente where id = ?").get(id) as any;
    if (!f) throw new Error(`fuente inexistente: S${id}`);
    return { url: f.url, titulo: f.titulo, autor: f.autor, fechaPublicacion: f.fecha_publicacion, texto: f.texto_normalizado };
  }

  leerFuente(id: number, desde = 0, hasta = desde + 30000) {
    const f = this.db.prepare("select id, url, titulo, fecha_publicacion, texto_normalizado from fuente where id = ?").get(id) as any;
    if (!f) throw new Error(`fuente inexistente: S${id}`);
    const fin = Math.min(hasta, desde + 30000, f.texto_normalizado.length);
    return { id: f.id, url: f.url, titulo: f.titulo, fecha_publicacion: f.fecha_publicacion, total: f.texto_normalizado.length, desde, hasta: fin, texto: f.texto_normalizado.slice(desde, fin) };
  }

  /** Control determinista: el fragmento normalizado debe existir literalmente en la fuente. */
  agregarAfirmacion(a: unknown) {
    const af = validar<{ subpregunta_id: string; fuente_id: number; texto: string; fragmento_exacto: string; confianza: "alta" | "media" | "baja"; fecha_dato: string | null }>("afirmacion", a);
    if (!this.db.prepare("select 1 from subpregunta where id = ?").get(af.subpregunta_id)) throw new Error(`subpregunta inexistente: ${af.subpregunta_id}`);
    const f = this.db.prepare("select texto_normalizado from fuente where id = ?").get(af.fuente_id) as any;
    if (!f) throw new Error(`fuente inexistente: S${af.fuente_id}`);
    const frag = normalizar(af.fragmento_exacto);
    const offset = f.texto_normalizado.indexOf(frag);
    if (offset < 0) {
      this.evento("lector", "error", { motivo: "fragmento_inexistente", fuente: af.fuente_id, fragmento: frag.slice(0, 120) });
      throw new Error(`RECHAZADA: el fragmento no aparece literalmente en S${af.fuente_id}. Copia el texto tal cual, sin parafrasear ni unir frases separadas.`);
    }
    const r = this.db.prepare("insert or ignore into afirmacion (subpregunta_id, fuente_id, texto, fragmento_exacto, offset, confianza, fecha_dato, ronda) values (?,?,?,?,?,?,?,?)")
      .run(af.subpregunta_id, af.fuente_id, af.texto, frag, offset, af.confianza, af.fecha_dato, this.inv().ronda);
    if (!r.changes) throw new Error("duplicada: ya existe una afirmación con ese fragmento para esa subpregunta");
    return Number(r.lastInsertRowid);
  }

  static TIPOS_CONTRADICCION = ["dato", "periodo", "metodo", "agregado", "redondeo"] as const;

  /** tipo: dato = mismo hecho, cifras incompatibles; el resto son diferencias explicables que el informe debe aclarar. */
  marcarContradiccion(a: number, b: number, tipo: string, nota: string) {
    if (a === b) throw new Error("una afirmación no se contradice consigo misma");
    if (!(Evidencia.TIPOS_CONTRADICCION as readonly string[]).includes(tipo)) throw new Error(`tipo inválido: ${tipo}`);
    const filas = [a, b].map((x) => this.db.prepare("select fuente_id from afirmacion where id = ?").get(x) as any);
    filas.forEach((f, i) => { if (!f) throw new Error(`afirmación inexistente: A${[a, b][i]}`); });
    if (filas[0].fuente_id === filas[1].fuente_id) throw new Error("ambas afirmaciones vienen de la misma fuente; no es una contradicción entre fuentes");
    const [x, y] = a < b ? [a, b] : [b, a];
    const r = this.db.prepare("insert or ignore into contradiccion (afirmacion_a, afirmacion_b, tipo, nota) values (?,?,?,?)").run(x, y, tipo, nota);
    if (!r.changes) throw new Error(`duplicada: A${x}–A${y} ya está marcada`);
    return Number(r.lastInsertRowid);
  }

  /** Entrada compacta para el cotejador: texto de afirmaciones agrupado por subpregunta, sin fragmentos. */
  paraCotejo() {
    const afs = this.db.prepare(`select a.id, a.subpregunta_id as q, a.fuente_id as s, a.texto, a.fecha_dato as fecha from afirmacion a order by a.subpregunta_id, a.id`).all() as any[];
    const ya = this.db.prepare("select afirmacion_a as a, afirmacion_b as b from contradiccion").all();
    return { afirmaciones: afs, ya_marcadas: ya };
  }

  consultar(opts: { consulta?: string; subpregunta_id?: string; limite?: number }) {
    const lim = Math.min(opts.limite ?? 40, 100);
    const sel = `select a.id, a.subpregunta_id, a.fuente_id, a.texto, a.fragmento_exacto, a.confianza, a.fecha_dato, f.titulo, f.url, f.autoridad from afirmacion a join fuente f on f.id = a.fuente_id`;
    if (opts.consulta) return this.db.prepare(`${sel} where a.id in (select rowid from afirmacion_fts where afirmacion_fts match ?) limit ?`).all(opts.consulta, lim) as any[];
    if (opts.subpregunta_id) return this.db.prepare(`${sel} where a.subpregunta_id = ? order by a.id limit ?`).all(opts.subpregunta_id, lim) as any[];
    return this.db.prepare(`${sel} order by a.subpregunta_id, a.id limit ?`).all(lim) as any[];
  }

  matriz() {
    const inv = this.inv();
    const subs = this.subpreguntas().map((s) => {
      const afs = (this.db.prepare(`select a.id, a.texto, a.fuente_id, f.autoridad, a.confianza, a.fecha_dato from afirmacion a join fuente f on f.id = a.fuente_id where a.subpregunta_id = ?`).all(s.id) as any[])
        .sort((x, y) => y.autoridad * 3 + CONF[y.confianza as keyof typeof CONF] - (x.autoridad * 3 + CONF[x.confianza as keyof typeof CONF]))
        .slice(0, 12).map((a) => ({ ...a, texto: a.texto.slice(0, 200) }));
      const contradicciones = this.db.prepare(`select c.id, c.afirmacion_a as a, c.afirmacion_b as b, c.tipo, c.nota from contradiccion c join afirmacion x on x.id = c.afirmacion_a join afirmacion y on y.id = c.afirmacion_b where x.subpregunta_id = ? or y.subpregunta_id = ?`).all(s.id, s.id);
      const fd = (this.db.prepare("select count(distinct fuente_id) n from afirmacion where subpregunta_id = ?").get(s.id) as any).n;
      return { id: s.id, texto: s.texto, criterio: s.criterio, estado: s.estado, afirmaciones: afs, contradicciones, fuentes_distintas: fd };
    });
    return validar("matriz", JSON.parse(JSON.stringify({ investigacion_id: inv.id, ronda: inv.ronda, ronda_max: RONDAS_MAX[inv.profundidad as keyof typeof RONDAS_MAX], subpreguntas: subs })));
  }

  guardarRevision(rev: unknown) {
    const r = validar<{ decisiones: any[]; nuevas_subpreguntas: any[] }>("revision", rev);
    const inv = this.inv();
    this.db.exec("begin");
    try {
      for (const d of r.decisiones) {
        if (d.accion === "cerrar") this.db.prepare("update subpregunta set estado = 'cerrada' where id = ?").run(d.subpregunta_id);
        else this.db.prepare("update subpregunta set consultas_json = ? where id = ?").run(JSON.stringify(d.consultas), d.subpregunta_id);
      }
      for (const s of r.nuevas_subpreguntas)
        this.db.prepare("insert into subpregunta (id, padre_id, texto, criterio, consultas_json, ronda_creada) values (?,?,?,?,?,?)")
          .run(s.id, s.padre_id ?? null, s.texto, s.criterio_de_respuesta, JSON.stringify(s.consultas), inv.ronda + 1);
      const quedan = (this.db.prepare("select count(*) n from subpregunta where estado = 'abierta'").get() as any).n;
      this.db.prepare("insert into director (llamada, ronda, salida_json, creada) values ('revisar_huecos', ?, ?, ?)").run(inv.ronda, JSON.stringify(r), ahora());
      const max = RONDAS_MAX[inv.profundidad as keyof typeof RONDAS_MAX];
      const otra = quedan > 0 && inv.ronda < max;
      if (otra) this.db.prepare("update investigacion set ronda = ronda + 1").run();
      else this.db.prepare("update subpregunta set estado = 'sin_respuesta' where estado = 'abierta'").run();
      this.db.exec("commit");
      this.transicion(otra ? "BUSQUEDA" : "REDACCION");
      return { siguiente: otra ? "BUSQUEDA" : "REDACCION", ronda: inv.ronda + (otra ? 1 : 0), abiertas: quedan };
    } catch (e) { this.db.exec("rollback"); throw e; }
  }

  /** Heurística determinista: una frase con cifras es un hecho y debe llevar cita [A#]. */
  static frasesSinCita(markdown: string): string[] {
    return markdown.split("\n")
      .filter((l) => !/^\s*(#|\|)/.test(l)) // títulos y tablas
      .flatMap((l) => l.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/))
      .map((s) => s.replace(/^\s*([-*]|\d+[.)])\s*/, "").replace(/^\*\*\d+[.)]\*\*\s*/, "").trim()) // numeración de listas ("1.", "1)", "1.organizar") no es una cifra
      .filter((s) => s.length > 12 && !s.endsWith(":"))
      .filter((s) => /\d/.test(s.replace(/\b[QAS]\d+\b/g, "").replace(/\[A\d+\]/g, "").replace(/\b(19|20)\d{2}\b/g, "")) && !/\[A\d+\]/.test(s));
  }

  /** Último recurso (revisión final): elimina las frases con cifras sin cita, conservando el resto del texto. */
  static quitarFrasesSinCita(markdown: string): { markdown: string; quitadas: string[] } {
    const malas = Evidencia.frasesSinCita(markdown);
    let md = markdown;
    for (const f of malas) md = md.split(f).join("");
    md = md.split("\n").map((l) => l.replace(/^(\s*(?:[-*]|\d+\.)?\s*)\s+/, "$1").replace(/\s+$/, "")).filter((l) => !/^\s*([-*]|\d+\.)\s*$/.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ");
    return { markdown: md, quitadas: malas };
  }

  /** El redactor cita afirmaciones [A#]; al exportar se resuelven a fuentes [S#]. */
  guardarInforme(markdown: string) {
    const citas = [...markdown.matchAll(/\[A(\d+)\]/g)].map((m) => Number(m[1]));
    if (citas.length === 0) throw new Error("el informe no cita ninguna afirmación [A#]");
    const sinCita = Evidencia.frasesSinCita(markdown);
    if (sinCita.length) throw new Error(`RECHAZADO: ${sinCita.length} frase(s) con cifras sin cita [A#]. Cítalas o quítalas: ${sinCita.slice(0, 5).map((s) => `«${s.slice(0, 120)}»`).join(" · ")}`);
    const faltan = [...new Set(citas)].filter((id) => !this.db.prepare("select 1 from afirmacion where id = ?").get(id));
    if (faltan.length) throw new Error(`cita afirmaciones inexistentes: ${faltan.map((x) => "A" + x).join(", ")}`);
    const v = Number(this.db.prepare("insert into informe (markdown, estado, creada) values (?, 'borrador', ?)").run(markdown, ahora()).lastInsertRowid);
    this.transicion("VERIFICACION");
    return { version: v, citas: citas.length, afirmaciones_distintas: new Set(citas).size };
  }

  informeActual() {
    return this.db.prepare("select * from informe order by version desc limit 1").get() as any;
  }

  guardarVerificacion(items: { afirmacion_id: number; veredicto: string; nota?: string }[]) {
    const inf = this.informeActual();
    if (!inf) throw new Error("no hay informe");
    const citadas = new Set([...inf.markdown.matchAll(/\[A(\d+)\]/g)].map((m: RegExpMatchArray) => Number(m[1])));
    for (const it of items) {
      if (!["respalda", "parcial", "no_respalda"].includes(it.veredicto)) throw new Error(`veredicto inválido: ${it.veredicto}`);
      this.db.prepare("insert or replace into verificacion values (?,?,?,?)").run(inf.version, it.afirmacion_id, it.veredicto, it.nota ?? null);
    }
    const hechas = new Set((this.db.prepare("select afirmacion_id from verificacion where informe_version = ?").all(inf.version) as any[]).map((r) => r.afirmacion_id));
    const faltan = [...citadas].filter((c) => !hechas.has(c));
    const resumen = this.db.prepare("select veredicto, count(*) n from verificacion where informe_version = ? group by veredicto").all(inf.version);
    return { version: inf.version, faltan_por_verificar: faltan.map((x) => "A" + x), resumen };
  }

  guardarFinal(final: unknown, markdownFinal: string) {
    const f = validar("final", final);
    const sinCita = Evidencia.frasesSinCita(markdownFinal);
    if (sinCita.length) throw new Error(`RECHAZADO: ${sinCita.length} frase(s) con cifras sin cita [A#]: ${sinCita.slice(0, 5).map((s) => `«${s.slice(0, 120)}»`).join(" · ")}`);
    const inv = this.inv();
    this.db.prepare("insert into director (llamada, ronda, salida_json, creada) values ('revisar_final', ?, ?, ?)").run(inv.ronda, JSON.stringify(f), ahora());
    const r = this.guardarInformeFinal(markdownFinal);
    this.transicion("ENTREGADA");
    return r;
  }

  private guardarInformeFinal(markdown: string) {
    const ids = [...new Set([...markdown.matchAll(/\[A(\d+)\]/g)].map((m) => Number(m[1])))];
    const fuenteDe = new Map<number, number>();
    for (const id of ids) {
      const r = this.db.prepare("select fuente_id from afirmacion where id = ?").get(id) as any;
      if (!r) throw new Error(`cita afirmación inexistente: A${id}`);
      fuenteDe.set(id, r.fuente_id);
    }
    const md = markdown.replace(/\[A(\d+)\]/g, (_, id) => `[S${fuenteDe.get(Number(id))}]`).replace(/(\[S\d+\])(\s*\1)+/g, "$1");
    const fuentes = [...new Set(fuenteDe.values())].sort((a, b) => a - b)
      .map((id) => this.db.prepare("select id, titulo, url from fuente where id = ?").get(id) as any)
      .map((f) => `- [S${f.id}] ${f.titulo} — ${f.url}`).join("\n");
    const completo = `${md.trim()}\n\n## Fuentes\n\n${fuentes}\n`;
    const v = Number(this.db.prepare("insert into informe (markdown, estado, creada) values (?, 'final', ?)").run(completo, ahora()).lastInsertRowid);
    return { version: v, markdown: completo };
  }
}
