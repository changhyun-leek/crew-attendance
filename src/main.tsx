import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ThemeProvider } from './Theme'
import './styles.css'
import './keys.js' // 공통 단축키: F1 목록, F2 글자표, F3 검색, Alt+숫자 메뉴

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider><App /></ThemeProvider>
  </React.StrictMode>,
)
