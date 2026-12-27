import { useEffect, useState } from 'react'
import { AlertTriangle, ArrowLeft, Github } from 'lucide-react'

export function GoogleIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  )
}

interface RegisterPageProps {
  onBackToHome: () => void
  onTryFree: () => void
  onOpenPrivacy: () => void
  onOpenTerms: () => void
  sessionUser?: { login: string; name?: string | null; avatar_url?: string } | null
}

export function RegisterPage({
  onBackToHome,
  onTryFree,
  onOpenPrivacy,
  onOpenTerms,
  sessionUser,
}: RegisterPageProps) {
  const [authError, setAuthError] = useState<string | null>(null)

  useEffect(() => {
    if (sessionUser) {
      window.history.pushState({}, '', '/dashboard')
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
  }, [sessionUser])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const err = params.get('auth_error')
    if (err) {
      if (err === 'google_denied' || err === 'github_denied' || err === 'access_denied') {
        setAuthError('Sign-in was canceled or access was denied. Try again or continue as guest.')
      } else if (err.includes('not_configured') || err.includes('config')) {
        setAuthError('This authentication provider is not configured on the server. Please choose another option or continue as guest.')
      } else {
        setAuthError('Authentication was not completed. Please try again or continue as guest.')
      }
    }
  }, [])

  return (
    <div className="cmAuthPage">
      <div className="cmAuthContainer">
        {/* 1. Back to home */}
        <button
          type="button"
          className="cmBackLink"
          onClick={onBackToHome}
          aria-label="Back to home"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to home</span>
        </button>

        {/* 2. Existing ARSENIC logo */}
        <button
          type="button"
          className="brand brandButton cmAuthBrand"
          onClick={onBackToHome}
          aria-label="Arsenic home"
        >
          <img className="brandLogo cmAuthLogo" src="/assets/arsenic-logo.svg" alt="Arsenic" />
        </button>

        {/* 3 & 4. Heading & subtitle */}
        <div className="cmAuthHeading">
          <h1 className="cmAuthTitle">Welcome to Arsenic.</h1>
          <p className="cmAuthSubtitle">Your developer intelligence workspace.</p>
        </div>

        {/* OAuth error notice */}
        {authError && (
          <div className="cmAuthError" role="alert">
            <AlertTriangle size={18} className="cmAuthErrorIcon" aria-hidden="true" />
            <p>{authError}</p>
          </div>
        )}

        {/* 5 & 6. Capsule OAuth buttons (GitHub primary, Google secondary) */}
        <div className="cmAuthActions">
          <a
            className="cmAuthBtn cmAuthBtnPrimary"
            href="/auth/github"
            id="register-github-btn"
          >
            <Github size={20} aria-hidden="true" />
            <span>Continue with GitHub</span>
          </a>

          <a
            className="cmAuthBtn cmAuthBtnSecondary"
            href="/auth/google"
            id="register-google-btn"
          >
            <GoogleIcon size={20} />
            <span>Continue with Google</span>
          </a>
        </div>

        {/* 7. Subtle OR separator */}
        <div className="cmDivider" role="separator" aria-label="Alternative access">
          <span className="cmDividerLine" />
          <span className="cmDividerLabel">OR</span>
          <span className="cmDividerLine" />
        </div>

        {/* 8. Continue as guest */}
        <button
          type="button"
          className="cmAuthBtn cmAuthBtnGuest"
          onClick={onTryFree}
          id="register-try-free-btn"
        >
          Continue as guest
        </button>

        {/* 9. Guest search allowance */}
        <p className="cmAuthAllowance">
          3 free guest searches without an account. Signed-in users are not subject to the guest search cap; API and service rate limits still apply.
        </p>

        {/* 10. Privacy Policy and Terms of Service links */}
        <div className="cmAuthLegal">
          <button type="button" className="cmAuthLegalLink" onClick={onOpenPrivacy}>
            Privacy Policy
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" className="cmAuthLegalLink" onClick={onOpenTerms}>
            Terms of Service
          </button>
        </div>
      </div>
    </div>
  )
}
