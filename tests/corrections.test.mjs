import { test } from "node:test";
import assert from "node:assert/strict";

// A correction of a wrong or outdated fact passes a full change limit; a rewording waits and cannot pass as one (Chris, 22 Dec 2026,
// mba #r3358). src/lib/corrections.ts tells them apart, src/lib/sitemap-budget.ts keeps both out of each other's room.
process.env.DATABASE_URL = "postgres://nobody:none@127.0.0.1:1/none";
const { correctionOf, visibleText } = await import("../src/lib/corrections.ts");
const { planSitemap } = await import("../src/lib/sitemap-budget.ts");

test("a changed number, name, status or negation is a correction; the same facts in other words are not", () => {
  for (const [a, b] of [["a saving of 7/200", "a saving of 7/400"], ["The route is open.", "The route is refuted."], ["It is bounded.", "It is not bounded."], ["proved by Zhang in 2013", "proved by Maynard in 2013"]])
    assert.ok(correctionOf(a, b), `${a} -> ${b}`);
  for (const [a, b] of [["The bound isn't known for every exponent; we measure 4.2.", "We measure 4.2. For every exponent the bound is not known."], ["the colour of three windows", "the color of 3 windows"], ["We read it , twice.", "We read it, twice."]])
    assert.equal(correctionOf(a, b), null, `${a} -> ${b}`);
  assert.equal(correctionOf("Updated 2026-10-04. Text.", "Updated 2026-12-22. The text.", ["2026-10-04", "2026-12-22"]), null, "the page's own date is no fact");
  assert.equal(visibleText('<p>A</p><div class="document-record"><p>SHA 9f</p></div>').trim(), "A");
});

test("a full room holds a prose date, passes a real one, and corrections take no room", () => {
  const now = Date.parse("2026-12-22T12:00:00Z"), rows = new Map();
  for (let i = 0; i < 100; i++) rows.set(`/p${i}`, { lastmod: i < 10 ? "2026-12-20" : "2026-10-01", listed_at: null, cause: null });
  const wanted = [...rows].map(([p, r]) => [p, p === "/p50" || p === "/p51" ? "2026-12-22" : r.lastmod]);
  const full = planSitemap(rows, wanted, now, true, new Map([["/p51", "2026-12-22"]]));
  assert.equal(full.listed.get("/p50"), "2026-10-01");
  assert.equal(full.listed.get("/p51"), "2026-12-22");
  for (let i = 0; i < 10; i++) rows.get(`/p${i}`).cause = "correction";
  assert.equal(planSitemap(rows, wanted, now, true).listed.get("/p50"), "2026-12-22");
});
