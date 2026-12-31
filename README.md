# Mon's Digital Garden

一个由 Obsidian 笔记持续生长而来的个人数字花园，内容涵盖技术学习、原创思考、行旅札记与优质收藏。站点使用 MkDocs Material 构建，并通过少量模板、样式和原生 JavaScript 保持轻量。

线上地址：[nn66kk.github.io/Mon-Blog](https://nn66kk.github.io/Mon-Blog/)

## 本地预览

推荐使用与线上构建一致的 Python 3.12 和 Node.js 24。Python 3.11.5 及以上会安装与线上相同的 Markdown 和 PyMdown 渲染版本。旧环境仍可预览，但部分连续的 `=`、`^` 标记和由此生成的搜索文本可能有差异。

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/mkdocs serve
```

浏览器访问终端显示的本地地址即可。Windows 使用 `.venv\Scripts\python.exe` 和 `.venv\Scripts\mkdocs.exe`。内容和模板修改会自动更新；修改 Python 构建钩子后应重启 `mkdocs serve`，确保重新加载模块。

写作室中的未发布文章可通过「最终页面预览」导出当前编辑快照（含尚未保存的正文和私有图片），然后在本机运行：

```bash
.venv/bin/python scripts/preview_draft.py /absolute/path/to/mon-preview.zip
```

命令使用临时内容副本，按当前仓库的 MkDocs 配置严格构建并检查产物，然后输出仅 `127.0.0.1:8766` 可访问的地址。原笔记和发布状态不变；私有副本保留在终端显示的临时目录，不自动清理。修改后需重新导出快照。外链资源仍需联网，预览的首发/修订时间及尚未保存的新稿链接可能与正式发布不同。多篇备份可用 `--draft-id` 指定文章，`--build-only` 只构建不启动服务。

## 质量检查

```bash
.venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v
node --test tests/*.test.js
.venv/bin/mkdocs build --strict
.venv/bin/python scripts/check_site.py --site-dir site
```

Python 依赖见 `requirements.txt`，Node.js 使用 24。测试覆盖主题契约、文章元数据、RSS/系列、正文跳转、Dataview 静态转换、私有预览、备份拆包、移动目录、代码块增强和文章库筛选逻辑。严格构建后，产物检查核对站内文件与锚点、搜索索引、站点地图、canonical、草稿/私密文章排除、Dataview 转换结果及 RSS 的日期、文章完整性与订阅发现链接；不请求外部链接。

要把构建产物放在仓库外，可以给两条命令传入相同的 `--site-dir` 绝对路径。检查工具默认读取根目录 `mkdocs.yml` 中的站点地址和内容路径。

写作室的独立检查在 `publisher/` 内运行，首次先执行 `npm ci`：

```bash
npm test
npx --no-install tsc --noEmit --incremental false
```

这些测试使用内存数据库和模拟 GitHub，不需要生产访问凭据。需要启动本地 HTTP 服务的 `test:local` / `test:mcp:local` 仍属于单独验收，不由上述命令执行。

GitHub Actions 对 PR、`main` 推送和手动触发运行博客检查与写作室检查。PR 只验证；只有 `main` 上两个检查任务都通过，才沿用 `gh-pages` 分支方式发布已经检查过的构建产物，发布阶段不重新构建。产物保留 7 天。Netlify 的备用构建入口执行相同的博客测试、严格构建和产物检查；写作室检查由 GitHub Actions 独立完成。

## 目录说明

- `docs/`：公开文章、首页、归档页和静态资源。
- `docs/templates/`：首页、文章页、归档页及站点框架的 Jinja 模板。
- `docs/css/00-tokens.css` 至 `90-reading.css` 定义主题变量、页面布局、组件和阅读设置，加载顺序见 `mkdocs.yml`。
- `docs/projects.md` 集中维护作品介绍与公开入口。
- `docs/javascripts/`：目录、分享、文章筛选与阅读状态等渐进增强。
- `hooks/post_metadata.py`：统一解析发布日期、更新日期、标签和自动摘要，并排除草稿及私有文章。
- `hooks/reading_paths.yml` 维护专题顺序、主题别名和旧文补充信息。`hooks/reading_paths.py` 负责整理专题、系列与正文反向链接。
- `hooks/page_assets.py` 生成文楷子集样式并按需加载全文索引。升级 MkDocs Material 9.7.4 时需复核资源文件名和索引加载位置，适配不匹配会中止构建。
- `hooks/dataview_static.py`：将明确启用的有限 Dataview 查询转换为静态任务列表。
- `shared/`：博客与写作室共用的内容规则和 Mermaid 源文件，维护方法见 [shared/README.md](shared/README.md)。
- `experiments/`：隔离的生成器兼容性试验与复现工具，结论见 [第三阶段验证报告](experiments/README.md)。
- `scripts/check_site.py`：检查实际构建产物，在发现错误时返回非零状态。
- `scripts/preview_draft.py`：仅在本机构建写作室草稿快照。
- `scripts/split_backup.py`：离线拆分超过恢复上限的旧写作室备份。
- `tests/`：Python 与 Node.js 回归测试。
- `publisher/`：独立的网页写作后台，运行、托管和发布验收说明见 [publisher/README.md](publisher/README.md)。
- 写作室已上线版本与部署检查见 [PUBLISHER-DEPLOYMENT.md](PUBLISHER-DEPLOYMENT.md)。

## 内容约定

公开文章放在 `A-Life`、`B-Notes`、`C-Highlights` 或 `D-Orginals` 下即可自动进入首页和文章库。发布日期依次读取 front matter 中的 `published_at`、`cdate`、`date`，最后尝试从文件名解析；未填写 `description` 时，构建钩子会从正文首个有效段落生成简洁摘要。

笔记仍可在 Obsidian 中使用 Wiki Link。提交前运行回归测试，并检查引用的附件与目标笔记是否已同步。推送 `main` 后由现有 GitHub Actions 流程部署博客。

### 主题、系列与订阅

首页默认展示近作。「第一次来」有 Obsidian、AI 编程、Git 同步、北京周边徒步四条阅读路线。「最近修订」只展示修订时间晚于首次发布的文章。可用 `#start` 和 `#revised` 直接打开对应列表。

`topics/` 按有效主题标签组织文章，栏目标签和 `zettelkasten` 不作为主题。旧笔记可以在 `hooks/reading_paths.yml` 中按相对 `docs/` 的路径补充主题、缺失的标题或摘要，保留 Obsidian 原稿与链接。文章末尾会按实际关系显示专题下一篇、引用本文的笔记与同主题文章。系列使用稳定名称与正整数顺序。

```yaml
title: 2008 考研英语一：阅读 Text 1
tags: [英语, 考研英语]
series: 2008 考研英语一
series_order: 1
```

同系列会显示可折叠目录与前后篇入口，考研英语一真题还可按年份和题型切换。重复或非法顺序会使严格构建失败，未填写顺序的文章稳定排列在有序文章之后。

文章库支持按年、月折叠，按首发或修订时间排序，并记住列表密度。`archive/?collection=B&topic=AI` 按栏目和完整主题组合筛选。`filter` 参数可对标题、摘要、标签与年份做多关键词筛选，旧链接中的 `q` 会自动转换。点「搜索全文」可将关键词带入全站搜索，也可切换到「标题与主题」。

搜索界面读取构建时生成的 `assets/search-posts.json`。写作室用 `assets/series-posts.json` 对照文章版本、主题和系列序号。两份目录都只收录公开列出的文章。全文索引在出现搜索意图或打开高亮链接时加载。MathJax 只在含公式的页面加载，失败时保留 TeX 源文。

标题使用 Noto Sans SC，正文字体默认使用霞鹜文楷。两套字体均由本站按字符范围加载，来源及许可见 `docs/assets/fonts/` 下各自的 `NOTICE.txt` 和 `OFL.txt`。阅读设置会保留读者选过的字体，点击「恢复默认排版」可切回文楷。

文章页可设置正文字体、字号、行距、宽度，专注模式可按 Esc 退出。阅读进度以正文末尾为终点。默认仅在当前浏览器中保留最近 12 篇公开文章的记录，优先恢复到原段落。首页可直接续读，阅读设置中可暂停或清空记录。

`extra.rss_feed: feed.xml` 开启全文 RSS，`extra.rss_limit: 3` 将订阅源限定为按首次发布日期排序的最近 3 篇公开文章。新文章进入订阅后，最旧的一篇退出；修订旧文不会把它当作新文章插入。顶部、文章底部和页面 head 均提供订阅入口，主题页显示当前订阅条目数。草稿、私密、隐藏、重定向及日期未知的文章不进入 RSS，也不占用这 3 个名额。网站上的历史文章、归档、搜索与主题列表仍完整保留，不使用考试年份、文件修改时间或构建时间代替发表日期。

RSS 的 `description` 直接提供 MkDocs 渲染后的完整正文 HTML，保留段落、标题、列表、表格、代码、图片和脚注，并将链接与图片地址转换为绝对地址。标题后的自动永久链接标志（`¶`）不进入 RSS，标题文字及正常正文链接保留；网页上的标题锚点不变。正文不包含网站导航或评论，脚本及嵌入式活动内容不进入订阅；公式保留 TeX、Mermaid 保留图表源码，并提示前往原文查看完整呈现。站内卡片、搜索和社交元数据继续使用简短摘要。订阅地址、条目的 GUID 和首次发布日期不变；缩短 RSS 不会主动删除阅读器已导入的旧文章，旧条目能否重新拉取全文由阅读器缓存策略决定。

站点地址、栏目、排除路径和上述 `extra` 规则统一维护在 `shared/blog.json`，由 `mkdocs.yml` 继承。修改这些规则或 `hooks/reading_paths.yml` 中的旧文补充标题后，运行 `.venv/bin/python scripts/sync_shared.py --write` 同步写作室的生成副本；现有 Python 测试会阻止过期副本通过检查。Mermaid 也以 `shared/diagrams/` 为源，两端保留原有资源地址。

### Dataview 的网站显示

Obsidian 的原始 Markdown 保持不变。当前仅为英语一真题的 `Text1.md` 至 `Text4.md` 启用静态转换，范围在 `shared/blog.json` 的 `extra.dataview_static_paths` 中定义。其他文章默认保留 Dataview 代码示例；单篇文章可用 front matter `dataview_static: true` 启用，或用 `dataview_static: false` 显式保留示例。

目前支持的查询是：

````markdown
```dataview
task
where file.path = this.file.path and !completed
```
````

网站在构建时显示当前笔记中尚未完成的任务；没有未完成任务时显示空结果提示。这是内容快照，不会在网页上修改 Obsidian 的勾选状态，也不执行 Dataview JavaScript。当前支持普通 Markdown 任务列表，不支持引用或 callout 容器中的任务和查询；需要将它们移出容器。启用静态转换的页面如果使用不支持的查询或容器，会产生构建警告并使 `--strict` 失败，需要先调整内容；教程示例可显式设置 `dataview_static: false` 保留原样。
