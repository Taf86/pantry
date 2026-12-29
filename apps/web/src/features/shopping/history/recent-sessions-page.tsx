import { useIsMutating } from "@tanstack/react-query";
import { ChevronRightIcon, ShoppingCartIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import Loader from "@/components/loader";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { useIsOnline } from "@/hooks/use-is-online";
import { MUTATION } from "@/lib/mutations";
import EndTripButton from "../end-trip-button";
import ShoppingNotices from "../shopping-notices";
import { useOwnSessions } from "../use-shopping";
import SessionCaption from "./session-caption";
import { useRecentSessions } from "./use-recent-sessions";

/**
 * The shopping landing page: on to the shop, and what was bought lately. The
 * push about an interrupted session lands here, so its notice shows here too.
 */
export default function RecentSessionsPage() {
  const { t } = useTranslation();
  const online = useIsOnline();
  const sessions = useOwnSessions().data ?? [];
  const shopping = sessions.length > 0;
  const ending = useIsMutating({ mutationKey: [MUTATION.shoppingEnd] }) > 0;

  return (
    <div className="flex flex-col gap-4">
      <ShoppingNotices />
      <div className="flex gap-2">
        <Button
          className="flex-1 sm:flex-none"
          nativeButton={false}
          render={<Link to="/shopping/trip" />}
        >
          <ShoppingCartIcon data-icon="inline-start" />
          {shopping
            ? t("feature.shopping.history.continue")
            : t("feature.shopping.title")}
        </Button>
        {shopping && <EndTripButton sessions={sessions} />}
      </div>
      <h1 className="font-heading text-lg font-medium">
        {t("feature.shopping.history.title")}
      </h1>
      {ending && !online && (
        <p className="text-sm text-muted-foreground">
          {t("feature.shopping.history.pendingEnd")}
        </p>
      )}
      <RecentSessions />
    </div>
  );
}

function RecentSessions() {
  const { t } = useTranslation();
  const recent = useRecentSessions();

  if (recent.data === undefined) {
    if (recent.fetchStatus === "fetching") return <Loader />;
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            {t("feature.shopping.history.loadFailedTitle")}
          </EmptyTitle>
          <EmptyDescription>
            {t("feature.shopping.history.loadFailed")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  if (recent.data.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("feature.shopping.history.emptyTitle")}</EmptyTitle>
          <EmptyDescription>
            {t("feature.shopping.history.empty")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <ul className="divide-y border-y">
      {recent.data.map((session) => (
        <li key={session.id}>
          <Link
            to={`/shopping/history/${session.id}`}
            className="flex min-h-12 items-center gap-3 py-2 hover:bg-muted/50"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">
                {session.listName}
              </span>
              <SessionCaption session={session} />
            </span>
            <ChevronRightIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
