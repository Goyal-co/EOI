"use client";

import { useEffect, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, LoadingSkeleton, PageHeader, useToast } from "@goyal/ui";
import { Lock, User } from "lucide-react";
import { useSession } from "next-auth/react";

interface Account {
  id: string;
  name: string | null;
  email: string;
  role: string;
  status: string;
}

export default function AdminAccountPage() {
  const { update } = useSession();
  const { addToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    fetch("/api/admin/account")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not load account");
        setAccount(data);
        setName(data.name || "");
      })
      .catch((e) => addToast({ type: "error", title: "Account unavailable", message: (e as Error).message }))
      .finally(() => setLoading(false));
  }, [addToast]);

  const saveName = async () => {
    setSavingName(true);
    try {
      const res = await fetch("/api/admin/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save name");
      setAccount(data);
      await update?.({ name: data.name });
      addToast({ type: "success", title: "Name updated" });
    } catch (e) {
      addToast({ type: "error", title: "Save failed", message: (e as Error).message });
    } finally {
      setSavingName(false);
    }
  };

  const savePassword = async () => {
    setSavingPassword(true);
    try {
      const res = await fetch("/api/admin/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not change password");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      addToast({ type: "success", title: "Password updated" });
    } catch (e) {
      addToast({ type: "error", title: "Password change failed", message: (e as Error).message });
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) return <div className="max-w-2xl space-y-6"><LoadingSkeleton rows={6} /></div>;
  if (!account) return null;

  const roleLabel = account.role === "CP_MANAGER" ? "CP Manager" : "Administrator";

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="My account"
        description="Update your name and password for the admin portal"
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <User className="h-5 w-5 text-[#2563EB]" /> Profile
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input label="Email" value={account.email} disabled />
          <Input label="Role" value={roleLabel} disabled />
          <div className="flex justify-end">
            <Button loading={savingName} onClick={saveName} disabled={name.trim().length < 2}>
              Save name
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-[#2563EB]" /> Change password
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input label="Current password" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          <Input label="New password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          <p className="-mt-2 text-xs text-muted-foreground">Use at least 8 characters, including a letter and a number.</p>
          <Input label="Confirm new password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          {confirmPassword && newPassword !== confirmPassword && (
            <p role="alert" className="-mt-2 text-xs text-red-600">The new passwords do not match.</p>
          )}
          <div className="flex justify-end">
            <Button
              loading={savingPassword}
              onClick={savePassword}
              disabled={
                !currentPassword
                || newPassword.length < 8
                || !/[A-Za-z]/.test(newPassword)
                || !/\d/.test(newPassword)
                || newPassword !== confirmPassword
              }
            >
              Update password
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
