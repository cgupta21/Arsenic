import { Component, type ReactNode } from 'react'

type Props = { children: ReactNode; chart?: boolean }

export class RouteBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    const { chart } = this.props
    return (
      <div className={chart ? 'error' : 'stateCard'} role="alert">
        <h3>{chart ? 'Weekly chart unavailable' : 'This page could not load'}</h3>
        <p>Reload to retry with the latest files.</p>
        <div className="stateCardActions">
          <button className="primaryBtn" onClick={() => window.location.reload()}>Reload page</button>
          <a className="ghostBtn" href="/">Return home</a>
        </div>
      </div>
    )
  }
}
