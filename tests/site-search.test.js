const test = require("node:test");
const assert = require("node:assert/strict");
const { searchMetadataKey, indexSearchMetadata, searchRank, searchRanker } = require("../docs/javascripts/site-ui.js");

test("search result metadata matches encoded article links with queries and section anchors", () => {
  const base = "https://example.test/Mon-Blog/";
  const entry = { url: "B-Notes/中文 note/", collection: "格物札记", date: "2026-01-01" };
  const index = indexSearchMetadata([entry], base);
  const key = searchMetadataKey("/Mon-Blog/B-Notes/%E4%B8%AD%E6%96%87%20note/?h=中文#section", base);
  assert.equal(index.get(key), entry);
  assert.equal(index.has(searchMetadataKey("https://other.test/Mon-Blog/B-Notes/中文 note/", base)), false);
});

test("metadata resolution keeps the deployment subpath and ignores malformed entries", () => {
  const base = "http://127.0.0.1:8000/Mon-Blog/";
  const entry = { url: "D-Orginals/note/", collection: "原创手记", date: "" };
  const index = indexSearchMetadata([null, {}, entry], base);
  assert.equal(index.size, 1);
  assert.equal(index.get("http://127.0.0.1:8000/Mon-Blog/D-Orginals/note/"), entry);
  assert.equal(searchMetadataKey("https://[", base), "");
});

test("prefer exact Chinese titles and all query tokens over incidental hits", () => {
  const order = (query, rows) => rows.sort((a,b) => searchRank(b, query) - searchRank(a, query));
  for (const [query, title, other] of [
    ["2008 英语", "2008 考研英语一 阅读 Text 1", "2003 考研英语一 阅读 Text 3"],
    ["信息茧房", "信息\u200b茧房", "关于信息茧房的一些思考"],
    ["Git 同步", "Git 与 rsync 同步", "Git 学习"],
    ["通知转发", "一次 Android 通知转发故障复盘", "通知"],
    ["Obsidian 公式", "关于 obsidian 中的公式转化问题", "Obsidian 记账"],
  ]) {
    assert.equal(order(query, [{title:other}, {title}])[0].title, title);
  }
  assert.equal(searchRank({title: "Baiban"}, "AI"), 0);
  assert.ok(searchRank({title: "笔记", topics: ["AI"]}, "AI", true));
  assert.equal(searchRank({title: "笔记", description: "AI"}, "AI", true), 0);
});

test("invalid catalog rows are skipped and title results stay under the configured site", () => {
  const base = "https://example.test/Mon-Blog/";
  const good = { url: "B-Notes/test/", title: "读书", topics: { invalid: true } };
  const invalid = ["", "https://[", "javascript:void(0)", "https://other.test/path/",
    "https://user@example.test/Mon-Blog/notes/", "../outside/", "/Mon-Blog-fake/article/", "%zz/",
    "/Mon-Blog/", "B-Notes/a/?h=abc", "B-Notes/a/#fragment"];
  const catalog = indexSearchMetadata([...invalid.map(url => ({ url })), good], base);
  assert.deepEqual([...catalog.values()], [good]);
  assert.equal(searchRanker("不存在", true)(good), 0);
  assert.equal(indexSearchMetadata({}, base).size, 0);
});

test("prepared title searches preserve zero-width, full-width, topic and series matching", () => {
  const input = [{url: "B/test/", title: "学\u200b习 Ｇit", topics: ["AI", null], series: "进阶"}];
  const [article] = indexSearchMetadata(input, "https://example.test/blog/").values();
  assert.equal(searchRanker("学习 Git", true)(article), 600);
  assert.ok(searchRanker("学习 AI 进阶", true)(article) >= 400);
  assert.equal(searchRanker("AI 入门", true)(article), 0);
});

test("one non-text catalog field never throws or hides valid search results", () => {
  const good = { url: "B-Notes/valid/", title: "有效文章" };
  const malformed = ["title", "collection", "date", "series", "description"].map(field =>
    ({ url: "B-Notes/" + field + "/", [field]: { toString: false } }));
  const index = indexSearchMetadata([...malformed, good], "https://example.test/blog/");
  assert.deepEqual([...index.values()], [good]);
  assert.ok(searchRanker("有效")(good) > 0);
});
