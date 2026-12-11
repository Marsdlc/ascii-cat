# ascii-cat

简体中文 | [English](README.en.md)

两只用字符拼成的美短在网页背后溜达、打盹、互相追着玩。鼠标就是激光笔，猫会盯着它、压低身子、扑上去；
点一下地板就丢一把小鱼干。纯 JavaScript，不用构建，没有依赖。

在线演示：<https://cat.dulc.dev/>

![演示：小猫追激光点，丢小鱼干，再切到浅色主题](demo.webp)

## 快速上手

在页面里加两行：

```html
<script type="module" src="https://cdn.jsdelivr.net/gh/Marsdlc/ascii-cat@main/src/ascii-cat.js"></script>
<ascii-cat fixed></ascii-cat>
```

整个页面背后就有了猫。只想放在某一块（比如文章头图），去掉 `fixed`，给它一个高度：

```html
<ascii-cat style="height: 320px"></ascii-cat>
```

给正文加上 `data-cat-avoid`，猫会绕着它走，不在文字上睡觉；走到文字底下时自动变淡，不挡阅读：

```html
<article data-cat-avoid>…</article>
```

不想依赖 CDN，就把 `src/` 目录复制到自己的站点，`src` 改成对应的路径。

## 用模板建站

`index.html` 是一个现成的单页小站：顶部导航、三个页面、深浅色切换。Fork 本仓库，改掉标题和文字就能用。

本地预览要用 http 打开（ES 模块不支持直接双击打开文件）：

```sh
python3 -m http.server 8899
# 模板：     http://127.0.0.1:8899/
# 嵌入示例： http://127.0.0.1:8899/examples/embed.html
```

## 配置

### 标签属性

| 属性 | 作用 |
|---|---|
| `fixed` | 铺满整个窗口，作为页面背景 |
| `theme` | `auto`（跟随系统，默认）、`dark`、`light` |
| `count`、`kittens` | 大猫、小奶猫各几只，默认就是两只大猫、没有小奶猫 |
| `species` | 放哪些生物，逗号分隔，默认 `cat` |
| `avoid` | 猫要绕开的元素（CSS 选择器），默认 `[data-cat-avoid]` |
| `no-feed` | 点击不丢小鱼干 |
| `no-laser` | 鼠标不当激光笔，猫只会看它两眼 |
| `keep` | 起个名字。元素被移出页面后猫留着，下一个同名元素接着用。给 Astro、Turbo 这类站内跳转用；整页刷新仍会重置 |

### 用 JavaScript 控制

```js
import { mount } from "./src/ascii-cat.js";

const cats = mount(document.body, {
  theme: "auto",
  species: [{ type: "cat", count: 2 }],
  palette: { dark: { page: [16, 16, 20] } },  // 改成你的页面背景色
});

cats.feed(200, 150);            // 在 (200, 150) 丢小鱼干
cats.setTheme(true, { x, y });  // 切到浅色，从 (x, y) 处向外铺开
cats.destroy();                 // 移除
```

`mount` 的第一个参数可以是 `<canvas>`，也可以是任意元素（会在里面建一个 canvas）；
传 `document.body` 时自动铺满整页。返回 `{ world, renderer, canvas, feed, setTheme, measure, destroy }`。

| 选项 | 默认 | 作用 |
|---|---|---|
| `species` | `["cat"]` | 同标签属性；也可以写 `{ type, count, kittens }`，或直接传物种对象 |
| `theme` | `"auto"` | 同标签属性；调用过 `setTheme()` 后不再跟随系统 |
| `avoid` | `"[data-cat-avoid]"` | 同标签属性；传 `null` 关闭 |
| `ignore` | 链接、按钮、输入框、`[data-cat-ignore]` | 点这些地方不丢小鱼干，鼠标在上面时也不显示激光点 |
| `feed` | `true` | 点击丢小鱼干 |
| `laser` | `true` | 鼠标当激光笔 |
| `fixed` | 挂在 `<body>` 上时开启 | 铺满整个窗口 |
| `speed` | `1` | 动作快慢；系统开了「减弱动态效果」时自动降到 0.2 倍 |
| `palette` | `{}` | 改配色，可用的键见 `src/ascii-cat.js` 里的 `DARK` 和 `src/cat.js` 里的 `COLORS` |
| `onFrame` | | 每帧画完后调用 |
| `world` | | 传入之前某次 `mount` 返回的 `world`，接着用那几只猫，不重新放 |

画布是透明的，字符方块的颜色会往 `bg` 上混，所以 `palette` 里的 `page` 和 `bg` 要设成接近页面背景的颜色，
不然和页面会有色差。

## 加新的生物

猫是现成的物种（`src/cat.js`）。每种生物是一个对象，实现下面这些函数：

```js
{
  name: "dog",
  colors: { dark: { … }, light: { … } },  // 它额外用到的颜色
  seed(world) {},                          // 生成初始个体，放进 world.creatures
  step(world, creature, dt) {},            // 更新一个个体（每秒 120 次）
  draw(renderer, creature, time) {},       // 把它画进 renderer.grid
  grow(world) {},                          // 可选：窗口大小停下来 1.5 秒后调用，按新尺寸增减
  landed(world, treat) {},                 // 可选：小鱼干刚落地
  lying(world, treat) {},                  // 可选：小鱼干还躺在地上时，每次更新都调用
}
```

每个个体要带上 `species`（指向这个对象）和 `depth`（越小越先画，会被后画的盖住）；
给个体设 `gone = true`，这一步结束后就把它移除。
写好后用 `SPECIES.dog = (config) => ({ … })` 注册，或者直接传给 `species` 选项。

## 实现原理

- 模拟固定每秒算 120 次，60 Hz 和 144 Hz 的屏幕上看到的动作一样。
- 从上往下看的猫：一根 15 节的「脊椎」从鼻尖到尾根，跟着头走；尾巴、四只爪子另算。屏幕上每个格子先判断
  落在头、耳朵、身体、尾巴、爪子还是胡须上，再画成一个带字符的方块。眼睛和鼻子各占一格，单独盖上去，
  转头时不会忽大忽小。花纹贴在身体上，猫一弯，条纹跟着弯。
- 两只猫照着家里的两只美国短毛猫画：都是银色经典虎斑，背上三道纹、肩上一对蝴蝶纹、两侧各一个圆圈纹、额头一个 M，
  尾巴一节一节到黑色的尾尖。一只全身银灰；另一只个头大些，背上的深色纹更重，口鼻、胸口、肚子和爪子是白的。
- 两只性格不一样。全银色那只活泼、贪吃：少睡多跑，常突然横冲直撞；饿得快、怎么吃都不饱，
  隔着整个页面也能发现小鱼干，睡着了听到落地声也会爬起来，总是第一个冲过去，吃完还要到处闻。
  白肚皮那只粘人、爱玩：鼠标在页面上停下来，她会走过来坐在旁边抬头看着、慢慢眨眼，鼠标挪开了也跟过去；
  爱跟着另一只走，坐下睡觉都挨着她；看见激光点几乎都要追，追得最久，也最爱扑另一只、和她扭打。
- 坐下时身子收短、后腿往两边鼓；趴着把爪子收起来；睡觉蜷成一团、尾巴绕过来，会冒出 z。
  走路有步态，跑起来换成奔跑的节奏，走过的地方留下一串淡淡的脚印。
- 每只猫性格不同，在溜达、远游、坐着东张西望、舔爪洗脸、揣手趴着、蜷着睡觉、跟着别的猫之间切换；
  困了才睡，睡醒常伸个懒腰。坐、趴、睡之前会先找块空地，不往文字上躺，也不压着别的猫。
- 鼠标是激光点：附近醒着的猫会扭头看；感兴趣的会跑过去，靠近了压低身子、屁股左右扭，然后扑上去，
  按住了还要拍两下。同时最多两只在追，其余的在旁边看。玩一阵会腻，过一会儿再来。
- 丢小鱼干：听到落地声，饿的猫先跑来，吃饱的慢悠悠或者干脆不理，睡着的不一定醒。吃的时候低头嚼一会儿，
  吃完在附近闻来闻去找还有没有。
- 两只猫碰到一起：迎面就碰碰鼻子，之后可能扑上去追、扭打成一团，或者各走各的；并排就比赛跑；
  一前一后，后面那只会追上去或者跟着走。偶尔还会突然发疯似的横穿整个页面。
  跑太快撞到正在休息的猫，会把它吓得炸毛跳开。
- 系统开了「减弱动态效果」时猫动得更慢，投喂照常；高对比度（强制颜色）模式下不显示。

## 文件

| 文件 | 内容 |
|---|---|
| `src/ascii-cat.js` | 引擎：地面、脚印和小鱼干、激光点、渲染、主题切换、`mount()`、`<ascii-cat>` |
| `src/cat.js` | 猫 |
| `src/util.js` | 公用的数学函数 |
| `index.html` | 单页模板 |
| `favicon.svg` | 模板的网页图标 |
| `demo.webp` | README 里的演示动图 |
| `examples/embed.html` | 嵌入示例 |
| `fonts/` | 模板用的 Geist Mono 字体 |

浏览器要支持 ES 模块、自定义元素和 `ResizeObserver`，模板还用到 CSS `color-mix()`。近几年的主流浏览器都没问题。

## 致谢

改自 [stqfdyr/ascii-pond](https://github.com/stqfdyr/ascii-pond)（锦鲤池塘），引擎、渲染和模板都来自那里。
灵感来自 [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks)。

## 许可证

MIT，见 [`LICENSE`](LICENSE)。附带的 Geist Mono 字体是 SIL OFL 1.1 许可，见 [`fonts/GEIST-LICENSE`](fonts/GEIST-LICENSE)。
