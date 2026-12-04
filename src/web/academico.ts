// Validación académica (criterio del usuario, 2026-12-04): "busco que sean de origen académico genuino,
// validados por la comunidad académica mundial (ACM, IEEE, Springer…)". Detección determinista, sin modelo:
// editorial o congreso reconocido, DOI y etiquetas citation_* (las mismas que indexa Google Scholar).

export type NivelAcademico = "revisado_por_pares" | "preprint" | "institucional" | null;

/** Editoriales, revistas y congresos con revisión por pares reconocidos a nivel mundial. */
const PARES: [RegExp, string][] = [
  // Referentes nombrados por el usuario: "IAS, ACM, Springer…". IAS = Institute for Advanced Study (Princeton).
  [/(^|\.)ias\.edu$/, "Institute for Advanced Study (IAS)"],
  [/(^|\.)acm\.org$/, "ACM"], [/(^|\.)ieee\.org$/, "IEEE"], [/(^|\.)computer\.org$/, "IEEE Computer Society"],
  [/(^|\.)springer\.com$|(^|\.)springeropen\.com$/, "Springer"], [/(^|\.)nature\.com$/, "Nature (Springer Nature)"],
  [/(^|\.)sciencedirect\.com$|(^|\.)elsevier\.com$|(^|\.)cell\.com$|(^|\.)thelancet\.com$/, "Elsevier"],
  [/(^|\.)wiley\.com$/, "Wiley"], [/(^|\.)tandfonline\.com$/, "Taylor & Francis"], [/(^|\.)sagepub\.com$/, "SAGE"],
  [/(^|\.)science\.org$/, "Science (AAAS)"], [/(^|\.)pnas\.org$/, "PNAS"], [/(^|\.)jstor\.org$/, "JSTOR"],
  [/(^|\.)cambridge\.org$/, "Cambridge University Press"], [/(^|\.)oup\.com$/, "Oxford University Press"],
  [/(^|\.)annualreviews\.org$/, "Annual Reviews"], [/(^|\.)plos\.org$/, "PLOS"], [/(^|\.)bmj\.com$/, "BMJ"],
  [/(^|\.)nejm\.org$/, "NEJM"], [/(^|\.)jamanetwork\.com$/, "JAMA"], [/(^|\.)aeaweb\.org$/, "American Economic Association"],
  [/(^|\.)apa\.org$/, "APA"], [/(^|\.)ams\.org$/, "AMS"], [/(^|\.)siam\.org$/, "SIAM"], [/(^|\.)usenix\.org$/, "USENIX"],
  [/(^|\.)aclanthology\.org$/, "ACL Anthology"], [/(^|\.)neurips\.cc$/, "NeurIPS"], [/(^|\.)proceedings\.mlr\.press$/, "PMLR"],
  [/(^|\.)aaai\.org$/, "AAAI"], [/(^|\.)ijcai\.org$/, "IJCAI"], [/(^|\.)openreview\.net$/, "OpenReview"],
  [/(^|\.)iop\.org$/, "IOP Publishing"], [/(^|\.)aps\.org$/, "American Physical Society"], [/(^|\.)acs\.org$/, "ACS"],
  [/(^|\.)rsc\.org$/, "Royal Society of Chemistry"], [/(^|\.)royalsocietypublishing\.org$/, "Royal Society"],
  [/(^|\.)frontiersin\.org$/, "Frontiers"], [/(^|\.)mdpi\.com$/, "MDPI"], [/(^|\.)emerald\.com$/, "Emerald"],
  [/(^|\.)degruyter\.com$/, "De Gruyter"], [/(^|\.)scielo\.(org|br|org\.pe|cl)$/, "SciELO"], [/(^|\.)redalyc\.org$/, "Redalyc"],
  [/(^|\.)pubmed\.ncbi\.nlm\.nih\.gov$|(^|\.)ncbi\.nlm\.nih\.gov$/, "PubMed / NIH"],
];
/** Repositorios de preprints y working papers: académicos, pero sin revisión por pares completa. */
const PREPRINT: [RegExp, string][] = [
  [/(^|\.)arxiv\.org$/, "arXiv"], [/(^|\.)ssrn\.com$/, "SSRN"], [/(^|\.)nber\.org$/, "NBER"], [/(^|\.)biorxiv\.org$/, "bioRxiv"],
  [/(^|\.)medrxiv\.org$/, "medRxiv"], [/(^|\.)osf\.io$/, "OSF Preprints"], [/(^|\.)repec\.org$|(^|\.)ideas\.repec\.org$/, "RePEc"],
  [/(^|\.)researchsquare\.com$/, "Research Square"],
];
const INSTITUCIONAL = /(^|\.)(edu|ac\.[a-z]{2}|edu\.[a-z]{2})$|(^|\.)(pucp|unmsm|uni|up|ulima|uarm|usil|upc|utec)\.edu\.pe$/;

export const DOI = /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/;

export interface SenalesAcademicas { nivel: NivelAcademico; editorial: string | null; doi: string | null; revista: string | null }

/** Clasifica por dominio y metadatos de la página (citation_doi, citation_journal_title, DOI en el texto). */
export function nivelAcademico(url: string, meta: { doi?: string | null; revista?: string | null; citation?: boolean } = {}, texto = ""): SenalesAcademicas {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch {}
  const doi = meta.doi ?? DOI.exec(texto.slice(0, 20000))?.[0]?.replace(/[.,;)]+$/, "") ?? null;
  const revista = meta.revista ?? null;
  for (const [re, nombre] of PARES) if (re.test(host)) return { nivel: "revisado_por_pares", editorial: nombre, doi, revista };
  for (const [re, nombre] of PREPRINT) if (re.test(host)) return { nivel: "preprint", editorial: nombre, doi, revista };
  // Revista con DOI y metadatos de Google Scholar en un dominio no listado (p. ej. revista universitaria).
  if (meta.citation && revista && doi) return { nivel: "revisado_por_pares", editorial: revista, doi, revista };
  if (INSTITUCIONAL.test(host)) return { nivel: "institucional", editorial: host, doi, revista };
  return { nivel: null, editorial: null, doi, revista };
}

/** Autoridad mínima (1–5) que garantiza la validación académica, para ordenar qué se descarga primero. */
export const autoridadAcademica = (n: NivelAcademico) => (n === "revisado_por_pares" ? 5 : n === "preprint" || n === "institucional" ? 4 : 0);

// ---------------------------------------------------------------------------------------------------------
// Fuentes oficiales con EXCEPCIÓN a la regla del título legible (calibración 2, decisión del usuario 2026-12-04):
// "SPIJ: Sistema Peruano de Información Jurídica… recurso del Estado peruano… En temas de derecho ahí es el
// lugar donde habita todo tipo de norma peruana." Sus PDF suelen titularse con el nombre del archivo.
export interface SenalOficial { fuente: string; excepcionForma: boolean; descripcion: string }
const OFICIALES: [RegExp, SenalOficial][] = [
  [/(^|\.)spij(web)?\.minjus\.gob\.pe$/, { fuente: "SPIJ — Sistema Peruano de Información Jurídica (MINJUS)", excepcionForma: true,
    descripcion: "Repositorio oficial del Estado peruano con todo tipo de norma peruana (sistematización y difusión de las normas)" }],
];
export function senalOficial(url: string): SenalOficial | null {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
  for (const [re, s] of OFICIALES) if (re.test(host)) return s;
  return null;
}
