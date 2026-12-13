# 词性（POS）审计与补全方案

- 生成时间：2026-12-03T16:19:18.589Z
- 词条总数：**6180**，可定类：**6180**，无法定类：**0**
- 与现值不一致：**76**
- 需要人工复核（词性变更或证据冲突）：**79**

## 词性分布（补全后）

| pos | 中文 | 条数 |
| --- | --- | --- |
| noun | 名词 | 3626 |
| verb | 动词 | 974 |
| adjective | 形容词 | 1127 |
| adverb | 副词 | 245 |
| preposition | 介词 | 61 |
| pronoun | 代词 | 62 |
| conjunction | 连词 | 24 |
| numeral | 数词 | 35 |
| article | 冠词 | 3 |
| interjection | 叹词 | 9 |
| auxiliary | 助动词 | 14 |

## 证据覆盖

| 证据 | 条数 |
| --- | --- |
| 原词典 POS 标记（word_translation.csv） | 4701 |
| 封闭类词表 | 166 |
| 仅后缀推断 | 0 |
| 仅释义形态推断 | 0 |
| 多词性词条（posAlt > 1） | 2144 |

## 置信度分布

- 0.9-1.0：4286
- 0.7-0.9：1894
- 0.5-0.7：0
- <0.5：0

## 原 `other` 的 25 条（首批样例）

| word | 现值 | 建议 | 置信度 | 依据 |
| --- | --- | --- | --- | --- |
| scattered | adjective | **adjective** | 0.9 | 已修复；词典知识与常用义人工确认 |
| stationary | adjective | **adjective** | 0.9 | 已修复；词典知识与常用义人工确认 |
| theoretical | adjective | **adjective** | 0.9 | 已修复；词典知识与常用义人工确认 |
| download | verb | **verb** | 0.9 | 已修复；词典知识与常用义人工确认 |
| Internet | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| cosmos | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| excited | adjective | **adjective** | 0.9 | 已修复；词典知识与常用义人工确认 |
| DNA | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| unlucky | adjective | **adjective** | 0.9 | 已修复；词典知识与常用义人工确认 |
| DVD | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| website | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| laptop | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| relatively | adverb | **adverb** | 0.9 | 已修复；词典知识与常用义人工确认 |
| commentator | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| AIDS | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| hacker | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| upload | verb | **verb** | 0.9 | 已修复；词典知识与常用义人工确认 |
| firewall | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| waggon | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| MVP | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| browser | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| vitae | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |
| VCD | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| ASL | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认；首字母缩略词，按名词参与组句；abbreviation 标记另存 |
| Aberdeenshire | noun | **noun** | 0.9 | 已修复；词典知识与常用义人工确认 |

## 人工复核清单（词性变更/证据冲突，前 79 条，按 rank）

| rank | word | 现值 | 建议 | 置信度 | 释义 |
| --- | --- | --- | --- | --- | --- |
|  | following | noun | adjective | 0.9 | 下列各项；部下；党羽 |
|  | regardless | adjective | adverb | 0.9 | 不管；不顾；不注意 |
|  | specific | noun | adjective | 0.9 | 特效药；细节 |
|  | tough | noun | adjective | 0.9 | 恶棍 |
|  | besides | adverb | preposition | 0.9 | 此外 |
|  | billion | noun | numeral | 0.88 | 十亿(的) |
|  | independent | noun | adjective | 0.9 | 中立派；无党派者 |
|  | moreover | adverb | conjunction | 0.88 | 而且；此外 |
|  | characteristic | adverb | adjective | 0.9 | 表示特 |
|  | favorite | noun | adjective | 0.9 | 特别喜欢的人(或物)；喜欢的事物；亲信 |
|  | beneath | adverb | preposition | 0.88 | 在...之下 |
|  | outside | noun | preposition | 0.88 | 外面；外表；外界 |
|  | therefore | adverb | conjunction | 0.88 | 因此；所以 |
|  | underneath | adverb | preposition | 0.88 | 在下面 |
|  | being | noun | auxiliary | 0.88 | 存在；生命；人 |
|  | a | noun | article | 0.88 | 一个；任一 |
|  | about | adverb | preposition | 0.88 | 附近；大约；转向 |
|  | across | adverb | preposition | 0.88 | 横过；交叉地；在对面 |
|  | after | adverb | preposition | 0.88 | 在…之后；在…后面；模仿 |
|  | along | adverb | preposition | 0.88 | 往前；向前 |
|  | around | adverb | preposition | 0.88 | 周围；四周；到处 |
|  | as | adverb | preposition | 0.88 | 同样地；被看作；象 |
|  | August | adjective | noun | 0.9 | 令人敬畏的；威严的 |
|  | base | noun | noun | 0.78 | 底部；基础；根据地 |
|  | be | preposition | auxiliary | 0.88 | 是；在；存在 |
|  | before | adverb | preposition | 0.88 | 在前；以前 |
|  | could | verb | auxiliary | 0.88 | 的过去式 |
|  | do | verb | auxiliary | 0.88 | 做；实行；尽力 |
|  | dozen | noun | numeral | 0.88 | 一打；十二个 |
|  | each | adjective | pronoun | 0.88 | 各自的；每个的；每一 |
|  | everybody | interjection | pronoun | 0.88 | 每个人；人人 |
|  | except | verb | preposition | 0.88 | 除；把...除外；反对 |
|  | first | adverb | numeral | 0.88 | 首先；最初；第一(列举条目等用) |
|  | half | noun | numeral | 0.88 | 一半；半时；(球赛)半场 |
|  | have | verb | auxiliary | 0.88 | 有；持有；拿 |
|  | hold | noun | verb | 0.92 | 把握；把持力；柄 |
|  | however | adverb | conjunction | 0.88 | 无论如何；可是；仍然 |
|  | hundred | noun | numeral | 0.88 | 一百个(人或物)一组；许多 |
|  | inside | noun | preposition | 0.9 | 里面；内部；内脏 |
|  | like | noun | preposition | 0.88 | 爱好；同样的人(或物) |
|  | many | noun | pronoun | 0.88 | 多数；群众 |
|  | my | pronoun | pronoun | 0.78 | 我的 |
|  | near | adjective | preposition | 0.88 | 亲近的；亲密的；近 |
|  | neither | adjective | pronoun | 0.88 | 两者都不 |
|  | no | noun | interjection | 0.88 | 否定；投反对票者 |
|  | none | adverb | pronoun | 0.88 | 决不；毫不 |
|  | nothing | noun | pronoun | 0.88 | 无；不关紧要之事；零 |
|  | okay | noun | interjection | 0.88 | 认可；赞同 |
|  | over | adverb | preposition | 0.88 | 结束；越过；从头到尾 |
|  | past | noun | preposition | 0.88 | 过去；往时 |
|  | quarter | noun | numeral | 0.88 | 四分之一；方向；地区 |
|  | seat | noun | noun | 0.78 | 座；座位；所在地 |
|  | second | noun | numeral | 0.88 | 秒；片刻；第二者 |
|  | should | verb | auxiliary | 0.88 | 应该；将要 |
|  | since | adverb | preposition | 0.88 | 以后；后来；以前 |
|  | some | adjective | pronoun | 0.88 | 一些；少许；若干 |
|  | somebody | noun | pronoun | 0.88 | 重要人物；有名气的人 |
|  | such | adjective | pronoun | 0.88 | 这样的；这种；某一 |
|  | than | conjunction | preposition | 0.88 | 比 |
|  | that | adjective | pronoun | 0.88 | 那；那个 |
|  | these | adjective | pronoun | 0.88 | 这些 |
|  | this | adjective | pronoun | 0.88 | 这；这个；今 |
|  | those | adjective | pronoun | 0.88 | 那些 |
|  | though | adverb | conjunction | 0.88 | 虽然；可是 |
|  | up | adverb | preposition | 0.88 | 向上；到(较高的地方；北方) |
|  | wherever | adverb | conjunction | 0.88 | 无论那里；无论什么情况下 |
|  | while | noun | conjunction | 0.88 | 一会儿；时间 |
|  | will | noun | auxiliary | 0.88 | 意志；决心；意向 |
|  | within | noun | preposition | 0.88 | 内部；里头 |
|  | yes | adverb | interjection | 0.88 | 是 |
|  | yet | adverb | conjunction | 0.88 | 仍；至今；益发 |
|  | zero | noun | numeral | 0.88 | 零点；零度 |
|  | can | verb | auxiliary | 0.88 | 装进罐中；把食品装罐 |
|  | would | verb | auxiliary | 0.88 | 的过去式；将；愿意 |
|  | am | preposition | auxiliary | 0.88 | 是；在 |
|  | might | verb | auxiliary | 0.88 | 可能；也许；力量 |
|  | OK | adjective | interjection | 0.88 | 好；对；行 |
|  | mine | noun | pronoun | 0.88 | 矿；矿山；矿井 |
|  | invariable | noun | adjective | 0.9 | 不变的；永恒的 |

