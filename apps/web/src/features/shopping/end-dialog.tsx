import { uuidv7, type ShoppingSession } from "@pantry/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { listItemsQuery, useLists } from "../lists/common/use-lists";

/** What ending a session settles: how much was taken, how much is left. */
const SessionRow = ({
  session,
  name,
}: {
  session: ShoppingSession;
  name: string;
}) => {
  const { t } = useTranslation();
  const items = useQuery(listItemsQuery(session.listId)).data;
  const cart = items?.filter((item) => item.checkedAt !== null).length ?? 0;
  return (
    <li className="flex justify-between gap-4">
      <span className="truncate font-medium">{name}</span>
      {items && (
        <span className="shrink-0 text-muted-foreground">
          {t("feature.shopping.end.row", { cart, left: items.length - cart })}
        </span>
      )}
    </li>
  );
};

/**
 * S4: ends the sessions given, all of the trip's or one. Queued: the device
 * leaves the shop at once, offline too (§7.3).
 */
export default function EndDialog({
  open,
  onOpenChange,
  sessions,
  onEnded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessions: readonly ShoppingSession[];
  onEnded?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const lists = useLists().data;
  const nameOf = (session: ShoppingSession) =>
    lists?.find((list) => list.id === session.listId)?.name ?? "";
  const only = sessions.length === 1 ? sessions[0] : undefined;

  const end = () => {
    for (const session of sessions) {
      runListMutation(client, MUTATION.shoppingEnd, session.listId, {
        mutationId: uuidv7(),
        sessionId: session.id,
      });
    }
    onOpenChange(false);
    onEnded?.();
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {only
              ? t("feature.shopping.end.titleOne", {
                  name: nameOf(only),
                })
              : t("feature.shopping.end.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("feature.shopping.end.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-1 text-sm">
          {sessions.map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              name={nameOf(session)}
            />
          ))}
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
