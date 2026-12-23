"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Input, useToast, AuthLayout } from "@goyal/ui";
import { ArrowLeft, Building2, FileText, Mail, Shield, Users } from "lucide-react";

const LOGIN_BG = "/images/auth/customer-login-bg.png";

export default function AdminForgotPasswordPage() {
  const router = useRouter();
  const { addToast } = useToast();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send the reset email. Check the email address and try again.");
      setSent(true);
      addToast({ type: "success", title: "Check your email", message: data.message });
    } catch (err) {
      addToast({
        type: "error",
        title: "Could not send reset email",
        message: err instanceof Error ? err.message : "Check your connection and try again.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      backgroundImage={LOGIN_BG}
      subtitle="Manage projects, EOIs, and channel partners"
      highlightSubtitle="channel partners"
      description=""
      features={[
        { icon: Building2, title: "Projects Management", description: "Create, update and manage all project information." },
        { icon: FileText, title: "EOI Oversight", description: "Track and manage EOIs across all projects." },
        { icon: Users, title: "Channel Partner Management", description: "Manage partners, access and performance." },
      ]}
      formCardTitle="Reset Password"
      formCardSubtitle="Enter your admin or CP Manager email"
      formCardIcon={Shield}
    >
      <Link href="/login" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6">
        <ArrowLeft className="h-4 w-4" />
        Back to login
      </Link>

      <div className="flex justify-center mb-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-50">
          <Mail className="h-8 w-8 text-blue-600" />
        </div>
      </div>

      {sent ? (
        <p className="text-sm text-muted-foreground text-center">
          If an account exists for <strong>{email}</strong>, you will receive a reset link shortly.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Button variant="gold" className="w-full" loading={loading} type="submit">
            Send Reset Link
          </Button>
        </form>
      )}

      <div className="mt-6 text-center">
        <Button variant="ghost" onClick={() => router.push("/login")}>Return to Login</Button>
      </div>
    </AuthLayout>
  );
}
