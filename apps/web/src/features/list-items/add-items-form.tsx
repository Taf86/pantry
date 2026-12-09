import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { MUTATION } from "@/lib/mutations";
import {
  MAX_ITEMS_PER_CREATE,
  splitItemTexts,
  uuidv7,
  type CreateItemsInput,
} from "@pantry/shared";
import { PlusIcon } from "lucide-react";
import { useState, type ClipboardEvent, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

const INPUT_ID = "list-items-add";

/**
 * Free text, one item or several separated by commas or new lines. Quantity
 * and unit are read from the text by the shared parser, on the client for the
 * optimistic item and again on the server.
 */
export default function AddItemsForm({ listId }: { listId: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const create = useAppMutation<CreateItemsInput>(MUTATION.itemCreate, {
    listId,
  });

  const add = (value: string): boolean => {
    const texts = splitItemTexts(value);
    for (let at = 0; at < texts.length; at += MAX_ITEMS_PER_CREATE) {
      create.mutate({
        mutationId: uuidv7(),
        listId,
        items: texts
          .slice(at, at + MAX_ITEMS_PER_CREATE)
          .map((rawText) => ({ id: uuidv7(), rawText })),
      });
    }
    return texts.length > 0;
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (add(text)) setText("");
  };

  /** A single-line input would flatten pasted lines: add them as they are. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (!/[\r\n]/.test(pasted)) return;
    event.preventDefault();
    add(pasted);
  };

  return (
    <form onSubmit={onSubmit} className="max-w-md">
      <Field>
        <FieldLabel htmlFor={INPUT_ID}>
          {t("feature.listItems.add.label")}
        </FieldLabel>
        <div className="flex gap-2">
          <Input
            id={INPUT_ID}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onPaste={onPaste}
            placeholder={t("feature.listItems.add.placeholder")}
            autoComplete="off"
            enterKeyHint="done"
            autoFocus
          />
          <Button type="submit" disabled={text.trim() === ""}>
            <PlusIcon data-icon="inline-start" />
            {t("feature.listItems.add.submit")}
          </Button>
        </div>
        <FieldDescription>{t("feature.listItems.add.hint")}</FieldDescription>
      </Field>
    </form>
  );
}
