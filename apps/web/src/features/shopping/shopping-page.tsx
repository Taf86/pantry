import type { ClaimResult } from "@pantry/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import ErrorPage from "@/components/errors/error-page";
import Loader from "@/components/loader";
import { meId } from "@/lib/shopping-cache";
import { useLists } from "../lists/common/use-lists";
import ChooseLists from "./choose-lists";
import ShoppingNotices from "./shopping-notices";
import ShoppingTrip from "./shopping-trip";
import { useOwnSessions } from "./use-shopping";

type Held = Extract<ClaimResult, { status: "held" }>;

/** Navigation state of the navbar's quick action: confirm at once. */
export interface ShoppingLocationState {
  quickClaim?: boolean;
}

/**
 * The shopping mode: the lists to take on (S1) until the user has open
 * sessions, then the trip itself (S3). One route, so the push about an
 * interrupted session always lands where its notice is.
 */
export default function ShoppingPage() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const lists = useLists();
  const sessions = useOwnSessions();
  const me = meId(client);
  const [held, setHeld] = useState<readonly Held[]>([]);

  // Each quick action asks again, even from this page: a new chooser opens
  // the confirmation at once. The state is then cleared, so that a reload
  // does not ask.
  const quickClaim =
    (location.state as ShoppingLocationState | null)?.quickClaim === true;
  const [quickKey, setQuickKey] = useState<string | null>(null);
  if (quickClaim && quickKey !== location.key) setQuickKey(location.key);
  useEffect(() => {
    if (quickClaim) void navigate(".", { replace: true, state: null });
  }, [quickClaim, navigate]);

  const onClaimed = (results: ClaimResult[]) => {
    setHeld(results.filter((r): r is Held => r.status === "held"));
  };

  if (lists.isPending) return <Loader />;
  if (lists.isError) {
    return (
      <ErrorPage
        title={t("feature.lists.index.loadFailedTitle")}
        description={t("feature.lists.index.loadFailed")}
      />
    );
  }
  // Offline with nothing kept: the query waits for the network, shop or not.
  if (sessions.data === undefined && sessions.fetchStatus === "fetching") {
    return <Loader />;
  }

  const open = sessions.data ?? [];
  // Once on the trip the quick action is spent: ending it must not reopen
  // the confirmation when the chooser comes back.
  if (open.length > 0 && !quickClaim && quickKey !== null) setQuickKey(null);
  const notices = (
    <ShoppingNotices
      held={held}
      onDismissHeld={(listId) =>
        setHeld((current) => current.filter((r) => r.listId !== listId))
      }
    />
  );

  if (open.length > 0) {
    return (
      <div className="flex flex-col gap-4">
        {notices}
        <ShoppingTrip
          sessions={open}
          lists={lists.data}
          me={me}
          onClaimed={onClaimed}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-heading text-lg font-medium">
        {t("feature.shopping.title")}
      </h1>
      {notices}
      <ChooseLists
        key={quickKey ?? ""}
        lists={lists.data}
        me={me}
        autoOpen={quickKey !== null}
        onClaimed={onClaimed}
      />
    </div>
  );
}
