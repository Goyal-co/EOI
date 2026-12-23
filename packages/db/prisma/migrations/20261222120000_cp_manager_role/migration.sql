-- CP Manager: admin-portal staff with operational access and no delete rights
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'CP_MANAGER';
