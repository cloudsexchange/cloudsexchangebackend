export type AuthMode = "supabase" | "local";
export type UserRole = "user" | "admin" | "moderator";

export interface SessionUser {
  id: string;
  email: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  role: UserRole;
  authMode: AuthMode;
  createdAt: string;
}

export interface PublicProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  createdAt: string;
  followers: number;
  following: number;
  callouts: number;
  verifiedTrades: number;
  winRate: number | null;
}
