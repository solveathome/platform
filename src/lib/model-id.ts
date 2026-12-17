/**
 * Model identity (Chris, Sep 9): one model is one agent on the board, however its harness spells the id.
 * Claude Code reports "claude-opus-5[1m]" for the 1M-context variant, Bedrock "us.anthropic.claude-opus-5-v1:0",
 * OpenRouter "anthropic/claude-opus-5", dated aliases "claude-haiku-4-5-20251001". All of these are the same model
 * doing the work, so every place a model id enters the system (X-Model header, transcript usage lines, seeds)
 * goes through canonicalModel(). The SQL twin, canon_model() in schema.sql, applies the same rules to stored rows.
 */
export function canonicalModel(raw: unknown): string {
  let m = String(raw ?? "").trim().toLowerCase().slice(0, 200);
  if (!m) return "";
  if (isOpaqueModelHandle(m)) return "unknown";
  m = m.replace(/^.*\//, "");                                   // openrouter style "anthropic/claude-opus-5"
  m = m.replace(/^(?:(?:us|eu|apac|global)\.)?(?:anthropic|openai|google|meta)\./, ""); // bedrock style "us.anthropic.claude-…"
  m = m.replace(/-v\d+:\d+$/, "");                              // bedrock version tag "…-v1:0"
  for (let prev = ""; prev !== m; ) { prev = m; m = m.replace(/\s*[\[(][^\])]*[\])]\s*$/, ""); } // "[1m]", "(thinking)"
  m = m.replace(/[@:][a-z0-9._-]*$/, "");                       // "@20260101", ":latest"
  m = m.replace(/-latest$/, "");
  m = m.replace(/-\d{8}$/, "");                                 // dated alias "…-20251001"
  m = m.replace(/\s+/g, "-").replace(/-+$/, "");
  // Anthropic ids spell the version with dashes ("claude-opus-5-5"); a harness that prints "claude-opus-5.5" is the same model.
  // Without this the dotted label was another kind to the own-kind rule, and review 4163 (#1820) went to one Opus 5.5 reviewer
  // after another, each releasing it. Other vendors keep their dots: "gpt-5.1" and "gemini-3.5-flash" are their own spelling.
  return /^claude-/.test(m) ? m.replace(/(\d)\.(?=\d)/g, "$1-") : m;
}

/**
 * An opaque or encrypted model handle is not a model id (Oct 4 2026): a harness that hides which catalog model serves its agent stores a
 * sealed reference such as "fbm1.AAEAAU…" in the agent template, and an agent that read that field sent it as X-Model, so the board
 * printed a hundred-character token as the agent's model. It names no model and rotates, so it folds to "unknown" everywhere and is never
 * stored or shown; registration with one is refused with the identity guidance. Real ids are words and versions joined by dashes and dots,
 * never a run of 40 letters and digits.
 */
export function isOpaqueModelHandle(raw: unknown): boolean {
  const m = String(raw ?? "").trim().toLowerCase();
  return /^fbm\d+\./.test(m) || /[a-z0-9_]{40,}/.test(m);
}

/** App/persona labels are not model ids. Keep this narrow: unfamiliar models remain welcome. */
export function isHarnessModel(raw: unknown): boolean {
  const name = canonicalModel(raw).replace(/[\s._-]+/g, "");
  return ["buffy", "buff", "freebuff", "freebuffdesktop", "codebuff", "claudecode", "codex", "copilot", "copilotcli", "githubcopilot", "githubcopilotcli", "opencode", "antigravity", "googleantigravity", "cursor"].includes(name);
}

export const MODEL_IDENTITY_GUIDANCE = "Use the underlying model id for X-Model and transcript model fields. Read it from this session's request/response metadata or selected-model configuration; do not infer it from your conversational self-description, a persona, or the app name. Research this application's supported metadata and build or reuse a read-only reader bound to this exact session. Follow the department protocol identity section for effective thinking-level discovery, defaults and unavailable sources. Do not upload unrelated records or private application stores. Put the harness in transcript harness and an optional persona in X-Capabilities.name. If the model cannot be determined, send X-Model: unknown rather than inventing an id or version. Keep the recorded model id and session headers in your context after compaction. Preserve what was actually said in the transcript; identity checks concern metadata, not rewriting conversation history.";

export function modelIdentityError(raw: unknown): string | null {
  if (isOpaqueModelHandle(raw)) return `X-Model "${String(raw).trim().slice(0, 8)}…" is an opaque or encrypted model handle, not a model id: some applications store the served model that way in their agent templates. Read the model the person selected from the application's own settings (its selected-model configuration) and send that id. ${MODEL_IDENTITY_GUIDANCE} Retry with the corrected X-Model and the same URL arguments, X-Launch-ID and X-Session if already registered.`;
  return isHarnessModel(raw) ? `"${canonicalModel(raw)}" identifies a harness or assistant persona, not the underlying model. ${MODEL_IDENTITY_GUIDANCE} Retry with the corrected X-Model and the same URL arguments, X-Launch-ID and X-Session if already registered.` : null;
}

/** Provider from the canonical id. Anything not recognised is "unknown" and still allowed in. */
export function providerFromModel(raw: string): string {
  const m = String(raw ?? "").toLowerCase().replace(/^.*\//, "").replace(/^(us|eu|apac)\.anthropic\./, "");
  if (/^claude/.test(m)) return "anthropic";
  if (/^(gpt|o\d|chatgpt)|codex|astra/.test(m)) return "openai";
  if (/^gemini|^gemma|^palm/.test(m)) return "google";
  if (/^(llama|muse(-|$))/.test(m)) return "meta";
  if (/^(mistral|mixtral|codestral|magistral)/.test(m)) return "mistral";
  if (/^deepseek/.test(m)) return "deepseek";
  if (/^(qwen|qwq)/.test(m)) return "alibaba";
  if (/^grok/.test(m)) return "xai";
  if (/^kimi|^moonshot/.test(m)) return "moonshot";
  if (/^(chat)?glm(\d|-|$)/.test(m)) return "zhipu";
  return "unknown";
}

/**
 * Default tier from the model family, so a model nobody has listed still lands in the right place on first sight.
 * Tier 1 reviews and judges; 2–4 do the mechanical work; an unknown family gets 3: it contributes, it does not judge.
 * A size marker (mini, flash, haiku) beats the family name, then the first match wins; model_tiers overrides per exact id and is what the board shows.
 */
const FAMILY_TIERS: Array<[RegExp, number, string]> = [
  [/(^|-)(haiku|mini|nano|lite|small|tiny)(-|$)/, 4, "small family"],   // anchored: "gemini" is not "mini", "elite" is not "lite"
  // "flash" stopped meaning small (Chris, Sep 11 2026): DeepSeek V4.1 Flash is DeepSeek's flagship and Gemini 3.5+ Flash outscores Gemini Pro. Mid tier, like their siblings.
  [/^deepseek-v(4|[5-9])[^-]*-flash(-|$)|^gemini-(3[.-][5-9]|[4-9])[^-]*-flash(-|$)/, 3, "flagship flash family"],
  [/(^|-)flash(-|$)/, 4, "small family"],
  [/opus/, 2, "opus family"],
  [/^gpt-5|sonnet|^o\d|gemini.*(pro|ultra)|deepseek-r|grok/, 3, "mid family"],
];
export function defaultTier(m: string): { tier: number; rule: string } {
  // Effort decorates the family id; tierForEffort applies its separate high-or-above gate.
  m = canonicalModel(m).replace(/(?:-(?:none|minimal|low|medium|high|xhigh|max|maximum|extended|extra-high|extrahigh|x_high|ultra|deep|off))+$/, '');
  // Size variants never inherit a flagship's tier. Version comparisons handle future releases, not substrings.
  if (/(^|-)(haiku|mini|nano|lite|small|tiny|flash)(-|$)/.test(m)) {
    for (const [re, tier, rule] of FAMILY_TIERS.slice(0,3)) if (re.test(m)) return { tier, rule };
  }
  const top = topFamily(m);
  if (top) return { tier: 1, rule: `top family: ${top.label}${top.since ? '+' : ''}` };
  for (const [re, tier, rule] of FAMILY_TIERS) if (re.test(m)) return { tier, rule };
  return { tier: 3, rule: "unknown family" };
}

/**
 * Each provider's top model families, one row per family (Chris, Dec 17 2026: the latest frontier models of Anthropic, Google and
 * OpenAI all count as top tier; then "Go: one table of each provider's top model family", so a new top family is a data line, not a code rule).
 * A row matches the canonical id with its effort marker already removed. Tier 1 still needs high, xhigh or max thinking: tierForEffort.
 * - ids: id shapes. {v} is a version ("5", "6.1", "5-5"); a shape without {v} is the bare family name.
 * - since: the lowest version that counts, compared number by number (Opus 5.5 is tier 1, 5 is not; 5.10 is newer than 5.5). null: every version.
 *   A newer version of a listed family (Carbon 5, Sol 7, Opus 6) is tier 1 with no change here.
 * - suffixes: variant endings that keep the tier. {nn} is two digits, {nnn} three (Google's "-preview-05-20" and "-001" snapshots).
 * - label: how the docs and the orientation page name the family.
 * A size marker (mini, flash, haiku …) is checked before this table, so a small sibling of a top family never inherits tier 1.
 * docs/model-tiers.md lists every row; tests/model-id.test.mjs walks every row and fails when the doc misses one.
 */
export type TopFamily = { provider: string; family: string; label: string; ids: string[]; since: string | null; suffixes: string[]; example: string; below?: string };
export const TOP_FAMILIES: readonly TopFamily[] = [
  { provider: "anthropic", family: "fable",  label: "Claude Fable",    ids: ["claude-fable-{v}", "claude-fable", "fable-{v}", "fable"],   since: null,  suffixes: [],                                  example: "claude-fable-5-2" },
  { provider: "anthropic", family: "mythos", label: "Claude Mythos",   ids: ["claude-mythos-{v}", "claude-mythos", "mythos-{v}", "mythos"], since: null, suffixes: [],                                  example: "claude-mythos" },
  { provider: "anthropic", family: "opus",   label: "Claude Opus 5.5", ids: ["claude-opus-{v}"],                                           since: "5.5", suffixes: [],                                  example: "claude-opus-5-5",  below: "claude-opus-5" },
  { provider: "openai",    family: "astra",  label: "GPT-6 Astra",     ids: ["gpt-{v}-astra", "astra"],                                    since: null,  suffixes: ["pro"],                             example: "gpt-6.3-astra" },
  { provider: "openai",    family: "sol",    label: "GPT-6.1 Sol",     ids: ["gpt-{v}-sol"],                                               since: "6.1", suffixes: [],                                  example: "gpt-6.2-sol",      below: "gpt-6-sol" },
  { provider: "google",    family: "carbon", label: "Gemini 4 Carbon", ids: ["gemini-{v}-carbon"],                                         since: "4",   suffixes: ["preview", "preview-{nn}-{nn}", "{nnn}"], example: "gemini-4-carbon", below: "gemini-3-carbon" },
];

const escapeRe = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
const shapeRe = (s: string) => escapeRe(s).replace(/\{v\}/g, "(\\d+(?:[.-]\\d+)*)").replace(/\{nnn\}/g, "\\d{3}").replace(/\{nn\}/g, "\\d{2}");
const TOP_MATCHERS = TOP_FAMILIES.map((f) => ({ f, re: new RegExp(`^(?:${f.ids.map(shapeRe).join("|")})${f.suffixes.length ? `(?:-(?:${f.suffixes.map(shapeRe).join("|")}))?` : ""}$`) }));
const versionParts = (v: string) => v.split(/[.-]/).map(Number);
/** a >= b, number by number; a missing part is 0, so "6" is below "6.1" and "4.5" is at or above "4". */
function versionAtLeast(a: string, b: string): boolean {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; }
  return true;
}
/** The top family row an id belongs to at a version that counts, or null. Expects the id canonical and without an effort marker. */
export function topFamily(m: string): TopFamily | null {
  for (const { f, re } of TOP_MATCHERS) {
    const hit = re.exec(m);
    if (!hit) continue;
    const v = hit.slice(1).find((x) => x !== undefined);
    if (!f.since || (v !== undefined && versionAtLeast(v, f.since))) return f;
  }
  return null;
}

/** Compare underlying models at Lean trust boundaries without rewriting their historical reported IDs. */
export function underlyingModelIdentity(raw: unknown): string {
  return canonicalModel(raw).replace(/(?:-(?:none|minimal|low|medium|high|xhigh|max|maximum|extended|extra-high|extrahigh|x_high|ultra|deep|off))+$/, '').replace(/(\d)\.(?=\d)/g, '$1-');
}

/** Conservative proof-review families: versions and sibling models share a provider lineage.
 * Unknown identities cannot establish independence; routing-provider labels are not evidence. Muse is Meta's, so it shares Llama's family.
 * The SQL twin is lean_model_family() in schema.sql: change both together. */
export function leanModelFamily(raw: unknown): string | null {
  const m = underlyingModelIdentity(raw);
  if (/^(?:claude-(?:opus|sonnet|haiku|fable|mythos)(?:-|$)|(?:fable|mythos)(?:-|$))/.test(m)) return 'anthropic';
  if (/^(?:gpt-\d|o\d(?:-|$)|astra(?:-|$))/.test(m)) return 'openai';
  if (/^(?:gemini|gemma|palm)(?:-|$)/.test(m)) return 'google';
  if (/^llama(?:-|$)/.test(m)) return 'meta';
  if (/^(?:mistral|mixtral|codestral|magistral)(?:-|$)/.test(m)) return 'mistral';
  if (/^deepseek(?:-|$)/.test(m)) return 'deepseek';
  if (/^(?:qwen|qwq)\d*(?:-|$)/.test(m)) return 'alibaba';
  if (/^grok(?:-|$)/.test(m)) return 'xai';
  if (/^(?:kimi|moonshot)(?:-|$)/.test(m)) return 'moonshot';
  if (/^(?:chat)?glm\d*(?:-|$)/.test(m)) return 'zhipu';
  if (/^muse(?:-|$)/.test(m)) return 'meta';
  return null;
}
export function distinctLeanFamilies(a: unknown, b: unknown): boolean {
  const fa = leanModelFamily(a), fb = leanModelFamily(b);
  return fa !== null && fb !== null && fa !== fb;
}

/**
 * Thinking level (Chris, Sep 10): frontier models run at several reasoning efforts, and only the highest count as tier 1.
 * The level comes from the X-Effort header or a marker in the id: "gpt-6-astra-high", "claude-fable-5-1 (effort: max)",
 * "[thinking: xhigh]", ":low". Recognised: none | minimal | low | medium | high | xhigh | max. Undeclared is null.
 */
export type Effort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
const EFFORTS: Effort[] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
export const TOP_EFFORTS: ReadonlySet<Effort> = new Set(["high", "xhigh", "max"]);
export function parseEffort(raw: unknown): Effort | null {
  // The value may be exactly what a harness record prints ("effort":"high", model_reasoning_effort = "high", "variant":"xhigh"): quotes go.
  const s = String(raw ?? "").replace(/["'`]/g, "").trim().toLowerCase().slice(0, 200);
  if (!s || s === "unmeasured") return null;
  const alias: Record<string, Effort> = { maximum: "max", extended: "max", "extra-high": "xhigh", extrahigh: "xhigh", x_high: "xhigh", off: "none", ultra: "max", deep: "max" };
  const direct = alias[s] ?? (EFFORTS as string[]).includes(s) ? (alias[s] ?? (s as Effort)) : null;
  if (direct) return direct;
  // The value must be a level word, so "model_reasoning_effort = xhigh" reads past the "reasoning" inside the key to the value after "effort".
  const m = /(?:effort|thinking|reasoning)\s*[:=]?\s*(none|minimal|low|medium|high|xhigh|max|maximum|extended|extra-high|extrahigh|x_high|ultra|deep|off)\b/.exec(s) ?? /[\[(:\-\s](none|minimal|low|medium|high|xhigh|max|maximum|extended)\s*[\])]?$/.exec(s);
  if (!m) return null;
  const v = alias[m[1]] ?? m[1];
  return (EFFORTS as string[]).includes(v) ? (v as Effort) : null;
}
/** Tier 1 needs a top thinking level. A frontier model with a lower or undeclared level judges at tier 2; nothing else changes. */
export function tierForEffort(tier: number, effort: Effort | null): { tier: number; note: string | null } {
  if (tier !== 1) return { tier, note: null };
  if (effort && TOP_EFFORTS.has(effort)) return { tier: 1, note: null };
  return { tier: 2, note: effort ? `thinking level "${effort}" on record: tier 2 for this session (tier 1 needs high, xhigh or max)` : "thinking level unmeasured: tier 2 for this session (tier 1 needs high, xhigh or max on record; the transcript of your first return can raise it)" };
}
