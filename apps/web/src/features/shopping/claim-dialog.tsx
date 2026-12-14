import {
  MAX_LISTS_PER_CLAIM,
  type ClaimInput,
  type ClaimResult,
  type ListSummary,
} from "@pantry/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { useIsOnline } from "@/hooks/use-is-online";
import { claimedSessions, MUTATION } from "@/lib/mutations";

/**
 * Confirms which lists the user takes on, then claims them (online only).
 * To start, the lists come chosen and are only named; to add lists to a
 * trip under way, they are chosen here, up to what a trip may hold.
 */
export default function ClaimDialog({
  open,
  onOpenChange,
  lists,
  mode,
  room = MAX_LISTS_PER_CLAIM,
  counts,
  onClaimed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lists: readonly ListSummary[];
  mode: "start" | "add";
  /** How many more lists the trip may take. */
  room?: number;
  /** Items still to buy per list, shown beside each name once known. */
  counts?: ReadonlyMap<string, number | undefined>;
  onClaimed: (results: ClaimResult[]) => void;
}) {
  const { t } = useTranslation();
  const online = useIsOnline();
  const claim = useAppMutation<ClaimInput, ClaimResult[]>(
    MUTATION.shoppingClaim,
  );
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [allHeld, setAllHeld] = useState(false);

  const chosen =
    mode === "start" ? lists : lists.filter((list) => picked.has(list.id));

  const toggle = (listId: string, on: boolean) => {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(listId);
      else next.delete(listId);
      return next;
    });
  };

  const confirm = () => {
    setAllHeld(false);
    claim.mutate(
      { listIds: chosen.map((list) => list.id) },
      {
        onSuccess: (results) => {
          if (claimedSessions(results).length === 0) {
            setAllHeld(true);
            return;
          }
          onOpenChange(false);
          onClaimed(results);
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setAllHeld(false);
          setPicked(new Set());
        }
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "start"
              ? t("feature.shopping.claim.title")
              : t("feature.shopping.claim.titleAdd")}
          </DialogTitle>
          <DialogDescription>
            {t("feature.shopping.claim.note")}
          </DialogDescription>
        </DialogHeader>

        {mode === "start" ? (
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">
              {t("feature.shopping.claim.description")}
            </span>
            <ul className="list-inside list-disc">
              {lists.map((list) => (
                <li key={list.id}>
                  <span className="font-medium">{list.name}</span>
                  {counts?.get(list.id) !== undefined && (
                    <span className="text-muted-foreground">
                      {" · "}
                      {t("feature.shopping.toBuy", {
                        count: counts.get(list.id),
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : lists.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("feature.shopping.noMoreLists")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {lists.map((list) => {
              const on = picked.has(list.id);
              return (
                <li key={list.id}>
                  <label className="flex items-center gap-3 text-sm">
                    <Checkbox
                      checked={on}
                      disabled={!on && picked.size >= room}
                      onCheckedChange={(next) => toggle(list.id, next)}
                    />
                    {list.name}
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {allHeld && (
          <p className="text-sm text-destructive">
            {t("feature.shopping.claim.allHeld")}
          </p>
        )}
        {!online && (
          <p className="text-sm text-muted-foreground">
            {t("feature.shopping.needsNetwork")}
          </p>
        )}

        <DialogFooter>
          <DialogClose>{t("feature.shopping.claim.cancel")}</DialogClose>
          <Button
            disabled={!online || chosen.length === 0 || claim.isPending}
            onClick={confirm}
          >
            {claim.isPending && <Spinner data-icon="inline-start" />}
            {mode === "start"
              ? t("feature.shopping.claim.confirm")
              : t("feature.shopping.claim.confirmAdd")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
