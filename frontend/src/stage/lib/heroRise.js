// 首页立绘的底边贴着卡片、头顶向上溢出，上方要让出溢出的那一截（--agh-hero-rise）。
//
// 留白变了，英雄区的高度跟着变，立绘又跟着缩放，所以要量几次才稳。这里一口气量到稳定，
// 浏览器只画最后的结果；分几帧量的话，访客会看见立绘一跳一跳地落位。
//
// 这个函数会被原样写进入口页给静态首屏用（site/prerender.mjs），不能引用外面的变量。
export function settleHeroRise(hero, portrait) {
  const GAP = 10
  for (let i = 0; i < 12; i += 1) {
    const rise = Math.max(0, Math.ceil(hero.getBoundingClientRect().top - portrait.getBoundingClientRect().top))
    // 差一像素以内就算稳了：再改只会来回抖
    const now = parseFloat(hero.style.getPropertyValue('--agh-hero-rise')) || 0
    if (Math.abs(rise + GAP - now) <= 1) return
    hero.style.setProperty('--agh-hero-rise', `${rise + GAP}px`)
  }
}
