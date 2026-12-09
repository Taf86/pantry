import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ListSummary } from "@pantry/shared";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const SELECT_ID = "list-items-list";

export default function ListSelect({
  lists,
  value,
  onChange,
}: {
  lists: readonly ListSummary[];
  value: string;
  onChange: (listId: string) => void;
}) {
  const { t } = useTranslation();
  const items = useMemo(
    () => Object.fromEntries(lists.map((list) => [list.id, list.name])),
    [lists],
  );

  return (
    <Field className="max-w-md">
      <FieldLabel htmlFor={SELECT_ID}>{t("feature.listItems.list")}</FieldLabel>
      <Select
        items={items}
        value={value === "" ? null : value}
        onValueChange={(next) => {
          if (typeof next === "string" && next !== value) onChange(next);
        }}
      >
        <SelectTrigger id={SELECT_ID} className="w-full">
          <SelectValue placeholder={t("feature.listItems.listPlaceholder")} />
        </SelectTrigger>
        <SelectContent>
          {lists.map((list) => (
            <SelectItem key={list.id} value={list.id}>
              {list.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
