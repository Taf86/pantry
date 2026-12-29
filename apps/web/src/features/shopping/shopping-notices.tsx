import type { ClaimResult, ShoppingSession } from "@pantry/shared";
import { useQueryClient } from "@tanstack/react-query";
import { InfoIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { findListSummary } from "@/lib/cache";
import { formatTime } from "@/lib/dates";
import { dismissNotice } from "@/lib/shopping-cache";
import { useShoppingNotices } from "./use-shopping";

type Held = Extract<ClaimResult, { status: "held" }>;

const Notice = ({
  text,
  onDismiss,
}: {
  text: string;
  onDismiss: () => void;
}) => {
  const { t } = useTranslation();
  return (
    <Alert>
      <InfoIcon />
      <AlertDescription className="text-foreground">{text}</AlertDescription>
      <AlertAction>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("feature.shopping.notice.dismiss")}
          title={t("feature.shopping.notice.dismiss")}
          onClick={onDismiss}
        >
          <XIcon />
        </Button>
      </AlertAction>
    </Alert>
  );
};

/**
 * S5: how the user's sessions ended when someone, or something, else ended
 * them; and the lists a claim found taken meanwhile. Each stays until
 * dismissed: they are news, not errors.
 */
export default function ShoppingNotices({
  held = [],
  onDismissHeld,
}: {
  held?: readonly Held[];
  onDismissHeld?: (listId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const notices = useShoppingNotices().data ?? [];

  const listName = (listId: string) =>
    findListSummary(client, listId)?.name ?? t("feature.shopping.unknownList");

  const describe = (session: ShoppingSession): string => {
    const list = listName(session.listId);
    switch (session.endReason) {
      case "interrupted": {
        const time = formatTime(session.endedAt ?? new Date(), i18n.language);
        return session.endedByDisplayName
          ? t("feature.shopping.notice.interrupted", {
              name: session.endedByDisplayName,
              list,
              time,
            })
          : t("feature.shopping.notice.interruptedAnon", { list, time });
      }
      case "expired":
        return t("feature.shopping.notice.expired", { list });
      default:
        return t("feature.shopping.notice.revoked", { list });
    }
  };

  if (notices.length === 0 && held.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {notices.map((session) => (
        <Notice
          key={session.id}
          text={describe(session)}
          onDismiss={() => dismissNotice(client, session.id)}
        />
      ))}
      {held.map((result) => (
        <Notice
          key={result.listId}
          text={t("feature.shopping.held", {
            list: listName(result.listId),
            name: result.session.userDisplayName,
          })}
          onDismiss={() => onDismissHeld?.(result.listId)}
        />
      ))}
    </div>
  );
}
