import { uuidv7, type ListItem, type ShoppingSession } from "@pantry/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { MUTATION, runListMutation } from "@/lib/mutations";

/**
 * S4: ends the sessions given, all of the trip's or one. Queued: the device
 * leaves the shop at once, offline too (§7.3).
 */
export default function EndDialog({
  open,
  onOpenChange,
  sessions,
  items,
  names,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: readonly ShoppingSession[];
  items: ReadonlyMap<string, readonly ListItem[]>;
  names: ReadonlyMap<string, string>;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const only = sessions.length === 1 ? sessions[0] : undefined;

  const end = () => {
    for (const session of sessions) {
      runListMutation(client, MUTATION.shoppingEnd, session.listId, {
        mutationId: uuidv7(),
        sessionId: session.id,
      });
    }
    onOpenChange(false);
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {only
              ? t("feature.shopping.end.titleOne", {
                  name: names.get(only.listId) ?? "",
                })
              : t("feature.shopping.end.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("feature.shopping.end.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-1 text-sm">
          {sessions.map((session) => {
            const of = items.get(session.listId) ?? [];
            const cart = of.filter((item) => item.checkedAt !== null).length;
            return (
              <li key={session.id} className="flex justify-between gap-4">
                <span className="truncate font-medium">
                  {names.get(session.listId)}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {t("feature.shopping.end.row", {
                    cart,
                    left: of.length - cart,
                  })}
                </span>
              </li>
            );
          })}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {t("feature.shopping.end.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction onClick={end}>
            {t("feature.shopping.end.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
