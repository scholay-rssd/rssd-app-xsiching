# 许可范围与第三方内容

`LICENSE`（AGPL-3.0）适用于本仓库的源代码。下面这些内容各有归属，不随代码一起授权。

## 图片

`frontend/public/dao-flat/`、`frontend/public/stage/`、`frontend/public/coins/`、
`frontend/public/bg-landscape.webp` 和应用图标归犀术国学所有，保留所有权利。
它们随仓库公开是为了让应用可以构建，不授予再使用的许可。

## 字体

| 目录 | 字体 | 许可 |
| --- | --- | --- |
| `frontend/public/fonts/lxgw-wenkai/` | 霞鹜文楷 | SIL Open Font License 1.1，见该目录的 `LICENSE.txt` |
| `frontend/public/fonts/alimama-daoliti/` | 阿里妈妈刀隶体 | 见该目录的 `LICENSE.txt` |
| `frontend/public/fonts/aoyagi-reisho/` | 青柳隷書しも | 作者青柳衡山发布的免费字体，使用条件以作者的发布页为准 |
| `frontend/public/fonts/critical/` | 上述字体的首屏子集 | 同各自的原字体 |

## 数据表

`docs/knowledge-base/data/` 里的术数数据表由程序从古籍和公开资料生成，每一项的来源、版本和许可
登记在 `sources.json`。古籍原文属于公有领域；个别条目引用了以 CC BY-SA 发布的转录文本，
使用时请按 `sources.json` 标注来源。

原项目用于重新生成这些表的原始文本（`_raw/`）没有随本仓库公开，因为其中两个上游数据集
没有明确的再分发许可。`generators/` 里的脚本因此不能直接运行。
