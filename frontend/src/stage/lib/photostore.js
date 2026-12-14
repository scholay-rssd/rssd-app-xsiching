// 图观缩略图的**本机缓存**。
//
// 权威那一份在服务端：图片走加密通道进对象存储（MinIO），库里 stored_objects
// 记一行索引，受同意闸与 30 天保留期约束，缘主可在账号设置里随时删、注销一并清除
// （见 backend/app/routers/vision.py）。所以这里存的不是孤本，丢了也不丢数据。
//
// 那为什么还要在本机留一张：
//   · 快——重进同一台机子的会话，缩略图直接出，不必为每张图再走一次鉴权媒体流；
//   · 省——对象存储的取件不用为「翻回去看一眼」而反复发生。
// 本机没命中就回服务端取（见 AgentHome 取回那段），换设备照样看得见。
//
// 只留**缩略图**（480px）而不是原图：气泡里就那么大，且万一这台机子给别人用了，
// 摊开的东西少一点。按当前视觉像素面积预算处理的上传版在服务端。
//
// 用 IndexedDB 而不是 localStorage：localStorage 只存字符串、配额约 5MB，
// 一张压缩过的手机照片 base64 之后就能把它撑满。

const DB_NAME = 'xj_photos'
const STORE = 'thumbs'
const KEEP = 60          // 最多留这么多张，超了从最旧的删起
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000  // 30 天

let dbPromise = null
// 「清空」发生过几次。putPhoto 在开头记下它，落盘前再比一次——
// 不一样就说明中途清过，这张不能再写进去。
//
// 为什么需要这个：存图那条链是 compressImageFile(...).then(putPhoto)，异步且没人等它。
// 缘主提交完图观、紧接着退出登录，clearPhotos 可能先跑完、压缩后落地——
// 一张人脸就留在了已登出的机子上。await 治不了（调用方本来就不等），计数器可以。
let epoch = 0

function open() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('无 IndexedDB')); return }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' }).createIndex('at', 'at')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }).catch((err) => { dbPromise = null; throw err })
  // 开库即打扫一次（见 sweep 的注释：只挂写入端等于永不打扫）
  dbPromise.then(() => sweep()).catch(() => {})
  return dbPromise
}

const tx = async (mode, run) => {
  const db = await open()
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode)
    const out = run(t.objectStore(STORE))
    t.oncomplete = () => resolve(out?.result ?? out)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

export function newPhotoKey() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`
}

/** 存一张缩略图。存不下（隐私模式、配额满）就安静地算了——
 *  它只是个缩略图，不该为它让整轮对话失败。 */
export async function putPhoto(key, blob) {
  if (!key || !blob) return
  const mine = epoch
  try {
    const db = await open()
    if (mine !== epoch) return   // 等 open 的工夫里清过了：这张不再属于这台机子
    await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite')
      t.objectStore(STORE).put({ key, blob, at: Date.now() })
      t.oncomplete = resolve
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error)
    })
    if (mine !== epoch) await clearPhotos()  // 落盘途中清的，补一刀
  } catch { /* 存不下就算了 */ }
}

/** 取回一张缩略图的 object URL；没有就返回空串（气泡照常显示，只是没有图）。 */
export async function getPhotoUrl(key) {
  if (!key) return ''
  try {
    const row = await tx('readonly', (store) => store.get(key))
    return row?.blob ? URL.createObjectURL(row.blob) : ''
  } catch {
    return ''
  }
}

/** 老的、多的，清掉。缘主的照片没有理由在这台机子上一直躺着。
 *
 * 在 open() 成功后跑一次，**不是**只在写入时跑：只挂写入端的话，
 * 缘主用过一次图观就再不用，30 天那条 TTL 永远不会触发，
 * 注释里写的「没有理由一直躺着」就成了一句空话。
 *
 * 只读键与时间戳（走 'at' 索引的游标），不把所有 blob 拉进内存——
 * 那可是几十张照片。
 */
async function sweep() {
  try {
    const db = await open()
    const rows = await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readonly')
      const out = []
      // 按时间倒序走游标：拿到的既是「第几新」也是「多旧」，两条规矩一趟走完
      const req = t.objectStore(STORE).index('at').openKeyCursor(null, 'prev')
      req.onsuccess = () => {
        const cur = req.result
        if (!cur) { resolve(out); return }
        out.push({ key: cur.primaryKey, at: cur.key })
        cur.continue()
      }
      t.onerror = () => reject(t.error)
    })
    const cutoff = Date.now() - MAX_AGE_MS
    const doomed = rows.filter((r, i) => i >= KEEP || r.at < cutoff).map((r) => r.key)
    if (doomed.length) await tx('readwrite', (store) => { doomed.forEach((k) => store.delete(k)) })
  } catch { /* 清不掉不影响使用 */ }
}

/** 退出登录时清空：这台机子不再是他的了。 */
export async function clearPhotos() {
  epoch += 1
  try {
    await tx('readwrite', (store) => { store.clear() })
  } catch { /* 忽略 */ }
}
