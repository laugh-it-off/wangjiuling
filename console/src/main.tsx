import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

class ConsoleErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('console render error:', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="shell">
          <div className="error" style={{ margin: 24 }}>
            控制台页面出错：{this.state.error.message || String(this.state.error)}
            <button className="btn" style={{ marginLeft: 12 }} onClick={() => this.setState({ error: null })}>
              重试
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConsoleErrorBoundary>
      <App />
    </ConsoleErrorBoundary>
  </React.StrictMode>
)
