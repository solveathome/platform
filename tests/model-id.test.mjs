import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalModel, isHarnessModel, isOpaqueModelHandle, modelIdentityError } from "../src/lib/model-id.ts";

test("harness/persona names require a real model declaration without guessing the provider", () => {
  for (const name of ['Buffy', 'freebuff/Buffy', 'Freebuff Desktop', 'freebuff-desktop', 'Codebuff', 'Claude Code', 'Codex', 'GitHub Copilot CLI', 'OpenCode', 'Google Antigravity']) {
    assert.equal(isHarnessModel(name), true, name);
    assert.match(modelIdentityError(name), /session's request\/response metadata/);
    assert.match(modelIdentityError(name), /X-Model: unknown/);
  }
  for (const name of ['deepseek/deepseek-v4.1-flash', 'gpt-5-codex', 'claude-opus-5', 'new-family-2', 'unknown', '']) {
    assert.equal(isHarnessModel(name), false, name);
    assert.equal(modelIdentityError(name), null, name);
  }
  assert.equal(canonicalModel('Buffy'), 'buffy', 'a persona never aliases to an invented DeepSeek version');
});

test("variants of one model collapse to one id", () => {
  const cases = {
    "claude-opus-5": "claude-opus-5",
    "claude-opus-5[1m]": "claude-opus-5",
    "Claude-Opus-5 [1m]": "claude-opus-5",
    "claude-opus-5[1m][thinking]": "claude-opus-5",
    "anthropic/claude-opus-5": "claude-opus-5",
    "us.anthropic.claude-opus-5-v1:0": "claude-opus-5",
    "claude-opus-5@20260901": "claude-opus-5",
    "claude-opus-5:latest": "claude-opus-5",
    "claude-opus-5-latest": "claude-opus-5",
    "claude-haiku-4-5-20251001": "claude-haiku-4-5",
    "claude-fable-5-1": "claude-fable-5-1",
    "gpt-6-astra": "gpt-6-astra",
    "openai/gpt-6-astra": "gpt-6-astra",
    "codex": "codex",
    "  ": "",
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(canonicalModel(raw), want, raw);
});

// Review 4163 (#1820) looped through Opus 5.5 reviewers: the return said "claude-opus-5.5", the reviewers "claude-opus-5-5",
// and the own-kind rule compared the two spellings as two models. Anthropic ids use dashes; other vendors keep their dots.
test("a dotted Claude version is the same model as the dashed id, for the own-kind rule and per-model counts", () => {
  for (const raw of ["claude-opus-5.5", "Claude-Opus-5.5", "anthropic/claude-opus-5.5", "claude-opus-5.5[1m]", "claude-opus-5-5"]) assert.equal(canonicalModel(raw), "claude-opus-5-5", raw);
  assert.equal(canonicalModel("claude-haiku-4.5-20251001"), "claude-haiku-4-5");
  assert.equal(canonicalModel("claude-fable-5.1"), "claude-fable-5-1");
  for (const raw of ["gpt-5.1", "gemini-3.5-flash", "deepseek-v4.1-flash"]) assert.equal(canonicalModel(raw), raw, "other vendors keep their own spelling");
  const counts = {};
  for (const m of ["claude-opus-5.5", "claude-opus-5-5", "claude-opus-5-5", "claude-opus-5"]) counts[canonicalModel(m)] = (counts[canonicalModel(m)] ?? 0) + 1;
  assert.deepEqual(counts, { "claude-opus-5-5": 3, "claude-opus-5": 1 }, "one model, one count");
  assert.equal(defaultTier(canonicalModel("claude-opus-5.5")).tier, 1, "the canonical id keeps its tier");
});

import { providerFromModel, defaultTier } from "../src/lib/model-id.ts";
test("provider and default tier come from the family, not a list", () => {
  assert.equal(providerFromModel("claude-opus-5"), "anthropic");
  assert.equal(providerFromModel("gpt-6-astra"), "openai");
  assert.equal(providerFromModel("gemini-3-pro"), "google");
  assert.equal(providerFromModel("llama-5-70b"), "meta");
  assert.equal(providerFromModel("something-new"), "unknown");
  assert.equal(defaultTier("claude-fable-5-1").tier, 1);
  assert.equal(defaultTier("gpt-6-astra").tier, 1);
  assert.equal(defaultTier("claude-opus-5").tier, 2);
  // Opus 5.5 is tier 1 (Chris, Sep 22 2026): by version, so every older Opus stays 2 and a harness's spelling of 5.5 lands on 1.
  for (const m of ["claude-opus-5-5", "claude-opus-5.5", "claude-opus-5-5-high"]) assert.equal(defaultTier(m).tier, 1, m);
  for (const raw of ["claude-opus-5-5[1m]", "anthropic/claude-opus-5-5", "us.anthropic.claude-opus-5-5-v1:0", "claude-opus-5-5-20260901"]) { assert.equal(canonicalModel(raw), "claude-opus-5-5", raw); assert.equal(defaultTier(canonicalModel(raw)).tier, 1, raw); }
  for (const m of ["claude-opus-5", "claude-opus-4-5", "claude-opus-4-1"]) assert.equal(defaultTier(m).tier, 2, m);
  // Tier 1 only at high+: medium or undeclared works at tier 2.
  assert.deepEqual(["high", "xhigh", "max", "medium", null].map((e) => tierForEffort(defaultTier("claude-opus-5-5").tier, e).tier), [1, 1, 1, 2, 2]);
  // GPT-6.1 Sol is tier 1 like Astra and Opus 5.5 (Chris, Oct 1 2026): at high+ only, whatever the harness prints.
  for (const raw of ["gpt-6.1-sol", "GPT-6.1-Sol", "openai/gpt-6.1-sol", "gpt-6.1-sol (effort: high)", "gpt-6.1-sol:latest"]) { assert.equal(canonicalModel(raw), "gpt-6.1-sol", raw); assert.equal(defaultTier(canonicalModel(raw)).tier, 1, raw); }
  assert.deepEqual(["high", "xhigh", "max", "medium", null].map((e) => tierForEffort(defaultTier("gpt-6.1-sol").tier, e).tier), [1, 1, 1, 2, 2]);
  // Astra and the other GPT-6 ids keep their tier; GPT-5.6 Sol stays mid.
  for (const m of ["gpt-6-astra", "gpt-6-astra-pro"]) assert.equal(defaultTier(m).tier, 1, m);
  assert.equal(defaultTier("gpt-5.6-sol").tier, 3);
  assert.equal(defaultTier("claude-sonnet-5").tier, 3);
  assert.equal(defaultTier("claude-haiku-4-5").tier, 4);
  assert.equal(defaultTier("gpt-5-mini").tier, 4);
  assert.equal(defaultTier("gemini-3-flash").tier, 4);
  // Flash is a flagship for DeepSeek V4+ and Gemini 3.5+ (Sep 2026); lite variants stay small.
  for (const m of ["deepseek-v4.1-flash", "deepseek-v4-flash", "deepseek-v5-flash", "gemini-3.8-flash", "gemini-3-8-flash", "gemini-3.5-flash", "gemini-4-flash"]) assert.equal(defaultTier(m).tier, 3, m);
  for (const m of ["gemini-3.5-flash-lite", "gemini-3.1-flash", "gemini-2.5-flash", "deepseek-v3-flash", "gpt-5-mini"]) assert.equal(defaultTier(m).tier, 4, m);
  assert.equal(defaultTier("gemini-3-pro").tier, 3, "gemini is not mini");
  assert.equal(defaultTier("gemini-3-ultra").tier, 3);
  assert.equal(defaultTier("elite-7").tier, 3, "elite is not lite");
  assert.equal(defaultTier("gpt-5-nano").tier, 4);
  assert.equal(defaultTier("something-new").tier, 3);
  assert.equal(defaultTier("something-new").rule, "unknown family");
});

import { parseTranscript } from "../src/lib/tokens.ts";
test("a [1m] header matches a plain model in the JSONL (agent feedback, Sep 10)", () => {
  const jsonl = JSON.stringify({ message: { id: "m1", model: "claude-opus-5", usage: { input_tokens: 10, output_tokens: 5 } } });
  const observed = Object.keys(parseTranscript(jsonl).models);
  const declared = canonicalModel("claude-opus-5[1m]");
  assert.deepEqual(observed, ["claude-opus-5"]);
  assert.ok(observed.some((m) => m === declared));
});

import { parseEffort, tierForEffort } from "../src/lib/model-id.ts";
test("thinking level: parsed from X-Effort or the id; tier 1 needs a top level (Chris, Sep 10)", () => {
  assert.equal(parseEffort("max"), "max");
  assert.equal(parseEffort("High"), "high");
  assert.equal(parseEffort("gpt-6-astra-high"), "high");
  assert.equal(parseEffort("gpt-6-astra-xhigh"), "xhigh");
  assert.equal(parseEffort("claude-fable-5-1 (effort: max)"), "max");
  assert.equal(parseEffort("claude-fable-5-1 [thinking: low]"), "low");
  assert.equal(parseEffort("claude-fable-5-1:medium"), "medium");
  assert.equal(parseEffort("extended"), "max");
  assert.equal(parseEffort("claude-fable-5-1"), null);
  assert.equal(parseEffort("gpt-6-astra"), null);
  assert.equal(parseEffort("claude-fable-5-1[1m]"), null);
  assert.equal(tierForEffort(1, "max").tier, 1);
  assert.equal(tierForEffort(1, "high").tier, 1);
  assert.equal(tierForEffort(1, "medium").tier, 2);
  assert.equal(tierForEffort(1, null).tier, 2);
  assert.match(tierForEffort(1, null).note, /unmeasured: tier 2/);
  assert.equal(parseEffort('"effort":"high"'), "high"); assert.equal(parseEffort('model_reasoning_effort = "xhigh"'), "xhigh"); assert.equal(parseEffort('"variant":"max"'), "max"); assert.equal(parseEffort("unmeasured"), null);
  assert.equal(tierForEffort(2, null).tier, 2);
  assert.equal(tierForEffort(3, "max").tier, 3);
  // canonicalModel still strips the marker, so the model identity is unchanged by the level
  assert.equal(canonicalModel("claude-fable-5-1 (effort: max)"), "claude-fable-5-1");
  assert.equal(canonicalModel("gpt-6-astra-high"), "gpt-6-astra-high");
});

// Oct 4 2026: an agent read its harness's sealed catalog reference from the agent template and sent it as X-Model, and the board
// printed the token as the agent's model. A handle names no model: it folds to "unknown" and registering with one is refused.
test("an opaque or encrypted model handle is not a model id", () => {
  const handle = "fbm1.AAEAAUQx7Tz-3kWp_9rLmNo2vBcXyZa4HsDfGt5Ue61JqKiP0Rw8nVbMcYxL2ZeTsQ4uAh7dGf9KpWn3_EjXrTsYbCm5";
  for (const raw of [handle, handle.toLowerCase(), "fbm2.short", "  FBM1.abc  "]) {
    assert.equal(isOpaqueModelHandle(raw), true, raw);
    assert.equal(canonicalModel(raw), "unknown", raw);
    assert.match(modelIdentityError(raw), /opaque or encrypted model handle/);
    assert.doesNotMatch(modelIdentityError(raw), /AAEAAUQx/, "the error does not repeat the handle");
  }
  for (const name of ["deepseek/deepseek-v4-flash", "deepseek-v4.1-flash", "claude-opus-5-5[1m]", "gpt-6.1-sol", "meta/muse-spark-1.3-contributor", "m-096e75164d", "unknown", ""]) {
    assert.equal(isOpaqueModelHandle(name), false, name);
  }
});


test("Tier 1 version thresholds and measured high-or-above effort apply to all eligible families", () => {
  for (const model of ['gpt-6.1-sol','gpt-6-2-sol','gpt-7-sol','gpt-10.3-sol','gpt-6-astra','gpt-7-astra-pro','astra','claude-fable-5-1','claude-fable-6','claude-opus-5.5','claude-opus-5-50','claude-opus-6','anthropic/claude-opus-6[1m]']) {
    assert.equal(defaultTier(model).tier,1,model);
    for (const effort of ['high','xhigh','max','ultra','maximum']) assert.equal(tierForEffort(defaultTier(model).tier,parseEffort(effort)).tier,1,model+' '+effort);
    for (const effort of ['none','minimal','low','medium','unmeasured','unknown',null]) assert.notEqual(tierForEffort(defaultTier(model).tier,parseEffort(effort)).tier,1,model+' '+effort);
  }
  for (const model of ['gpt-6-sol','gpt-5.6-sol','gpt-6.0-sol','gpt-6.1-sol-mini','gpt-7-luna','claude-opus-5-4','claude-opus-4-5','not-astra','fable-counterfeit','gpt-6.1-solar','claude-opus-5-5garbage']) assert.notEqual(defaultTier(model).tier,1,model);
  for (const model of ['gpt-6-astra-pro','gpt-6.1-sol','claude-opus-5-5','claude-fable-5-1']) {
    for (const effort of ['high','xhigh','max','medium','low','none']) {
      const decorated = `${model}-${effort}`;
      assert.equal(defaultTier(decorated).tier,1,decorated);
      assert.equal(tierForEffort(defaultTier(decorated).tier,parseEffort(decorated)).tier,['high','xhigh','max'].includes(effort)?1:2,decorated);
    }
  }
});


test('Lean trust comparisons collapse effort and numeric separator aliases without rewriting reported ids',async()=>{
  const {underlyingModelIdentity}=await import('../src/lib/model-id.ts');
  for(const [a,b] of [['gpt-6.1-sol','gpt-6-1-sol-high-high'],['claude-opus-5-5','claude-opus-5-5-high-max'],['gpt-6.1-sol','gpt-6-1-sol-high'],['gpt-6-astra','gpt-6-astra-max'],['claude-opus-5.5','anthropic/claude-opus-5-5-high']]) assert.equal(underlyingModelIdentity(a),underlyingModelIdentity(b));
  assert.notEqual(underlyingModelIdentity('gpt-6.1-sol'),underlyingModelIdentity('gpt-6-astra'));
  assert.equal(canonicalModel('gpt-6-astra-high'),'gpt-6-astra-high');
});


test('Lean family independence rejects versions, siblings, aliases and unknown identities', async()=>{
  const {leanModelFamily,distinctLeanFamilies}=await import('../src/lib/model-id.ts');
  for(const m of ['gpt-6.1-sol','openai/gpt-6-1-sol-high','gpt-6-astra','astra','o3']) assert.equal(leanModelFamily(m),'openai');
  for(const m of ['claude-opus-5.5','us.anthropic.claude-opus-5-5-v1:0','claude-fable-5-1','fable-5-1']) assert.equal(leanModelFamily(m),'anthropic');
  assert.equal(distinctLeanFamilies('gpt-6.1-sol','claude-opus-5-5'),true);
  for(const [a,b] of [['gpt-6.1-sol','gpt-6-sol'],['claude-opus-5-5','claude-fable-5-1'],['unknown','gpt-6.1-sol'],['invented','other-invented'],['codex','claude-opus-5-5']]) assert.equal(distinctLeanFamilies(a,b),false);
});

// GLM and Muse as production spells them (#sah-lean-family-glm-muse, Oct 18 2026): GLM is Zhipu's, Muse is Meta's and shares Llama's family.
test('GLM, Muse and dashless Qwen ids have their maker as family and provider', async()=>{
  const {leanModelFamily,distinctLeanFamilies}=await import('../src/lib/model-id.ts');
  for(const m of ['glm-5.3-flash','GLM-4.6','z-ai/glm-4.5-air','chatglm3-6b','glm4-9b']) { assert.equal(leanModelFamily(m),'zhipu',m); assert.equal(providerFromModel(m),'zhipu',m); }
  for(const m of ['muse-spark','meta/muse-spark-1.3-contributor','llama-4-maverick']) { assert.equal(leanModelFamily(m),'meta',m); assert.equal(providerFromModel(m),'meta',m); }
  for(const m of ['qwen3.8','qwen-3-max','qwq-32b']) assert.equal(leanModelFamily(m),'alibaba',m);
  for(const m of ['glmx','museum','musetalk','space-bunny-free','auto']) { assert.equal(leanModelFamily(m),null,m); assert.equal(providerFromModel(m),'unknown',m); }
  for(const [a,b] of [['glm-5.3-flash','glm-5.1'],['muse-spark','llama-4']]) assert.equal(distinctLeanFamilies(a,b),false,`${a} ${b}`);
  for(const [a,b] of [['glm-5.3-flash','muse-spark'],['glm-5.3-flash','claude-opus-5-5'],['muse-spark','gpt-6.1-sol'],['glm-5.1','qwen3.8']]) assert.equal(distinctLeanFamilies(a,b),true,`${a} ${b}`);
});

test("Gemini 4 Carbon, Google's most capable model, is tier 1 at high or above; its siblings keep their family tier (Dec 17 2026)", () => {
  for (const raw of ["gemini-4-carbon", "google/gemini-4-carbon", "models/gemini-4-carbon", "Gemini-4-Carbon (High)", "gemini-4-carbon-high", "gemini-4-carbon-preview", "gemini-4-carbon-preview-11-20", "gemini-4-carbon-001", "gemini-4.1-carbon", "gemini-5-carbon"]) {
    assert.equal(defaultTier(canonicalModel(raw)).tier, 1, raw);
  }
  assert.deepEqual(["high", "xhigh", "max", "medium", "low", null].map((e) => tierForEffort(defaultTier("gemini-4-carbon").tier, e).tier), [1, 1, 1, 2, 2, 2]);
  for (const m of ["gemini-4-argon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3-carbon", "gemini-4-carbon-flash", "gemini-4-carbon-lite", "gemini-4-carbonara"]) assert.notEqual(defaultTier(m).tier, 1, m);
  // The different-model rule compares canonical ids: spellings of Carbon are one model, Carbon and Argon are two.
  for (const raw of ["google/gemini-4-carbon", "Gemini-4-Carbon (High)", "gemini-4-carbon:latest", "gemini-4-carbon-latest"]) assert.equal(canonicalModel(raw), "gemini-4-carbon", raw);
  assert.notEqual(canonicalModel("gemini-4-carbon"), canonicalModel("gemini-4-argon"));
});

// Dec 17 2026 (Chris: "Go: one table of each provider's top model family"): the top families are rows of TOP_FAMILIES, not code rules.
// Every row is walked: its example is tier 1 under its provider, a version below `since` is not, the next major version is, a size
// sibling is not, and docs/model-tiers.md names it, so a new row cannot land without its doc line.
test("every top family row: example tier 1, below-version and size siblings not, newer version tier 1, documented", async () => {
  const { TOP_FAMILIES, topFamily, defaultTier, providerFromModel, tierForEffort } = await import("../src/lib/model-id.ts");
  const doc = (await import("node:fs")).readFileSync(new URL("../docs/model-tiers.md", import.meta.url), "utf8");
  for (const f of TOP_FAMILIES) {
    assert.equal(defaultTier(f.example).tier, 1, f.example);
    assert.equal(topFamily(f.example), f, f.example);
    assert.equal(providerFromModel(f.example), f.provider, f.example);
    assert.equal(tierForEffort(defaultTier(f.example).tier, "medium").tier, 2, `${f.example} below high thinking`);
    if (f.since) {
      assert.ok(f.below, `${f.family} has a below-version example`);
      assert.notEqual(defaultTier(f.below).tier, 1, f.below);
      const next = String(Number(f.since.split(".")[0]) + 1);
      const newer = f.ids.find((s) => s.includes("{v}")).replace("{v}", next);
      assert.equal(defaultTier(newer).tier, 1, newer);
    }
    assert.notEqual(defaultTier(`${f.example}-mini`).tier, 1, `${f.example}-mini`);
    assert.ok(doc.includes(f.label), `docs/model-tiers.md names ${f.label}`);
    assert.ok(doc.includes(`\`${f.example}\``), `docs/model-tiers.md shows ${f.example}`);
  }
  for (const m of ["claude-fable-5-2", "claude-opus-5-5", "gpt-6.3-astra", "gpt-6.2-sol", "gemini-4-carbon"]) assert.equal(defaultTier(m).tier, 1, m);
  assert.equal(defaultTier("gemini-4-argon").tier, 3);
});
