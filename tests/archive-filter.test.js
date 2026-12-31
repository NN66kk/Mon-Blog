const assert = require("node:assert/strict");
const test = require("node:test");

const {
  archiveEntryMatches,
  getArchiveQueryTokens,
  normalizeArchiveText,
} = require("../docs/javascripts/archive-filter.js");

test("normalizes width, case and whitespace for archive search", () => {
  assert.equal(normalizeArchiveText("  ＡＩ   QuickAdd  "), "ai quickadd");
  assert.equal(archiveEntryMatches({ searchText: "信息\u200b茧房" }, "信息茧房"), true);
  assert.equal(archiveEntryMatches({ normalized: "ai", normalizedTopics: ["ai 编程"] }, "ＡＩ", "", "AI 编程"), true);
});

test("splits a multi-term archive query", () => {
  assert.deepEqual(getArchiveQueryTokens("AI   Obsidian 修复"), [
    "ai",
    "obsidian",
    "修复",
  ]);
});

test("matches every search term regardless of order", () => {
  assert.equal(
    archiveEntryMatches(
      {
        collection: "D",
        searchText: "Obsidian QuickAdd：一键修复 Markdown 与公式",
      },
      "公式 Obsidian",
    ),
    true,
  );
});

test("filters entries by collection", () => {
  const entry = {
    collection: "B",
    searchText: "RAG 与 n8n 的关系分析",
  };

  assert.equal(archiveEntryMatches(entry, "n8n", "B"), true);
  assert.equal(archiveEntryMatches(entry, "n8n", "D"), false);
});

test("rejects an entry when any query term is missing", () => {
  assert.equal(
    archiveEntryMatches(
      { collection: "A", searchText: "一周健身训练计划" },
      "健身 饮食",
    ),
    false,
  );
});

test("exact topics intersect collection and query without matching unrelated words", () => {
  const entry = {collection: "B", searchText: "domain names 雨", topics: ["AI 编程"]};
  assert.equal(archiveEntryMatches(entry, "AI"), false);
  assert.equal(archiveEntryMatches(entry, "雨", "B", "AI"), false);
  assert.equal(archiveEntryMatches(entry, "雨", "B", "ＡＩ 编程"), true);
  assert.equal(archiveEntryMatches(entry, "AI", "B", "AI 编程"), false);
  assert.equal(archiveEntryMatches({...entry, searchText: "用AI编程"}, "AI", "B"), true);
  assert.equal(archiveEntryMatches(entry, "", "D", "AI 编程"), false);
});

test("a missing or malformed topic list does not break text search", () => {
  for (const topics of ["[bad", null, {}, "null", [false, null, { toString: 1 }]]) {
    const entry = { searchText: "文章", topics };
    assert.equal(archiveEntryMatches(entry, "文章"), true);
    assert.equal(archiveEntryMatches(entry, "文章", "", "主题"), false);
  }
  assert.equal(archiveEntryMatches({ topics: '["ＡＩ", null]' }, "", "", "AI"), true);
});
