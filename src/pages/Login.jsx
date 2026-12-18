import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogIn, Mail, Loader2 } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";
import LegacyAccountBridge from "@/components/mg/LegacyAccountBridge";
import PasswordVisibilityInput from "@/components/mg/PasswordVisibilityInput";
import { SOCIAL_LOGIN_PROVIDERS } from "@/components/mg/SocialLoginSection";
import { safeReturnTo } from "@/lib/authReturnTo";
import { useSocialProviders, needsBrowserApproval, rememberSocialDestination } from "@/lib/useSocialProviders";
import { isAndroidMobileRuntime } from "@/components/mg/runtimePlatform";
import { isNativeFireTvPlayerAvailable, openNativeFireTvExternalUrl } from "@/components/mg/nativeFireTvBridge";
import { useAuth } from "@/lib/AuthContext";

const FIRE_TV_RE = /(?:AFT[A-Z0-9]*|Fire TV|AmazonWebAppPlatform|Silk)/i;

const isFireTv = () =>
  typeof navigator !== "undefined" &&
  FIRE_TV_RE.test(String(navigator.userAgent || ""));

const isSelectKey = (event) => {
  const key = String(event?.key || event?.code || "");
  const code = Number(event?.keyCode || event?.which || 0);

  return (
    key === "Enter" ||
    key === "NumpadEnter" ||
    key === "Select" ||
    key === "Accept" ||
    code === 13 ||
    code === 23 ||
    code === 66
  );
};

export default function Login() {
  const { continueAsGuest } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState(null);
  const { availableProviders, socialStatus, retrySocial } = useSocialProviders();
  const choices = SOCIAL_LOGIN_PROVIDERS.filter(({ id }) => availableProviders[id]);
  const [deviceLogin, setDeviceLogin] = useState(null);
  const [deviceLoginMessage, setDeviceLoginMessage] = useState("");
  const nativeMediaGodApp = isNativeFireTvPlayerAvailable() || needsBrowserApproval();
  const socialStartInProgressRef = useRef(false);

  // Retrying a cancelled browser approval should still return to the code
  // form. Only the fixed device-login path can be restored across OAuth.
  const [returnTo] = useState(() => {
    if (new URLSearchParams(window.location.search).has("social_error")) {
      try {
        if (window.sessionStorage.getItem("mg:social-return-path") === "/device-login") return "/device-login";
      } catch { /* Use the validated URL below. */ }
    }
    return safeReturnTo();
  });
  useEffect(() => {
    const resetOnReturn = event => {
      if (!event.persisted) return;
      socialStartInProgressRef.current = false;
      setSocialLoading(null);
      retrySocial();
    };
    window.addEventListener("pageshow", resetOnReturn);
    return () => window.removeEventListener("pageshow", resetOnReturn);
  }, [retrySocial]);
  useEffect(() => {
    const socialError = new URLSearchParams(window.location.search).get("social_error");
    if (!socialError) return;
    const messages = {
      cancelled: "Social sign-in cancelled.",
      invalid_session: "Social sign-in expired. Please try again.",
      not_configured: "That social provider has not been connected yet.",
      unavailable: "Social sign-in couldn't be completed. Please try again."
    };
    setError(messages[socialError] || "Social sign-in couldn't be completed.");
    const destination = returnTo === "/device-login" ? "?returnTo=%2Fdevice-login" : "";
    window.history.replaceState(window.history.state, "", window.location.pathname + destination);
  }, [returnTo]);
  const googleButtonRef = useRef(null);
  const fireTv = isFireTv();

  useEffect(() => {
    if (!fireTv || socialStatus === "loading") return;
    const current = document.activeElement;
    // Do not steal focus while a viewer is typing or navigating the form.
    if (current && current !== document.body && current.id !== "email") return;
    if (current instanceof HTMLInputElement && current.value) return;
    const target = googleButtonRef.current || document.getElementById("email");
    target?.focus();
  }, [fireTv, socialStatus]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    // Android WebView / password managers can fill the native DOM input
    // without dispatching React's onChange event. In that case the password
    // looks filled on screen, but the old useState value is blank or stale.
    // Read the real form controls at submit time instead. Never trim/modify
    // the password; the backend normalises only the email address.
    const fields = new FormData(e.currentTarget);
    const submittedEmail = String(fields.get("email") ?? email);
    const submittedPassword = String(fields.get("password") ?? password);
    if (!submittedEmail.trim() || !submittedPassword) {
      setError("Please enter your email and password. If Android filled an old password, clear the field and type your new one.");
      return;
    }
    setLoading(true);
    try {
      await base44.auth.loginViaEmailPassword(submittedEmail, submittedPassword);
      window.location.href = returnTo;
    } catch (err) {
      setError(err?.status === 401
        ? "Email or password not recognised. If the website accepts your new password, clear the phone's saved password and type it manually using the eye icon. You do not need a new account."
        : err.message || "Could not sign in");
    } finally {
      setLoading(false);
    }
  };

  // Google/other providers reject sign-in inside embedded Android WebViews.
  // The installed phone and Fire TV APKs can instead display a device code,
  // then accept an independently authenticated website session. Nothing
  // changes to existing email/password sign-in or saved Real-Debrid tokens.
  useEffect(() => {
    if (!deviceLogin?.device_token) return undefined;
    let alive = true;
    let checking = false;
    const expiresAt = Date.now() + (deviceLogin.expires_in || 600) * 1000;
    const expire = message => {
      alive = false;
      setDeviceLogin(null);
      setDeviceLoginMessage("");
      setError(message);
    };
    const poll = async () => {
      if (!alive || checking) return;
      if (Date.now() >= expiresAt) {
        expire("This code has expired. Select a sign-in method to get a new one.");
        return;
      }
      checking = true;
      try {
        const status = await base44.auth.pollDeviceSocialLogin(deviceLogin.device_token);
        if (!alive) return;
        if (status?.status === "approved") {
          try {
            base44.auth.completeDeviceSocialLogin(status);
          } catch (error) {
            expire(error.message);
            return;
          }
          alive = false;
          window.location.replace(returnTo);
        } else {
          setDeviceLoginMessage("Waiting for approval in your browser…");
        }
      } catch (err) {
        if (!alive) return;
        if ([400, 401, 410].includes(err?.status)) {
          expire("This code has expired. Select a sign-in method to get a new one.");
        } else {
          setDeviceLoginMessage("Connection interrupted. Retrying automatically…");
        }
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(poll, 3000);
    window.addEventListener("online", poll);
    window.addEventListener("focus", poll);
    void poll();
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("online", poll);
      window.removeEventListener("focus", poll);
    };
  }, [deviceLogin, returnTo]);

  const handleSocial = async (provider) => {
    // Fire TV D-pad Select sometimes sends both keydown and click.
    if (socialStartInProgressRef.current || deviceLogin) return;
    socialStartInProgressRef.current = true;
    setError("");
    setDeviceLoginMessage("");
    setSocialLoading(provider);
    try {
      if (!availableProviders[provider]) throw new Error("This sign-in provider is not connected yet.");
      if (nativeMediaGodApp) {
        const device = await base44.auth.startDeviceSocialLogin(provider);
        if (!device?.device_token || !/^[A-HJ-NP-Z2-9]{8}$/.test(device.user_code || "")) {
          throw new Error("Media God could not create a device code. Please try again.");
        }
        setDeviceLogin(device);
        setDeviceLoginMessage("Waiting for approval in your normal browser…");
        setSocialLoading(null);
        socialStartInProgressRef.current = false;
        return;
      }
      rememberSocialDestination(returnTo);
      base44.auth.loginWithProvider(provider, window.location.origin);
    } catch (err) {
      socialStartInProgressRef.current = false;
      setSocialLoading(null);
      setError(err?.message || `Could not start ${provider} sign-in`);
    }
  };

  const handleSkip = () => {
    continueAsGuest();
    window.location.replace("/");
  };

  const handleGoogleRemoteKey = (event) => {
    if (!fireTv || !isSelectKey(event)) return;

    event.preventDefault();
    event.stopPropagation();
    handleSocial("google");
  };

  if (deviceLogin) {
    return (
      <AuthLayout icon={LogIn} title="Approve this device" subtitle="Keep this screen open until sign-in finishes.">
        <div role="status" className="space-y-4 text-center">
          <p className="text-sm leading-6">On your phone or computer, open
            {" "}<strong>www.underworldhub.co.uk/device-login</strong> in your browser.
            Sign in with {SOCIAL_LOGIN_PROVIDERS.find(p => p.id === deviceLogin.provider)?.label || "your account"} and enter this code.</p>
          <p className="select-all font-mono text-3xl font-bold tracking-[0.20em]" aria-label="Eight-character device code">
            {deviceLogin.user_code}
          </p>
          <p className="text-xs text-muted-foreground">Code expires after 10 minutes. Only approve a device you recognise.</p>
          {isAndroidMobileRuntime() && typeof window.MediaGodNative?.openExternalUrl === "function" && (
            <Button type="button" onClick={() => {
              if (!openNativeFireTvExternalUrl("https://www.underworldhub.co.uk/device-login")) {
                setDeviceLoginMessage("Open the address above in your browser.");
              }
            }}>Open in browser</Button>
          )}
          <p className="text-sm">{deviceLoginMessage}</p>
          <Button type="button" variant="outline" onClick={() => {
            setDeviceLogin(null);
            setDeviceLoginMessage("");
          }}>Cancel</Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      icon={LogIn}
      title="Welcome back"
      subtitle={returnTo === "/device-login" ? "Sign in to approve the code shown on your device." : "Sign in to Media God to sync your watchlist and viewing history."}
      footer={
        <>
          Don’t have a Media God account yet?{" "}
          <Link
            to={"/register" + (returnTo !== "/" ? "?returnTo=" + encodeURIComponent(returnTo) : "")}
            className="text-primary font-medium hover:underline"
          >
            Create an Underworld Hub account
          </Link>
        </>
      }
    >
      {socialStatus === "loading" && <p role="status" className="mb-4 text-sm">Checking sign-in methods…</p>}
      <div className="grid grid-cols-1 gap-2 mb-4">
        {choices.map(({ id, label, Icon }, index) => (
          <Button
            key={id}
            ref={index === 0 ? googleButtonRef : undefined}
            variant="outline"
            className="w-full h-12 text-sm font-medium"
            onClick={() => handleSocial(id)}
            onKeyDown={id === "google" ? handleGoogleRemoteKey : undefined}
            autoFocus={fireTv && index === 0}
            disabled={socialLoading !== null || !availableProviders[id]}
            data-mg-fire-tv-auth-primary={index === 0 && availableProviders[id] ? "true" : undefined}
          >
            {socialLoading === id ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Icon className="w-5 h-5 mr-2" />
            )}
            Continue with {label}
          </Button>
        ))}
      </div>

      {!nativeMediaGodApp && choices.length > 1 && (
        <p className="mb-4 text-sm text-muted-foreground">
          Use the same sign-in method as before to keep your saved data. You can link another method in Settings.
        </p>
      )}
      {socialStatus !== "loading" && choices.length === 0 && (
        <div role="status" className="mb-4 text-sm">
          <p>Social sign-in is temporarily unavailable. You can use your email below.</p>
          <Button type="button" variant="outline" className="mt-3 w-full" onClick={retrySocial}>Retry social sign-in</Button>
        </div>
      )}
      <div className="relative mb-6">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-card px-3 text-muted-foreground">or</span>
        </div>
      </div>

      {new URLSearchParams(window.location.search).get("reset") === "success" && (
        <p role="status" className="mb-4 rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm text-foreground">Password updated. Please sign in using your new password and the email address that received the reset link.</p>
      )}
      {error && (
        <div role="alert" className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              autoFocus={!fireTv}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="pl-10 h-12"
              required
            />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-xs text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <PasswordVisibilityInput
            id="password"
            name="password"
            label="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <Button type="submit" className="w-full h-12 font-medium" disabled={loading}>
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Logging in...
            </>
          ) : (
            "Log in"
          )}
        </Button>
      </form>

      <div className="mt-4 border-t border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          className="w-full h-11 font-medium"
          onClick={handleSkip}
        >
          Skip for now
        </Button>
        <p className="mt-1 text-center text-xs text-muted-foreground">
          We'll remember this on this device. You can sign in later from Settings.
        </p>
      </div>
      <LegacyAccountBridge mode="login" />
      <div className="mt-4 text-center"><Link to="/support" className="text-sm font-medium text-primary hover:underline">Need help? Contact Media God Support</Link></div>
    </AuthLayout>
  );
}
