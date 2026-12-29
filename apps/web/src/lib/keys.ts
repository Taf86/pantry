import type {
  ListInvitesInput,
  ListRequestsInput,
  ListUsersInput,
} from "@pantry/shared";

export const keys = {
  me: () => ["me"] as const,
  lookups: () => ["catalog", "lookups"] as const,
  catalog: () => ["catalog", "products"] as const,
  lists: () => ["lists"] as const,
  list: (listId: string) => ["list", listId] as const,
  listMembers: (listId: string) => ["list", listId, "members"] as const,
  listItems: (listId: string) => ["list", listId, "items"] as const,
  listShopper: (listId: string) => ["list", listId, "shopper"] as const,

  /** This user's open shopping sessions, as this device knows them. */
  shoppingSessions: () => ["shopping", "sessions"] as const,
  /** Own sessions ended by others, until the user dismisses the notice. */
  shoppingNotices: () => ["shopping", "notices"] as const,

  /** Ended sessions with their purchases; also the prefix of each detail. */
  shoppingRecent: () => ["shopping", "recent"] as const,
  shoppingRecentSession: (sessionId: string) =>
    ["shopping", "recent", sessionId] as const,

  adminTenants: () => ["admin", "tenants"] as const,

  adminUsers: () => ["admin", "users"] as const,
  adminUsersList: (input: ListUsersInput) =>
    ["admin", "users", "list", input] as const,
  adminUser: (userId: string) => ["admin", "users", userId] as const,

  adminInvites: () => ["admin", "invites"] as const,
  adminInvitesList: (input: ListInvitesInput) =>
    ["admin", "invites", "list", input] as const,
  adminRequests: () => ["admin", "requests"] as const,
  adminRequestsList: (input: ListRequestsInput) =>
    ["admin", "requests", "list", input] as const,
  adminRequest: (requestId: string) =>
    ["admin", "requests", requestId] as const,
  invitePreview: (token: string) => ["invite", token] as const,
  pushConfig: () => ["push", "config"] as const,
} as const;
