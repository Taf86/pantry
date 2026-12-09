import {
  createItemsInputSchema,
  deleteItemInputSchema,
  listIdInputSchema,
  updateItemInputSchema,
} from "@pantry/shared";

import {
  createItems,
  deleteItem,
  getItems,
  updateItem,
} from "../../services/items/items.service.js";
import { authedProcedure, router } from "../trpc.js";

export const itemsRouter = router({
  list: authedProcedure
    .input(listIdInputSchema)
    .query(({ ctx, input }) => getItems(ctx, ctx.user.id, input.listId)),

  create: authedProcedure
    .input(createItemsInputSchema)
    .mutation(({ ctx, input }) => createItems(ctx, ctx.user.id, input)),

  update: authedProcedure
    .input(updateItemInputSchema)
    .mutation(({ ctx, input }) => updateItem(ctx, ctx.user.id, input)),

  delete: authedProcedure
    .input(deleteItemInputSchema)
    .mutation(({ ctx, input }) => deleteItem(ctx, ctx.user.id, input)),
});
