import { Outlet } from "react-router-dom";
import { useShoppingSync } from "@/features/shopping/use-shopping";
import NavBar from "./nav-bar";
import PullToRefresh from "./pull-to-refresh";

export default function MainLayout() {
  useShoppingSync();
  return (
    <div className="bg-background text-foreground min-h-svh">
      <NavBar />
      <PullToRefresh />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
