import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAppMutation } from "@/hooks/use-app-mutation";
import { MUTATION } from "@/lib/mutations";
import { requiredString } from "@/lib/zod";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  CategoryCodes,
  MAX_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_QUANTITY,
  UnitCodes,
  findUnit,
  parseItemText,
  uuidv7,
  type CategoryCode,
  type ItemProductLink,
  type ListItem,
  type UnitCode,
  type UpdateItemInput,
  type UpdateProductInput,
} from "@pantry/shared";
import { useMemo } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { useTranslation } from "react-i18next";
import * as z from "zod";
import { parseQuantity, quantityText } from "./format";

/** Select values cannot be empty: this stands for "no unit" / "no category". */
const NONE = "none";

const FORM_ID = "edit-item-form";

/**
 * Quantity, unit and note belong to the item. Name and category belong to the
 * product: changing them renames or files the product for the whole tenant.
 * An item without a product gets a new one, named as typed here.
 */
export default function EditItemDialog({
  item,
  title,
  onClose,
}: {
  item: ListItem;
  title: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const updateItem = useAppMutation<UpdateItemInput>(MUTATION.itemUpdate, {
    listId: item.listId,
  });
  const updateProduct = useAppMutation<UpdateProductInput>(
    MUTATION.productUpdate,
  );

  /** Ids are known only once the server has answered. */
  const productId = item.product?.id || undefined;
  const currentName = item.product?.name ?? parseItemText(item.rawText).name;
  const currentCategory = item.product?.categoryCode ?? null;

  const formSchema = z
    .object({
      name: requiredString(t).max(MAX_NAME_LENGTH),
      categoryCode: z.string(),
      quantity: z.string(),
      unitCode: z.string(),
      note: z.string().max(MAX_NOTE_LENGTH),
    })
    .superRefine((values, ctx) => {
      const unitCode = values.unitCode === NONE ? null : values.unitCode;
      if (values.quantity.trim() === "") {
        if (unitCode) {
          ctx.addIssue({
            code: "custom",
            path: ["quantity"],
            message: t("feature.listItems.edit.unitNeedsQuantity"),
          });
        }
        return;
      }
      const quantity = parseQuantity(values.quantity);
      if (!(quantity > 0 && quantity <= MAX_QUANTITY)) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: t("feature.listItems.edit.quantityInvalid"),
        });
        return;
      }
      if (
        unitCode &&
        !Number.isInteger(quantity) &&
        !findUnit(unitCode as UnitCode).allowsDecimal
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: t("feature.listItems.edit.wholeQuantity"),
        });
      }
    });
  type Values = z.infer<typeof formSchema>;

  const defaultValues = useMemo<Values>(
    () => ({
      name: currentName,
      categoryCode: currentCategory ?? NONE,
      quantity: quantityText(item.quantity, i18n.resolvedLanguage),
      unitCode: item.unitCode ?? NONE,
      note: item.note ?? "",
    }),
    [currentName, currentCategory, item, i18n.resolvedLanguage],
  );

  const form = useForm<Values>({
    resolver: zodResolver(formSchema),
    defaultValues,
  });

  const categoryItems = useMemo(
    () => ({
      [NONE]: t("feature.listItems.edit.noCategory"),
      ...Object.fromEntries(
        CategoryCodes.map((code) => [code, t(`category.${code}`)]),
      ),
    }),
    [t],
  );
  const unitItems = useMemo(
    () => ({
      [NONE]: t("feature.listItems.edit.noUnit"),
      ...Object.fromEntries(UnitCodes.map((code) => [code, t(`unit.${code}`)])),
    }),
    [t],
  );

  const onValid: SubmitHandler<Values, unknown> = (values, event) => {
    event?.preventDefault();

    const quantityInput = values.quantity.trim();
    const quantity = quantityInput === "" ? null : parseQuantity(quantityInput);
    const unitCode =
      values.unitCode === NONE ? null : (values.unitCode as UnitCode);
    const note = values.note.trim() === "" ? null : values.note.trim();
    const name = values.name.trim();
    const categoryCode =
      values.categoryCode === NONE
        ? null
        : (values.categoryCode as CategoryCode);

    const measureChanged =
      quantity !== item.quantity || unitCode !== item.unitCode;
    const noteChanged = note !== item.note;
    const nameChanged = name !== currentName;
    const categoryChanged = categoryCode !== currentCategory;

    let product: ItemProductLink | undefined;
    if (nameChanged || categoryChanged) {
      if (productId) {
        updateProduct.mutate({
          mutationId: uuidv7(),
          productId,
          ...(nameChanged && { name }),
          ...(categoryChanged && { categoryCode }),
        });
      } else {
        product = { name, categoryCode };
      }
    }

    if (measureChanged || noteChanged || product) {
      updateItem.mutate({
        mutationId: uuidv7(),
        listId: item.listId,
        itemId: item.id,
        ...(measureChanged && { quantity, unitCode }),
        ...(noteChanged && { note }),
        ...(product && { product }),
      });
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="truncate">{title}</DialogTitle>
          <DialogDescription>
            {t(
              productId
                ? "feature.listItems.edit.productHint"
                : "feature.listItems.edit.newProductHint",
            )}
          </DialogDescription>
        </DialogHeader>

        <form id={FORM_ID} onSubmit={(e) => void form.handleSubmit(onValid)(e)}>
          <FieldGroup>
            <FormField
              name="name"
              control={form.control}
              label={t("feature.listItems.edit.name")}
            >
              {({ field, invalid }) => (
                <Input
                  {...field}
                  id={field.name}
                  aria-invalid={invalid}
                  autoComplete="off"
                  enterKeyHint="next"
                />
              )}
            </FormField>

            <FormField
              name="categoryCode"
              control={form.control}
              label={t("feature.listItems.edit.category")}
            >
              {({ field, invalid }) => (
                <Select
                  items={categoryItems}
                  value={field.value}
                  onValueChange={(next) => field.onChange(next ?? NONE)}
                >
                  <SelectTrigger
                    id={field.name}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    aria-invalid={invalid}
                    className="w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(categoryItems).map(([code, label]) => (
                      <SelectItem key={code} value={code}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormField>

            <div className="grid grid-cols-2 gap-3">
              <FormField
                name="quantity"
                control={form.control}
                label={t("feature.listItems.edit.quantity")}
              >
                {({ field, invalid }) => (
                  <Input
                    {...field}
                    id={field.name}
                    aria-invalid={invalid}
                    inputMode="decimal"
                    autoComplete="off"
                    enterKeyHint="next"
                  />
                )}
              </FormField>

              <FormField
                name="unitCode"
                control={form.control}
                label={t("feature.listItems.edit.unit")}
              >
                {({ field, invalid }) => (
                  <Select
                    items={unitItems}
                    value={field.value}
                    onValueChange={(next) => field.onChange(next ?? NONE)}
                  >
                    <SelectTrigger
                      id={field.name}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      aria-invalid={invalid}
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(unitItems).map(([code, label]) => (
                        <SelectItem key={code} value={code}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </FormField>
            </div>

            <FormField
              name="note"
              control={form.control}
              label={t("feature.listItems.edit.note")}
            >
              {({ field, invalid }) => (
                <Input
                  {...field}
                  id={field.name}
                  aria-invalid={invalid}
                  placeholder={t("feature.listItems.edit.notePlaceholder")}
                  autoComplete="off"
                />
              )}
            </FormField>
          </FieldGroup>
        </form>

        <DialogFooter>
          <DialogClose>{t("feature.listItems.edit.cancel")}</DialogClose>
          <Button type="submit" form={FORM_ID}>
            {t("feature.listItems.edit.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
