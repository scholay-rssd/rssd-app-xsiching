// 场景转场统一封装（重设计提案 §4.2）：
// 支持 View Transitions API 时用转场掩饰加载；不支持或用户偏好减少动效时直切。
import { useCallback } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'

// 包一段「切场景」的 DOM 变更：能演出就演出，不能就直切。
export function transitionScene(apply) {
  const reduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduced || typeof document.startViewTransition !== 'function') {
    apply()
    return
  }
  document.startViewTransition(() => {
    apply()
  })
}

// 场景导航钩子：路由跳转裹进转场；flushSync 保证新场景在快照前渲染完成。
export function useSceneNav() {
  const navigate = useNavigate()
  return useCallback((to) => {
    transitionScene(() => {
      flushSync(() => navigate(to))
    })
  }, [navigate])
}
