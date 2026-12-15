# 词库与数据

## 来源

[LinXueyuanStdio/DictionaryData](https://github.com/LinXueyuanStdio/DictionaryData)

- License：Apache-2.0
- 许可副本：`data/LICENSE`
- 父词书：`大学英语四级词汇`
- 合并 22 本子词书

## 规模

- 合并去重后 8,818 个词条
- 其中 6,190 条有中文翻译
- 按规范化单词去重后：**6,180 个唯一词条**
- 最终词库都是单词，不含未翻译短语

## 字段

```text
word
norm
phonetic_uk / phonetic_us
pos / pos_label
meaning
translation
frequency
difficulty
acknowledge_rate
is_phrase
sources
rank
```

## 清洗

6,180 条逐条审阅：

- 4,732 条重写
- 1,448 条保留
- 170 处词性修正
- 0 条校验错误

原则：

- 优先保留现代常用义
- 去掉过时、生僻、翻译腔
- 中文释义保持纯中文
- 选项只使用纯中文释义
- 全量词性补全，无 `other`

详细规则：

- `docs/cleaning/REWRITE_PROMPT.md`
- `docs/cleaning/AUDIT.md`
- `docs/cleaning/POLICY.md`
- `docs/cleaning/PIPELINE.md`
- `docs/cleaning/pos-review.md`

## SQLite

表：

```text
words
progress
wrong_words
analyses
settings
daily_log
meta
```

内置数据库：

```text
www/assets/cet4.db
database/cet4.db
```

`npm run build:db` 使用 Node 内置 `node:sqlite` 重建。
