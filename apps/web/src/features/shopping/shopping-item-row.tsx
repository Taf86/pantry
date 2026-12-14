import { uuidv7, type CheckItemInput, type ListItem } from "@pantry/shared";
import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/ui/spinner";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { itemName } from "@/lib/cache";
import { MUTATION } from "@/lib/mutations";
import { cn } from "@/lib/utils";
import { useFormatMeasure } from "../list-items/format";

/** One item while shopping: a tap on the whole row puts it in the cart. */
export default function ShoppingItemRow({
  item,
  sessionId,
  listName,
}: {
  item: ListItem;
  sessionId: string;
  /** Shown only when more than one list is being shopped. */
  listName?: string | undefined;
}) {
  const { t } = useTranslation();
  const formatMeasure = useFormatMeasure();
  const scope = { listId: item.listId };
  const check = useAppMutation<CheckItemInput>(MUTATION.itemCheck, scope);
  const uncheck = useAppMutation<CheckItemInput>(MUTATION.itemUncheck, scope);

  const name = itemName(item);
  const measure = formatMeasure(item.quantity, item.unitCode);
  const checked = item.checkedAt !== null;

  const toggle = () => {
    (checked ? uncheck : check).mutate({
      mutationId: uuidv7(),
      listId: item.listId,
      itemId: item.id,
      sessionId,
    });
  };

  return (
    <li>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={checked}
        aria-label={
          checked
            ? t("feature.shopping.uncheck", { name })
            : t("feature.shopping.check", { name })
        }
        className="flex min-h-12 w-full touch-manipulation items-center gap-3 py-2 text-start"
      >
        <span
          aria-hidden
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full border-2",
            checked
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input",
          )}
        >
          {checked && <CheckIcon className="size-4" />}
        </span>
        <span
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            checked && "text-muted-foreground line-through",
          )}
        >
          <span className="flex max-w-full items-center gap-1.5">
            <span className="truncate">{name}</span>
            {measure && (
              <span className="shrink-0 text-muted-foreground">{measure}</span>
            )}
            {item.resolution === "pending" && (
              <Spinner
                className="size-3 shrink-0 text-muted-foreground"
                aria-label={t("feature.listItems.status.pending")}
              />
            )}
          </span>
          {item.note && (
            <span className="max-w-full truncate text-xs text-muted-foreground">
              {item.note}
            </span>
          )}
        </span>
        {listName && (
          <span className="max-w-[35%] shrink-0 truncate text-xs text-muted-foreground">
            {listName}
          </span>
        )}
      </button>
    </li>
  );
}
