"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useLanguage } from "@/components/app-shell";
import { PasswordInput } from "@/components/password-input";

export default function LoginPage() {
  const { language } = useLanguage();
  const ar = language === "ar";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!response.ok) {
        setError(response.status === 401 || response.status === 400 ? "credentials" : "server");
        return;
      }
      // Start a fresh document request so the new cookie is used instead of a prefetched anonymous route.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch (error) {
      console.error("Login request failed:", error);
      setError("server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto mt-8 w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-sm sm:mt-16 sm:p-8">
      <h1 className="text-2xl font-bold text-foreground">{ar ? "تسجيل الدخول" : "Sign in"}</h1>
      <p className="mt-2 text-sm text-muted">
        {ar ? "أدخل بيانات حسابك للمتابعة." : "Enter your account details to continue."}
      </p>
      <form onSubmit={submit} className="mt-6 space-y-5">
        <label className="block text-sm font-medium">
          {ar ? "اسم المستخدم" : "Username"}
          <input required autoComplete="username" maxLength={100} value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="mt-2 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-brand-gold" />
        </label>
        <PasswordInput label={ar ? "كلمة المرور" : "Password"} required autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 block w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground outline-brand-gold" />
        {error && <p role="alert" className="text-sm text-status-danger">
          {error === "credentials"
            ? (ar ? "اسم المستخدم أو كلمة المرور غير صحيحة، أو الحساب غير نشط." : "Invalid credentials or inactive account.")
            : (ar ? "تعذر تسجيل الدخول. حاول مرة أخرى." : "Unable to sign in. Please try again.")}
        </p>}
        <button disabled={busy} type="submit"
          className="w-full rounded-lg bg-brand-gold px-4 py-2 font-semibold text-brand-navy disabled:opacity-60">
          {busy ? (ar ? "جارٍ الدخول..." : "Signing in...") : (ar ? "دخول" : "Sign in")}
        </button>
      </form>
    </section>
  );
}
