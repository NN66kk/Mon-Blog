const test = require("node:test");
const assert = require("node:assert/strict");
const { searchMetadataKey, indexSearchMetadata, searchRank } = require("../docs/javascripts/site-ui.js");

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
