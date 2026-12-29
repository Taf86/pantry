import type { ShoppingSession } from "@pantry/shared";
import { useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import EndDialog from "./end-dialog";

/** Ends the whole trip, all of its sessions, after a confirmation. */
export default function EndTripButton({
  sessions,
  onEnded,
  variant = "outline",
}: {
  sessions: readonly ShoppingSession[];
  onEnded?: () => void;
  variant?: ComponentProps<typeof Button>["variant"];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        {t("feature.shopping.end.action")}
      </Button>
      <EndDialog
        open={open}
        onOpenChange={setOpen}
        sessions={sessions}
        onEnded={onEnded}
      />
    </>
  );
}
