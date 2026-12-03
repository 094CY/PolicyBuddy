// origin: 094CY/PolicyBuddy
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'

import ErrorBoundary from './components/ErrorBoundary'

// 浏览器模式的全局错误留痕（不再依赖桌面壳）
window.onerror = (msg, _url, _line, _col, err) => {
  console.error('[PolicyBuddy] 未捕获错误', msg, err)
  return false
}
window.onunhandledrejection = (e: PromiseRejectionEvent) => {
  console.error('[PolicyBuddy] 未处理的 Promise 拒绝', e.reason)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>,
)
