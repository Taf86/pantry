import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { itemName } from "@/lib/cache";
import { MUTATION } from "@/lib/mutations";
import { uuidv7, type DeleteItemInput, type ListItem } from "@pantry/shared";
import { CircleHelpIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFormatMeasure } from "./format";

export default function ItemRow({
  item,
  onEdit,
}: {
  item: ListItem;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const formatMeasure = useFormatMeasure();
  const remove = useAppMutation<DeleteItemInput>(MUTATION.itemDelete, {
    listId: item.listId,
  });

  const name = itemName(item);
  const measure = formatMeasure(item.quantity, item.unitCode);

  return (
    <li className="flex items-center gap-2 py-1.5">
      <button
        type="button"
        onClick={onEdit}
        className="flex min-w-0 flex-1 flex-col items-start text-start"
      >
        <span className="flex max-w-full items-center gap-1.5">
          <span className="truncate text-sm">{name}</span>
          {measure && (
            <span className="shrink-0 text-sm text-muted-foreground">
              {measure}
            </span>
          )}
          {item.resolution === "pending" && (
            <Spinner
              className="size-3 shrink-0 text-muted-foreground"
              aria-label={t("feature.listItems.status.pending")}
            />
          )}
          {item.resolution === "failed" && (
            <CircleHelpIcon
              className="size-3.5 shrink-0 text-muted-foreground"
              role="img"
              aria-label={t("feature.listItems.status.failed")}
            >
              <title>{t("feature.listItems.status.failed")}</title>
            </CircleHelpIcon>
          )}
        </span>
        {item.note && (
          <span className="max-w-full truncate text-xs text-muted-foreground">
            {item.note}
          </span>
        )}
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("feature.listItems.action.edit", { name })}
        title={t("feature.listItems.action.edit", { name })}
        onClick={onEdit}
      >
        <PencilIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("feature.listItems.action.delete", { name })}
        title={t("feature.listItems.action.delete", { name })}
        onClick={() =>
          remove.mutate({
            mutationId: uuidv7(),
            listId: item.listId,
            itemId: item.id,
          })
        }
      >
        <Trash2Icon />
      </Button>
    </li>
  );
}
