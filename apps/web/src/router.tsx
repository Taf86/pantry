import { RequestType } from "@pantry/shared";
import { createBrowserRouter, replace, RouterProvider } from "react-router-dom";
import Layout from "./components/layout/layout";
import LoginPage from "./features/auth/login-page";
import InvitePage from "./features/auth/invite-page";
import RequireAuth from "./components/guards/require-auth/require-auth";
import MainLayout from "./components/layout/main-layout";
import ListsPage from "./features/lists/lists-page/lists-page";
import RequireAdmin from "./components/guards/require-admin";
import UsersPage from "./features/admin/users/users-page";
import UserPage from "./features/admin/user-page";
import NotFoundPage from "./components/errors/not-found-page";
import RequireGuest from "./components/guards/require-guest";
import InvitesPage from "./features/admin/invites/invites-page";
import TenantsPage from "./features/admin/tenants/tenants-page";
import TenantPage from "./features/admin/tenants/tenant-page";
import RequestsPage from "./features/admin/requests/requests-page";
import AcceptRequestPage from "./features/admin/requests/accept-request-page";
import RequestPage from "./features/auth/request-page";
import RecentSessionsPage from "./features/shopping/history/recent-sessions-page";
import SessionDetailPage from "./features/shopping/history/session-detail-page";
import ShoppingPage from "./features/shopping/shopping-page";
// import PantriesPage from "./features/pantries/pantries-page";
import UnknownErrorPage from "./components/errors/unknown-error-page";
import RootLayout from "./components/layout/root-layout";
import ListPage from "./features/lists/list-page";
import ListMembersPage from "./features/lists/list-members-page/list-members-page";
import AddListMemberPage from "./features/lists/add-list-member-page";
import ListItemsPage from "./features/list-items/list-items-page";
import HomePage from "./features/home/home-page";

const router = createBrowserRouter([
  {
    element: <RootLayout />,
    errorElement: <UnknownErrorPage />,
    children: [
      {
        element: <RequireGuest />,
        children: [
          {
            element: <Layout />,
            children: [
              { path: "login", element: <LoginPage /> },
              {
                path: "signup",
                element: <RequestPage type={RequestType.signup} />,
              },
              {
                path: "reset",
                element: <RequestPage type={RequestType.reset_password} />,
              },
            ],
          },
        ],
      },

      {
        element: <RequireAuth />,
        children: [
          {
            element: <MainLayout />,
            children: [
              { index: true, element: <HomePage /> },
              { path: "lists", element: <ListsPage /> },
              { path: "lists/new", element: <ListPage /> },
              { path: "lists/:listId/edit", element: <ListPage /> },
              { path: "lists/:listId/members", element: <ListMembersPage /> },
              {
                path: "lists/:listId/members/add",
                element: <AddListMemberPage />,
              },
              { path: "list-items", element: <ListItemsPage /> },
              { path: "list-items/:listId", element: <ListItemsPage /> },
              { path: "shopping", element: <RecentSessionsPage /> },
              { path: "shopping/trip", element: <ShoppingPage /> },
              {
                path: "shopping/history/:sessionId",
                element: <SessionDetailPage />,
              },
              // { path: "pantries", element: <PantriesPage /> },
              {
                path: "admin",
                element: <RequireAdmin />,
                children: [
                  { index: true, loader: () => replace("/admin/users") },
                  { path: "users", element: <UsersPage /> },
                  { path: "users/create", element: <UserPage /> },
                  { path: "users/:userId", element: <UserPage /> },
                  { path: "tenants", element: <TenantsPage /> },
                  { path: "tenants/create", element: <TenantPage /> },
                  { path: "tenants/:tenantId", element: <TenantPage /> },
                  { path: "invites", element: <InvitesPage /> },
                  { path: "requests", element: <RequestsPage /> },
                  {
                    path: "requests/:requestId",
                    element: <AcceptRequestPage />,
                  },
                ],
              },
            ],
          },
        ],
      },

      {
        element: <Layout />,
        children: [
          { path: "invite/:token", element: <InvitePage /> },
          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);

export default function Router() {
  return <RouterProvider router={router} />;
}
