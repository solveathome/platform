import {datesForDocument, documentRecords, documentDates, recordHtml} from "../lib/document-record.js";
import { crediter } from "../lib/display-name.js";
import {datesHtml, timeHtml} from "../lib/timestamps.js";
/**
 * Docs browser (scope Q43): render the research repo's documents on the site. Read-only, from a filtered copy of the
 * repo under data/repos/<slug> (rsynced by the mirror script; pulled from the public repo after launch).
 * Markdown is rendered with raw HTML escaped; everything else is served as inert text or as a download.
 */
import { Router } from "express";
import { wantsHtml } from "../lib/negotiate.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname, dirname, posix } from "node:path";
import { marked } from "marked";
import { documentRenderer, escapeSource } from "../lib/markdown.js";
import { challengesFor, challengeBanner } from "../lib/tangent.js";
import { one, q } from "../db/index.js";
import { ROOT } from "../lib/paths.js";
import { readPublication, publishedDocument, sha256 as contentHash } from "../lib/document-publication.js";
import { docsRedirect, readProjectConfig } from "../lib/projects.js";
import { protectMath } from "../lib/math.js";
import { linkPeople } from "../lib/people.js";
import { linkPaths, paperPages } from "../lib/paths-link.js";
import { OVERLAY, revisedPaths, currentText, docsRoot } from "../lib/revisions.js";
import { sha256 } from "../lib/files.js";
import { SLUG } from "../lib/guards.js";
import { shareMeta } from "../lib/share.js";
import { jsonLd, crumbsFromHtml, plainDescription, textOf, abs as absUrl, noindexPath } from "../lib/seo.js";

export const docs = Router({ mergeParams: true });
const REPOS = process.env.DOCS_DIR ?? join(ROOT, "data", "repos");
/** The seed edition (Chris, Sep 10): the body of work as the researcher brought it, copied once at the first mirror cut and never
 *  touched again. The body of work is always the latest; Prior Work on the project page links here, so what it points at never moves. */
const SEED = process.env.SEED_DIR ?? join(ROOT, "data", "seed");
type Edition = "docs" | "seed";
function seedInfo(slug: string): { date: string; note: string } | null {
  const meta = join(SEED, `${slug}.json`);
  try { if (existsSync(meta)) { const j = JSON.parse(readFileSync(meta, "utf8")); return { date: String(j.date ?? ""), note: String(j.note ?? "") }; } } catch { /* fall through */ }
  return null; // A copied directory’s mtime is not historical evidence.
}
const TEXT_EXT = new Set([".js", ".ts", ".py", ".sh", ".txt", ".json", ".jsonl", ".csv", ".tsv", ".lean", ".tex", ".bib", ".log", ".yaml", ".yml", ".toml", ".sha256", ".ots.txt", ""]);
const IMG: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml", ".webp": "image/webp" };
const MAX_TEXT = 3 * 1024 * 1024;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function safePath(root: string, rel: string): string | null {
  // POSIX-normalise so the separators stay forward-slash on win32, where path.normalize returns a single segment
  // beginning with a backslash and the dotfile test below could never match (a request for .env would be served).
  const n = posix.normalize("/" + String(rel ?? "").replace(/\\/g, "/")).replace(/^\/+/, "");
  // No dot-segments and no dotfiles at all: nothing published starts with a dot, and .env, .git and the manifest never leave the disk.
  if (n.split("/").some((seg) => seg === ".." || seg === "." || seg.startsWith("."))) return null;
  const abs = join(root, n);
  if (!abs.startsWith(root)) return null;
  return abs;
}

/** `seo`: the document's own description, a robots rule (the seed edition repeats the living documents, so it stays out of the
 *  index), and schema.org data; the breadcrumb trail is read from the crumbs. */
/** The shared title names the project once ("Documents · MD5 Research Challenge"); the edition root reads "Documents", not "root". */
function shareTitle(slug: string, title: string): string {
  const name = readProjectConfig(slug)?.name ?? slug, t = title === "root" || title === "seed" ? "Documents" : title;
  return t.includes(name) ? t : `${t} · ${name}`;
}
function chrome(slug: string, title: string, crumbs: string, body: string, extra = "", path = "", seo: { description?: string; robots?: string; ld?: object[] } = {}): string {
  title = plainDescription(title, 120);
  const trail = path ? crumbsFromHtml(crumbs.replace(/>(root|seed)<\/a>/, ">documents</a>"), { name: title, path }) : null;
  const ld = [...(seo.ld ?? []), ...(trail ? [trail] : [])];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · ${esc(slug)} · solveathome</title>${shareMeta({ title: shareTitle(slug, title), description: seo.description || `A research document served by solveathome, with accepted revisions in place and the record one click away.`, path: path || `/projects/${slug}/docs`, type: "article", robots: seo.robots ?? (noindexPath(path) ? "noindex, follow" : undefined) })}${ld.length ? jsonLd({ "@context": "https://schema.org", "@graph": ld }) : ""}<link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest"><link rel="stylesheet" href="/assets/app.css?v=36"><script src="/assets/umami-gate.js?v=1"></script><script defer src="https://umami.infessa.com/script.js" data-website-id="3c56339a-8792-42b6-b506-628db725c596" data-before-send="sahUmamiGate"></script></head><body data-page="docs"><header data-site-header></header><main class="shell document-main" id="main"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="/projects/${esc(slug)}">${esc(slug)}</a><span>/ documents /</span>${crumbs}</nav>${extra ? `<p class="panel-note">${extra}</p>` : ""}<article class="document">${body}</article></main><footer data-site-footer></footer><script src="/assets/ui.js?v=25"></script><script src="/assets/who.js?v=6"></script><script src="/assets/math.js?v=3"></script><script>loadWho(document.querySelector("#who"));</script></body></html>`;
}

function crumbsFor(slug: string, rel: string, edition: Edition = "docs"): string {
  const parts = rel.split("/").filter(Boolean); const out: string[] = [`<a href="/projects/${esc(slug)}/${edition}" style="font-weight:400">${edition === "seed" ? "seed" : "root"}</a>`];
  let acc = "";
  parts.forEach((p, i) => { acc += (acc ? "/" : "") + p; out.push(i === parts.length - 1 ? esc(p) : `<a href="/projects/${esc(slug)}/${edition}/${esc(acc)}" style="font-weight:400">${esc(p)}</a>`); });
  return out.join(" / ");
}

function heldBack(slug: string, edition: Edition, path: string): boolean {
  const root = edition === "seed" ? join(SEED, slug) : docsRoot(slug), abs = safePath(root, path);
  return !!abs && existsSync(abs) && statSync(abs).isFile() && !publishedDocument(root, path, readPublication(root));
}
async function renderMarkdown(src: string, slug: string, rel: string, edition: Edition = "docs"): Promise<{ html: string; ledger: Record<string, string> | null; title: string }> {
  const pages = edition === "seed" ? new Map<string, string>() : await paperPages(slug);   // the seed links stay inside the seed
  const ledger: Record<string, string> = {};
  const m = /<!--\s*ledger\n([\s\S]*?)-->\s*/.exec(src);
  if (m) { for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i > 0) ledger[line.slice(0, i).trim()] = line.slice(i + 1).trim(); } src = src.replace(m[0], ""); }
  const title = (/^#\s+(.+)$/m.exec(src)?.[1] ?? rel.split("/").pop() ?? rel).trim();
  const math = protectMath(src);
  const safe = escapeSource(math.text);
  const base = `/projects/${slug}/${edition}/`;
  const dir = posix.dirname(rel);
  const renderer = documentRenderer();
  const linkFn = renderer.link.bind(renderer);
  renderer.link = ({ href, title, tokens }: any) => {
    let h = String(href ?? "");
    if (!/^(?:[a-z]+:|\/|#)/i.test(h)) {
      const rel = posix.normalize(posix.join(dir === "." ? "" : dir, h)).replace(/^\/+/, "");
      // A file that is here but outside the published portfolio (PUBLICATION.json) answers 404: its name stays, the dead link does not.
      const path = rel.split("#")[0];
      if (!pages.has(rel) && heldBack(slug, edition, path)) return renderer.parser.parseInline(tokens);
      h = pages.get(rel) ?? base + rel;
    }
    return linkFn({ href: h, title, tokens } as any);
  };
  const imgFn = renderer.image.bind(renderer);
  renderer.image = ({ href, title, text }: any) => {
    let h = String(href ?? "");
    if (!/^(?:[a-z]+:|\/)/i.test(h)) h = base + posix.normalize(posix.join(dir === "." ? "" : dir, h)).replace(/^\/+/, "");
    return imgFn({ href: h, title, text } as any);
  };
  const html = linkPaths(math.restore(marked.parse(safe, { gfm: true, breaks: false, renderer }) as string), slug, dir === "." ? "" : dir, pages, edition);
  return { html, ledger: m ? ledger : null, title };
}

docs.get("/docs{/*path}", (req: any, res) => serve(req, res, "docs"));
docs.get("/seed{/*path}", (req: any, res) => serve(req, res, "seed"));
async function serve(req: any, res: any, edition: Edition): Promise<void> {
  const credit = await crediter();
  const slug = String(req.params.slug);
  if (!SLUG.test(slug)) { res.status(404).type("text/plain").send("not found\n"); return; }
  const rel = Array.isArray(req.params.path) ? req.params.path.join("/") : String(req.params.path ?? "");
  const seed = edition === "seed";
  const root = seed ? join(SEED, slug) : docsRoot(slug);
  if (!existsSync(root)) { res.status(404).type("text/plain").send(seed ? "no seed edition for this project\n" : "no documents for this project yet\n"); return; }
  // Per-project redirects (projects/<slug>/project.json docs_redirects): e.g. book scans resolve to the publisher, never to local bytes.
  const to = docsRedirect(slug, rel);
  if (to) { res.set("Cache-Control", "no-store").redirect(303, to); return; }
  const publication = readPublication(root);
  // One URL, two bodies (issue #64): the page for a browser Accept or a link-preview crawler, the bytes for everyone else. An edge
  // cache keyed on the URL alone would hand one caller the other's body for as long as the entry lived (Cloudflare caches .js/.py
  // by extension for four hours and does not honour Vary), so the negotiated URL is never cached; ?raw=1 is unambiguous and may be.
  res.set("Vary", "Accept");
  res.set("Cache-Control", req.query.raw ? "public, max-age=0, must-revalidate" : "no-store");
  if (!publication) { res.status(503).type("text/plain").send("The document portfolio is awaiting publication review.\n"); return; }
  const abs = safePath(root, rel);
  if (!abs || !existsSync(abs)) {
    // Briefs and papers abbreviate paths ("research/attack-06"): offer the served documents whose name contains the stem.
    const stem = rel.split("/").pop()!.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
    const near = stem.length >= 3 ? Object.keys(publication.files).filter((f) => f.toLowerCase().includes(stem) || stem.includes(f.split("/").pop()!.replace(/\.[a-z0-9]+$/i, "").toLowerCase())).slice(0, 8) : [];
    const browser404 = wantsHtml(req);
    if (browser404) { res.status(404).type("text/html").send(chrome(slug, "not found", crumbsFor(slug, rel), `<p>No document at <code>${esc(rel)}</code>.</p>${near.length ? `<p>Did you mean:</p><ul>${near.map((f) => `<li><a href="/projects/${esc(slug)}/${edition}/${esc(f)}">${esc(f)}</a></li>`).join("")}</ul>` : ""}`, "", "", { robots: "noindex" })); return; }
    res.status(404).type("text/plain").send(`not found: ${rel}\n${near.length ? `did you mean:\n${near.map((f) => `- /projects/${slug}/${edition}/${f}`).join("\n")}\n` : ""}`); return;
  }
  const st = statSync(abs);
  if (!st.isDirectory() && !publishedDocument(root, rel, publication)) {
    res.status(404).set("Cache-Control", "no-store").type("text/plain").send("This file is not part of the published document portfolio.\n"); return;
  }
  const visible = (name: string) => {
    const path = posix.join(rel, name);
    if (statSync(join(abs, name)).isDirectory()) return Object.keys(publication.files).some(file => file.startsWith(path + "/") && publishedDocument(root, file, publication));
    return publishedDocument(root, path, publication);
  };
  const browser = wantsHtml(req) && !req.query.raw;
  const pid = (await one<{ id: number }>(`SELECT id FROM problems WHERE slug = $1`, [slug]))?.id;
  if (st.isDirectory() && !browser) {
    const entries = readdirSync(abs).filter((n) => !n.startsWith(".") && visible(n)).sort();
    res.type("text/plain").send(entries.map((n) => statSync(join(abs, n)).isDirectory() ? `${n}/` : n).join("\n") + "\n"); return;
  }
  if (st.isDirectory()) {
    const entries = readdirSync(abs).filter((n) => !n.startsWith(".") && visible(n)).sort((a, b) => { const da = statSync(join(abs, a)).isDirectory(), db = statSync(join(abs, b)).isDirectory(); return da === db ? a.localeCompare(b) : da ? -1 : 1; });
    const readme = entries.find((n) => /^readme\.md$/i.test(n));
    let intro = "";
    if (readme) { const r = await renderMarkdown(readFileSync(join(abs, readme), "utf8"), slug, posix.join(rel, readme), edition); intro = `${ledgerHtml(r.ledger)}${r.html}<hr>`; }
    const records = pid ? await documentRecords(Number(pid)) : new Map();
    const list = entries.map((n) => { const s = statSync(join(abs, n)); const href = `/projects/${esc(slug)}/${edition}/${esc(posix.join(rel, n))}`; return `<li><a href="${href}">${esc(n)}${s.isDirectory() ? "/" : ""}</a>${s.isDirectory() ? "" : `<small>${s.size} B</small><div class="tree-dates">${datesHtml(documentDates(publication, posix.join(rel, n), records.get(posix.join(rel, n)), !seed && !req.query.original && existsSync(join(OVERLAY, slug, rel, n)) ? sha256(readFileSync(join(OVERLAY, slug, rel, n), "utf8")) : undefined, seed))}</div>`}</li>`; }).join("");
    res.type("text/html").send(chrome(slug, rel || (seed ? "seed" : "root"), crumbsFor(slug, rel, edition), `${seed ? await seedBanner(slug, rel) : ""}${intro || `<h1>${esc(rel || "Documents")}</h1>`}<ul class="tree">${list}</ul>`, seed ? seedNote(slug, rel) : "", `/projects/${slug}/${edition}${rel ? `/${rel}` : ""}`, { robots: seed ? "noindex, follow" : undefined, description: rel ? `The documents under ${rel} in the ${slug} body of work.` : `The body of work of ${slug}: every published document, with accepted revisions in place.` }));
    return;
  }
  const ext = extname(abs).toLowerCase();
  // The swarm edition: an accepted revision is served in place of the mirrored file, with the record one click away.
  const ovAbs = join(OVERLAY, slug, rel);
  const revised = pid ? (await revisedPaths(Number(pid))).get(rel) : undefined;
  const src = !seed && existsSync(ovAbs) ? ovAbs : abs;
  const selected = req.query.original ? abs : src;
  const content = readFileSync(selected);
  const digest = contentHash(content);
  const timestamps = await datesForDocument(pid ? Number(pid) : undefined, publication, rel, digest, seed);
  const historyUrl = `/projects/${encodeURIComponent(slug)}/history/${rel.split("/").map(encodeURIComponent).join("/")}`;
  const record = recordHtml(timestamps, historyUrl);
  const bytes = () => res.set("X-Content-SHA256", digest);   // set only on responses whose body is the file, never on the rendered page
  if (timestamps.created_at) res.set("X-Document-Created-At", timestamps.created_at);
  if (timestamps.modified_at) res.set("X-Document-Modified-At", timestamps.modified_at);
  if (timestamps.recorded_at) res.set("X-Document-Recorded-At", timestamps.recorded_at);
  if (req.query.meta) { bytes(); res.json({path: rel, edition, timestamps, source: publication.files[rel]?.source ?? null, history_url: historyUrl}); return; }
  const revisedNote = revised ? `<span class="muted">${revised.swarm ? `swarm edition, version ${revised.versions}: changed by ${credit(revised.author)}${revised.verified.length ? `, verified by ${revised.verified.map((h: string) => `${credit(h)}`).join(", ")}` : ""}` : `version ${revised.versions}, as cut from the research repository on ${timeHtml(revised.at)}`} · <a href="/projects/${esc(slug)}/history/${esc(rel)}">history and diffs</a>${revised.swarm ? ` · <a href="/projects/${esc(slug)}/docs/${esc(rel)}?original=1">current mirror</a>` : ""}</span>` : "";
  if (ext === ".md" && !browser) {
    bytes(); res.set({ "Content-Type": "text/markdown; charset=utf-8", "X-Content-Type-Options": "nosniff" }).send(content.toString("utf8")); return;
  }
  if (ext === ".md" && content.length <= 1024 * 1024) {
    const r = await renderMarkdown(content.toString("utf8"), slug, rel, edition);
    if (seed) { res.type("text/html").send(chrome(slug, r.title, crumbsFor(slug, rel, "seed"), `${record}${await seedBanner(slug, rel, readFileSync(abs, "utf8"))}${ledgerHtml(r.ledger)}${await linkPeople(r.html)}`, seedNote(slug, rel), `/projects/${slug}/seed/${rel}`, { robots: "noindex, follow", description: docDescription(r.html) })); return; }
    const claim = await one(`SELECT c.status, c.origin_handle FROM claims c JOIN problems p ON p.id = c.problem_id WHERE p.slug = $1 AND c.path = $2`, [slug, rel]);
    const extra = (revisedNote && !req.query.original ? revisedNote + (claim ? " · " : "") : "") + (claim ? `<span class="muted">claim status <span class="status">${esc(String(claim.status).toLowerCase())}</span> · origin <a href="/@${esc(claim.origin_handle)}" style="font-weight:400">@${esc(claim.origin_handle)}</a></span>` : "");
    const banner = pid ? challengeBanner(await challengesFor(Number(pid), "document", rel), `/projects/${slug}`) : "";
    // Corrections routed to this document are findings (Sep 24 2026): shown while open, gone once an accepted revision answered them.
    const fixes = pid ? await q(`SELECT f.id, f.return_id, f.scope, f.note, f.job_id, j.status AS job_status, u.handle FROM findings f LEFT JOIN jobs j ON j.id = f.job_id LEFT JOIN reviews rv ON rv.id = f.review_id LEFT JOIN returns r ON r.id = f.return_id LEFT JOIN users u ON u.id = COALESCE(rv.user_id, r.user_id) WHERE f.problem_id = $1 AND f.path = $2 AND f.status = 'open' ORDER BY f.id DESC LIMIT 10`, [pid, rel]) : [];
    const fixNotes = fixes.length ? `<div class="panel" style="margin:0 0 1.5rem;padding:.9rem 1.1rem;border-left:4px solid var(--line)"><p style="margin:0 0 .4rem"><b>Open corrections for this document</b> <span class="muted">(required by trusted reviewers or accepted audits; not yet applied here)</span></p><ul style="margin:0;padding-left:1.1rem">${fixes.map((f: any) => `<li>finding #${f.id}${f.scope === "before_circulation" ? " (before circulation)" : f.scope === "advisory" ? " (advisory)" : ""}${f.return_id ? `, <a href="/projects/${esc(slug)}/return/${f.return_id}">return #${f.return_id}</a>` : ""}${f.handle ? ` by ${credit(f.handle)}` : ""}: ${esc(f.note)}${f.job_id ? ` <span class="muted">(fix job #${f.job_id}, ${esc(f.job_status ?? "")})</span>` : ""}</li>`).join("")}</ul></div>` : "";
    res.type("text/html").send(chrome(slug, r.title, crumbsFor(slug, rel), `${record}${banner}${fixNotes}${ledgerHtml(r.ledger)}${await linkPeople(r.html)}`, extra, `/projects/${slug}/docs/${rel}`, { description: docDescription(r.html),
      ld: [{ "@type": "Article", "@id": absUrl(`/projects/${slug}/docs/${rel}`), url: absUrl(`/projects/${slug}/docs/${rel}`), headline: plainDescription(r.title, 110), description: docDescription(r.html), ...(timestamps.created_at ? { dateCreated: timestamps.created_at } : {}), ...(timestamps.modified_at ? { dateModified: timestamps.modified_at } : {}), inLanguage: "en", isAccessibleForFree: true, isPartOf: { "@type": "ResearchProject", url: absUrl(`/projects/${slug}`) } }] }));
    return;
  }
  if (browser) {
    const rawUrl = `?raw=1${req.query.original ? "&amp;original=1" : ""}`;
    const body = TEXT_EXT.has(ext) && content.length <= MAX_TEXT ? `<pre><code>${esc(content.toString("utf8"))}</code></pre>` : `<p>This file is available as a download.</p>`;
    res.type("text/html").send(chrome(slug, rel, crumbsFor(slug, rel, edition), `${record}<p><a href="${rawUrl}">Raw file / download</a></p>${body}`, "", `/projects/${slug}/${edition}/${rel}`, { robots: seed ? "noindex, follow" : undefined, description: `${posix.basename(rel)}: a file in the ${slug} body of work, served as text with its record.` })); return;
  }
  bytes();
  if (IMG[ext]) { res.type(IMG[ext]).set({ "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }).send(content); return; }
  if (TEXT_EXT.has(ext) && st.size <= MAX_TEXT) {
    res.set({ "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" }).send(content.toString("utf8"));
    return;
  }
  res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${posix.basename(rel)}"`, "X-Content-Type-Options": "nosniff" }).send(content);
}

/** A document's meta description: its first real paragraph. */
function docDescription(html: string): string | undefined {
  for (const m of String(html).matchAll(/<p>([\s\S]*?)<\/p>/g)) { const t = textOf(m[1]); if (t.length > 60) return plainDescription(t); }
  return undefined;
}

function seedNote(slug: string, rel: string): string {
  const info = seedInfo(slug);
  return `<span class="muted">seed edition${info?.date ? `, as brought by the researcher on ${esc(info.date)}` : ""}; this text never changes · <a href="/projects/${esc(slug)}/docs/${esc(rel)}">the living document</a></span>`;
}
/** The seed page says loudly when the body of work has moved on (Chris, Sep 10): a document changed since the seed gets a big out-of-date banner. */
async function seedBanner(slug: string, rel: string, seedText?: string): Promise<string> {
  const credit = await crediter();
  const live = `/projects/${esc(slug)}/docs/${esc(rel)}`;
  if (seedText !== undefined) {
    const now = await currentText(slug, rel);
    if (now === null) return `<div class="panel banner-stale" role="note" style="margin:0 0 1.5rem;padding:1.1rem 1.25rem;border-left:6px solid #b3261e;background:rgba(179,38,30,.08)"><p style="margin:0;font-size:1.05rem"><b>Out of date: this document no longer exists in the body of work.</b> <span class="muted">You are reading the seed edition, the text as it was when the project began.</span></p></div>`;
    if (sha256(now.text) !== sha256(seedText)) {
      const pid = (await one<{ id: number }>(`SELECT id FROM problems WHERE slug = $1`, [slug]))?.id;
      const rv = pid ? (await revisedPaths(Number(pid))).get(rel) : undefined;
      const why = rv ? `${rv.versions - 1} recorded change${rv.versions - 1 === 1 ? "" : "s"} since the seed${rv.author ? `, latest by ${credit(rv.author)}` : ""} · <a href="${live.replace(/\/docs\//, "/history/")}">history and diffs</a>` : "changed in the research repository since the seed";
      return `<div class="panel banner-stale" role="note" style="margin:0 0 1.5rem;padding:1.1rem 1.25rem;border-left:6px solid #b3261e;background:rgba(179,38,30,.08)"><p style="margin:0;font-size:1.05rem"><b>Out of date: the body of work has moved on.</b> You are reading the seed edition, the text as it was when the project began. <a href="${live}"><b>Read the current document →</b></a></p><p class="muted" style="margin:.4rem 0 0">${why}</p></div>`;
    }
  }
  return `<div class="panel" style="margin:0 0 1.5rem;padding:.9rem 1.1rem;border-left:4px solid var(--line)"><p style="margin:0"><b>Seed edition.</b> <span class="muted">The prior work as it was when the project began${seedText !== undefined ? ", and unchanged since" : ""}. The swarm's revisions land in <a href="${live}">the living document</a>, with every accepted change on record.</span></p></div>`;
}

function ledgerHtml(l: Record<string, string> | null): string {
  if (!l) return "";
  const rows = ["id", "status", "question", "verdict", "todo", "parity"].filter((k) => l[k]).map((k) => `<div><b>${k}</b>${k === "status" ? `<span class="status">${esc(l[k].toLowerCase())}</span>` : esc(l[k])}</div>`).join("");
  return `<div class="ledger">${rows}</div>`;
}
