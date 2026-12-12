import {
  syncCatalogInputSchema,
  updateProductInputSchema,
} from "@pantry/shared";

import { getLookups } from "../../services/catalog/catalog.service.js";
import {
  syncCatalog,
  updateProduct,
} from "../../services/catalog/products.service.js";
import { authedProcedure, router } from "../trpc.js";

export const catalogRouter = router({
  lookups: authedProcedure.query(({ ctx }) => getLookups(ctx)),

  products: router({
    sync: authedProcedure
      .input(syncCatalogInputSchema)
      .query(({ ctx, input }) => syncCatalog(ctx, ctx.user.id, input)),

    update: authedProcedure
      .input(updateProductInputSchema)
      .mutation(({ ctx, input }) => updateProduct(ctx, ctx.user.id, input)),
  }),
});
