import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { useSuggestionIndex } from "@/hooks/use-catalog";
import { MUTATION } from "@/lib/mutations";
import {
  FALLBACK_CATEGORY,
  MAX_ITEMS_PER_CREATE,
  splitItemTexts,
  suggestProducts,
  uuidv7,
  type CreateItemsInput,
  type ListItem,
  type Suggestion,
} from "@pantry/shared";
import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import {
  useMemo,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useListItems } from "../lists/common/use-lists";
import { useFormatMeasure } from "./format";

const INPUT_ID = "list-items-add";
const LISTBOX_ID = "list-items-suggestions";
const optionId = (index: number) => `${LISTBOX_ID}-${index}`;

/**
 * Free text, one item or several separated by commas or new lines. While a
 * single item is typed, products of the tenant's catalog are suggested, from
 * the copy on the device: picking one adds the item already linked to it, or,
 * when the list already has it, opens that item to change its quantity.
 * Enter without a highlighted suggestion adds the text as typed.
 */
export default function AddItemsForm({
  listId,
  onEditItem,
}: {
  listId: string;
  onEditItem: (itemId: string) => void;
}) {
  const { t } = useTranslation();
  const formatMeasure = useFormatMeasure();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const create = useAppMutation<CreateItemsInput>(MUTATION.itemCreate, {
    listId,
  });

  const index = useSuggestionIndex();
  const items = useListItems(listId).data;
  const inList = useMemo(() => {
    const byProduct = new Map<string, ListItem>();
    for (const item of items ?? []) {
      if (item.product?.id && !byProduct.has(item.product.id)) {
        byProduct.set(item.product.id, item);
      }
    }
    return byProduct;
  }, [items]);

  const suggestions = useMemo(
    () =>
      splitItemTexts(text).length === 1 ? suggestProducts(index, text) : [],
    [index, text],
  );
  const shown = open && suggestions.length > 0;

  const reset = () => {
    setText("");
    setOpen(false);
    setActive(-1);
  };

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

  const pick = (suggestion: Suggestion) => {
    const existing = inList.get(suggestion.product.id);
    if (existing) {
      onEditItem(existing.id);
    } else {
      create.mutate({
        mutationId: uuidv7(),
        listId,
        items: [
          {
            id: uuidv7(),
            rawText: text.trim(),
            productId: suggestion.product.id,
            quantity: suggestion.quantity,
            unitCode: suggestion.unitCode,
          },
        ],
      });
    }
    reset();
  };

  const submit = () => {
    if (add(text)) reset();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (suggestions.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setOpen(true);
      // From the input, down goes to the first, up to the last; past either
      // end, back to the input.
      setActive((current) => {
        const next = current + step;
        if (current === -1 && step === -1) return suggestions.length - 1;
        return next < 0 || next >= suggestions.length ? -1 : next;
      });
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const suggestion = shown && active >= 0 ? suggestions[active] : null;
      if (suggestion) pick(suggestion);
      else submit();
      return;
    }
    if (event.key === "Escape") {
      // Always: a search field would otherwise clear the text on Escape.
      event.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  /** A single-line input would flatten pasted lines: add them as they are. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    if (!/[\r\n]/.test(pasted)) return;
    event.preventDefault();
    add(pasted);
  };

  // Not a <form>, and type="search": otherwise iOS Safari and Chrome on
  // Android put their autofill bar (passwords, cards, addresses) over the
  // keyboard, whatever autocomplete says; search fields are never autofilled.
  // Enter and the button submit by hand instead.
  return (
    <div className="max-w-md">
      <Field>
        <FieldLabel htmlFor={INPUT_ID}>
          {t("feature.listItems.add.label")}
        </FieldLabel>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              id={INPUT_ID}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={shown}
              aria-controls={LISTBOX_ID}
              aria-activedescendant={
                shown && active >= 0 ? optionId(active) : undefined
              }
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setOpen(true);
                setActive(-1);
              }}
              onKeyDown={onKeyDown}
              onBlur={() => {
                setOpen(false);
                setActive(-1);
              }}
              onPaste={onPaste}
              placeholder={t("feature.listItems.add.placeholder")}
              type="search"
              autoComplete="off"
              enterKeyHint="done"
              className="[&::-webkit-search-cancel-button]:appearance-none"
              autoFocus
            />
            <ul
              id={LISTBOX_ID}
              role="listbox"
              aria-label={t("feature.listItems.suggestions.label")}
              hidden={!shown}
              className="absolute inset-x-0 top-full z-50 mt-1 border bg-popover py-1 text-popover-foreground shadow-md"
            >
              {suggestions.map((suggestion, at) => {
                const { product } = suggestion;
                const existing = inList.get(product.id);
                const measure = formatMeasure(
                  suggestion.quantity,
                  suggestion.unitCode,
                );
                const existingMeasure =
                  existing &&
                  formatMeasure(existing.quantity, existing.unitCode);
                return (
                  <li
                    key={product.id}
                    id={optionId(at)}
                    role="option"
                    aria-selected={at === active}
                    // Keeps the focus in the input, so blur does not close the
                    // list before the click lands.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick(suggestion)}
                    onMouseEnter={() => setActive(at)}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm",
                      at === active && "bg-accent text-accent-foreground",
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{product.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {t(
                          `category.${product.categoryCode ?? FALLBACK_CATEGORY}`,
                        )}
                      </span>
                    </span>
                    {existing ? (
                      <Badge variant="secondary">
                        {existingMeasure
                          ? t("feature.listItems.suggestions.inListWith", {
                              measure: existingMeasure,
                            })
                          : t("feature.listItems.suggestions.inList")}
                      </Badge>
                    ) : (
                      measure && (
                        <span className="shrink-0 text-muted-foreground">
                          {measure}
                        </span>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          <Button type="button" onClick={submit} disabled={text.trim() === ""}>
            <PlusIcon data-icon="inline-start" />
            {t("feature.listItems.add.submit")}
          </Button>
        </div>
        <FieldDescription>{t("feature.listItems.add.hint")}</FieldDescription>
      </Field>
    </div>
  );
}
