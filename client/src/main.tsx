import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { RouteBoundary } from './components/RouteBoundary'
import './styles.css'
import './landing.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><RouteBoundary><App /></RouteBoundary></React.StrictMode>
)