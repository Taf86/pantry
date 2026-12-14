import {
  MAX_LISTS_PER_CLAIM,
  type ClaimResult,
  type ListSummary,
} from "@pantry/shared";
import { useQueries } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { formReturnState } from "@/hooks/use-leave-form";
import { useIsOnline } from "@/hooks/use-is-online";
import { listItemsQuery } from "../lists/common/use-lists";
import ClaimDialog from "./claim-dialog";
import { isHeldByOther, shoppableLists } from "./shoppable";
import ShopperStatus from "./shopper-status";

/**
 * S1: the lists the user may shop, the free ones chosen to start with. The
 * items of every list are read here too, so the device has them all before
 * the shop's missing signal.
 */
export default function ChooseLists({
  lists,
  me,
  autoOpen,
  onClaimed,
}: {
  lists: readonly ListSummary[];
  me: string | null;
  /** Straight to the confirmation, as the navbar's quick action asks. */
  autoOpen: boolean;
  onClaimed: (results: ClaimResult[]) => void;
}) {
  const { t } = useTranslation();
  const online = useIsOnline();
  const shoppable = shoppableLists(lists);
  const free = shoppable.filter((list) => !isHeldByOther(list, me));

  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(free.slice(0, MAX_LISTS_PER_CLAIM).map((list) => list.id)),
  );
  const [open, setOpen] = useState(autoOpen && free.length > 0);

  const items = useQueries({
    queries: shoppable.map((list) => listItemsQuery(list.id)),
  });
  const toBuy = new Map(
    shoppable.map((list, at) => [
      list.id,
      items[at]?.data?.filter((item) => item.checkedAt === null).length,
    ]),
  );

  // Lists taken by others since they were picked no longer count.
  const chosen = free.filter((list) => picked.has(list.id));

  const toggle = (listId: string, on: boolean) => {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(listId);
      else next.delete(listId);
      return next;
    });
  };

  if (shoppable.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t("feature.shopping.noShoppableTitle")}</EmptyTitle>
          <EmptyDescription>
            {t("feature.shopping.noShoppable")}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            size="sm"
            nativeButton={false}
            render={<Link to="/lists/new" state={formReturnState} />}
          >
            <PlusIcon data-icon="inline-start" />
            {t("feature.lists.action.create")}
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {free.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("feature.shopping.allHeldTitle")}</EmptyTitle>
            <EmptyDescription>{t("feature.shopping.allHeld")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("feature.shopping.choose")}
        </p>
      )}

      <ul className="divide-y border-y">
        {shoppable.map((list) => {
          const held = isHeldByOther(list, me) ? list.activeSession : null;
          const on = !held && picked.has(list.id);
          const count = toBuy.get(list.id);
          return (
            <li key={list.id}>
              <label className="flex min-h-12 items-center gap-3 py-2">
                <Checkbox
                  checked={on}
                  disabled={
                    !!held || (!on && chosen.length >= MAX_LISTS_PER_CLAIM)
                  }
                  onCheckedChange={(next) => toggle(list.id, next)}
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-medium">
                    {list.name}
                  </span>
                  {held ? (
                    <ShopperStatus
                      session={held}
                      className="truncate text-xs text-muted-foreground"
                    />
                  ) : (
                    count !== undefined && (
                      <span className="text-xs text-muted-foreground">
                        {t("feature.shopping.toBuy", { count })}
                      </span>
                    )
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      {free.length > 0 && (
        <div className="flex flex-col items-stretch gap-2 sm:items-start">
          <Button
            disabled={!online || chosen.length === 0}
            onClick={() => setOpen(true)}
          >
            {t("feature.shopping.startCount", { count: chosen.length })}
          </Button>
          {!online && (
            <p className="text-xs text-muted-foreground">
              {t("feature.shopping.needsNetwork")}
            </p>
          )}
          {chosen.length >= MAX_LISTS_PER_CLAIM && (
            <p className="text-xs text-muted-foreground">
              {t("feature.shopping.maxLists", { count: MAX_LISTS_PER_CLAIM })}
            </p>
          )}
        </div>
      )}

      <ClaimDialog
        open={open}
        onOpenChange={setOpen}
        lists={chosen}
        counts={toBuy}
        mode="start"
        onClaimed={onClaimed}
      />
    </div>
  );
}
