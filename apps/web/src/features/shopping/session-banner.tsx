import {
  can,
  Permission,
  SHOPPING_HEARTBEAT_MS,
  type InterruptSessionInput,
  type ListSummary,
  type ShoppingSession,
} from "@pantry/shared";
import { useQuery } from "@tanstack/react-query";
import { ShoppingCartIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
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
import { Button } from "@/components/ui/button";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { useIsOnline } from "@/hooks/use-is-online";
import { keys } from "@/lib/keys";
import { MUTATION } from "@/lib/mutations";
import { trpc } from "@/lib/trpc";
import { useSeen } from "./use-shopping";

/**
 * When someone else is shopping the list, the shopper's last contact; the
 * session itself comes with the list, kept current by the realtime events.
 */
const useLastSeen = (session: ShoppingSession): ShoppingSession => {
  const fresh = useQuery({
    queryKey: keys.listShopper(session.listId),
    queryFn: () => trpc.shopping.active.query({ listId: session.listId }),
    refetchInterval: SHOPPING_HEARTBEAT_MS,
  });
  return fresh.data?.id === session.id ? fresh.data : session;
};

const Interrupt = ({ session }: { session: ShoppingSession }) => {
  const { t } = useTranslation();
  const online = useIsOnline();
  const [open, setOpen] = useState(false);
  const interrupt = useAppMutation<InterruptSessionInput>(
    MUTATION.shoppingInterrupt,
  );
  const name = session.userDisplayName;

  return (
    <>
      <Button
        variant="outline"
        size="xs"
        disabled={!online || interrupt.isPending}
        onClick={() => setOpen(true)}
      >
        {t("feature.shopping.banner.interrupt")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("feature.shopping.banner.interruptTitle", { name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("feature.shopping.banner.interruptDescription", { name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t("feature.shopping.banner.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!online}
              onClick={() => {
                interrupt.mutate({ sessionId: session.id });
                setOpen(false);
              }}
            >
              {t("feature.shopping.banner.interruptConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

const Others = ({
  session,
  canInterrupt,
}: {
  session: ShoppingSession;
  canInterrupt: boolean;
}) => {
  const { t } = useTranslation();
  const current = useLastSeen(session);
  const seen = useSeen(current);
  return (
    <Alert>
      <ShoppingCartIcon />
      <AlertDescription className="text-foreground">
        {t("feature.shopping.banner.other", {
          name: current.userDisplayName,
          seen,
        })}
      </AlertDescription>
      {canInterrupt && (
        <AlertAction>
          <Interrupt session={session} />
        </AlertAction>
      )}
    </Alert>
  );
};

/** S6: who is shopping the list, above its items. */
export default function SessionBanner({
  list,
  me,
}: {
  list: ListSummary;
  me: string | null;
}) {
  const { t } = useTranslation();
  const session = list.activeSession;
  if (!session) return null;

  if (session.userId === me) {
    return (
      <Alert>
        <ShoppingCartIcon />
        <AlertDescription className="text-foreground">
          {t("feature.shopping.banner.own")}
        </AlertDescription>
        <AlertAction>
          <Button
            variant="outline"
            size="xs"
            nativeButton={false}
            render={<Link to="/shopping/trip" />}
          >
            {t("feature.shopping.banner.goTo")}
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return (
    <Others
      session={session}
      canInterrupt={can(list.permissions, Permission.Manage)}
    />
  );
}
