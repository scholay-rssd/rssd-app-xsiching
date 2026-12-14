// 网站版的访问统计：和站上文章页用的是同一组 Google Analytics / Microsoft Clarity 目的地
// （rssd-sites 的 analytics.json），加载方式也照引擎的 installSiteAnalytics 写。
// 首页换成应用之后，统计不能断。
//
// 只在正式域名上加载：本机开发、预览地址上都不发。Clarity 会录下页面内容，
// 入口页的 #root 上标了 data-clarity-mask，问卦的文字不会被录下来。
import site from './site.json'

const VALID = {
  clarityProjectId: /^[a-z0-9]+$/,
  googleMeasurementId: /^G-[A-Z0-9]+$/,
}

export function analyticsTargets(config = site) {
  const { clarityProjectId, googleMeasurementId } = config?.analytics || {}
  if (typeof config?.origin !== 'string' || !/^https:\/\/[a-z0-9.-]+$/.test(config.origin)) return null
  if (typeof clarityProjectId !== 'string' || !VALID.clarityProjectId.test(clarityProjectId)) return null
  if (typeof googleMeasurementId !== 'string' || !VALID.googleMeasurementId.test(googleMeasurementId)) return null
  return { origin: config.origin, clarityProjectId, googleMeasurementId }
}

export function installSiteAnalytics(win = window, config = site) {
  const targets = analyticsTargets(config)
  if (!targets || win.location.origin !== targets.origin || win.rssdAnalyticsLoaded) return false
  win.rssdAnalyticsLoaded = true
  const doc = win.document

  const loadScript = (src) => {
    const script = doc.createElement('script')
    script.async = true
    script.src = src
    doc.head.appendChild(script)
  }

  win.dataLayer = win.dataLayer || []
  // gtag 要的是 arguments 对象本身，不能换成数组
  win.gtag = win.gtag || function gtag() { win.dataLayer.push(arguments) }
  win.gtag('js', new Date())
  win.gtag('config', targets.googleMeasurementId)
  loadScript('https://www.googletagmanager.com/gtag/js?id=' + targets.googleMeasurementId)

  win.clarity = win.clarity || function clarity() {
    (win.clarity.q = win.clarity.q || []).push(arguments)
  }
  win.clarity('set', 'site', win.location.hostname)
  const startClarity = () => loadScript('https://www.clarity.ms/tag/' + targets.clarityProjectId)
  if (win.requestIdleCallback) win.requestIdleCallback(startClarity, { timeout: 4000 })
  else win.setTimeout(startClarity, 0)
  return true
}
