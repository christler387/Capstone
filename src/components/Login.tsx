import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LoginShowcase } from './LoginShowcase';
import { SessionNoticeDialog } from './SessionNoticeDialog';
import { PasswordResetDialog } from './PasswordResetDialog';
import logoMark from '../assets/logo-mark.webp';
import logoMarkDark from '../assets/logo-mark-dark.webp';

interface LoginProps {
  onLoginSuccess: (username: string, role: 'admin' | 'staff', email?: string, phone?: string, emailVerified?: boolean) => void;
  notice?: string | null;
}

export const Login: React.FC<LoginProps> = ({ onLoginSuccess, notice }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isResetOpen, setIsResetOpen] = useState(false);
  const [isNoticeOpen, setIsNoticeOpen] = useState(Boolean(notice));
  const [isLoading, setIsLoading] = useState(false);
  const closeNotice = useCallback(() => setIsNoticeOpen(false), []);

  // Open the notice again whenever a new one arrives (for example, another timeout).
  useEffect(() => {
    setIsNoticeOpen(Boolean(notice));
  }, [notice]);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const inputUser = username.trim();

    if (!inputUser || !password.trim()) {
      setError('Please fill in all fields.');
      return;
    }

    setIsLoading(true);

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: inputUser, password }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data?.error || 'Invalid login details.');
      }

      onLoginSuccess(data.username || inputUser, data.role, data.email, data.phone, Boolean(data.emailVerified));
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Unable to log in right now.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-shell">
      {isResetOpen && <PasswordResetDialog onClose={() => setIsResetOpen(false)} />}
      <div className="brand-lockup" aria-label="Skyrun brand">
        <picture>
          <source srcSet={logoMarkDark} media="(prefers-color-scheme: dark)" />
          <img src={logoMark} alt="" className="login-logo-mark" />
        </picture>
        <span className="brand-wordmark">SKYRUN</span>
      </div>

      <div className="login-panel">

        <h1 className="login-title">Welcome back</h1>
        <p className="login-subtitle">Sign in to manage inventory and stock.</p>

        {error && (
          <div className="login-alert">
            <i className="bx bx-error-circle" aria-hidden="true"></i>
            {error}
          </div>
        )}

        {notice && isNoticeOpen && (
          <SessionNoticeDialog message={notice} onClose={closeNotice} />
        )}

        <form noValidate onSubmit={handleLogin} className="login-form">
          <div className="input-block">
            <label htmlFor="username">Username</label>
            <input
              type="text"
              id="username"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  passwordInputRef.current?.focus();
                }
              }}
              disabled={isLoading}
              required
            />
          </div>

          <div className="input-block">
            <label htmlFor="password">Password</label>
            <div className="password-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                id="password"
                placeholder="Password"
                ref={passwordInputRef}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword(!showPassword)}
                title={showPassword ? 'Hide Password' : 'Show Password'}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                <i className={`bx ${showPassword ? 'bx-hide' : 'bx-show'}`} aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <button type="button" className="login-forgot" onClick={() => setIsResetOpen(true)}>
            Forgot password?
          </button>

          <button type="submit" className="login-button" disabled={isLoading}>
            {isLoading ? (
              <>
                <i className="bx bx-loader-alt bx-spin" aria-hidden="true"></i>
                <span>Verifying...</span>
              </>
            ) : (
              <span>Sign in</span>
            )}
          </button>
        </form>
      </div>

      <LoginShowcase />
    </div>
  );
};
