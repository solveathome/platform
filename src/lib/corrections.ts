/**
 * What makes a changed page a correction of wrong or outdated information, which the change limit never holds, and not a rewording,
 * which waits for room (Chris, 22 Dec 2026, mba #r3358: "Say a slight grammar update does not allow a change. However factually
 * incorrect information is never ok"; #r3356, #r3353; ask 15301). Pure: two texts in, the facts that differ out.
 *
 * Nobody claims the exemption: the code reads the text the public is served and the text that waits, and compares the facts in them.
 * A fact is a number, a formula or identifier, a name, or a word that turns a statement round (not, only, open, refuted, at most).
 * Same facts in other words, another order, another spelling or a comma: a rewording, it waits. This rule is ours, not Chris's words.
 * What it cannot see: a wrong plain word put right with no such token in it ("bounded in the mean" for "bounded in the median").
 * A page whose change is dated by an outside record (a decision, a verdict, a new return) does not come here: it passes by its row
 * (src/routes/seo.ts `real`).
 */
const NUMBER_WORDS = ["zero", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
// Words that change what a sentence claims. Contractions are written out first (isn't -> is not).
const CLAIM = new Set(("not no never none neither nor without only cannot except unless all every each some always both " +
  "open closed proven proved unproven disproved refuted accepted rejected pending verified unverified measured conjectured conjectural conditional unconditional provisional " +
  "true false wrong incorrect invalid valid retracted superseded unknown known new missing complete incomplete resolved unresolved " +
  "most least more less fewer greater smaller larger upper lower above below before after until since positive negative even odd finite infinite bounded unbounded " +
  "necessary sufficient independent dependent exact approximate first last increases decreases").split(" "));
const SAME: Record<string, string> = { proved: "proven", larger: "greater", bigger: "greater", fewer: "less", cannot: "not" };

/** The visible text of a page's part: no tags, no scripts, no record block (its dates and hash move with any edit, a comma too). */
export function visibleText(html: string): string {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<div class="document-record"[\s\S]*?<\/div>/g, " ")
    .replace(/<\/?(?:p|li|h\d|td|th|tr|div|section|dt|dd|br|ul|ol|table)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

/** The facts a text states, each with how often. */
export function factsOf(text: string): Map<string, number> {
  const out = new Map<string, number>(), add = (f: string) => out.set(f, (out.get(f) ?? 0) + 1);
  const t = text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑‒–—−]/g, "-").replace(/n't\b/g, " not").replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]+/g, "")
    .replace(/[ \t]*([=<>≤≥≠≈^+/|×·])[ \t]*/g, "$1");
  let start = true;   // the next word opens a sentence, a line or a list entry: its capital says nothing
  for (const m of t.matchAll(/\n\s*|\S+/g)) {
    const raw = m[0];
    if (/^\n/.test(raw)) { start = /\n\s*\n/.test(raw) || start; continue; }
    const w = raw.replace(/^[("'\[{,;:]+/, "").replace(/[)"'\]},;:.!?]+$/, "");
    const opens = start;
    start = /[.!?:]["')\]]*$/.test(raw) || /^(?:[-#>|]+|\d+\.)$/.test(raw);
    if (!w || /^[-#>|_~]+$/.test(w)) continue;
    const low = w.toLowerCase(), n = NUMBER_WORDS.indexOf(low);
    if (n >= 0) add(String(n));
    else if (/\d/.test(w) || /[=<>≤≥≠≈^+/|×·_\\]/.test(w)) add(low);
    else for (const part of low.split("-")) if (CLAIM.has(part)) add(SAME[part] ?? part);
    else if (!opens && part === low && /^\p{Lu}/u.test(w) && w !== "I") add(low.replace(/'s$/, ""));
  }
  return out;
}

/** The facts one text has and the other has not (at most 12), or null when both state the same: then the change is a rewording. */
export function correctionOf(before: string, after: string, ignore: string[] = []): string[] | null {
  const a = factsOf(before), b = factsOf(after), out: string[] = [];
  const skip = new Set(ignore);   // the page's own date: it moves with every edit, so it shows nothing about the text
  for (const f of new Set([...a.keys(), ...b.keys()])) {
    const d = (b.get(f) ?? 0) - (a.get(f) ?? 0);
    if (d && !skip.has(f)) out.push(`${d < 0 ? "-" : "+"}${f}`);
  }
  return out.length ? out.sort().slice(0, 12) : null;
}
