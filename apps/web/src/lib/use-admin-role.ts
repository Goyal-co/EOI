"use client";

import { useSession } from "next-auth/react";
import { isAdminStaff, isFullAdmin } from "@goyal/types";

export function useAdminRole() {
  const { data: session } = useSession();
  const role = session?.user?.role;
  return {
    role,
    isFullAdmin: isFullAdmin(role),
    isAdminStaff: isAdminStaff(role),
    canDelete: isFullAdmin(role),
  };
}
