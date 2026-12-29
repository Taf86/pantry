import {
  claimInputSchema,
  endSessionInputSchema,
  heartbeatInputSchema,
  interruptSessionInputSchema,
  listIdInputSchema,
  mySessionsInputSchema,
  sessionPurchasesInputSchema,
} from "@pantry/shared";

import {
  recentSessions,
  sessionPurchases,
} from "../../services/shopping/purchases.js";
import {
  activeSession,
  claimLists,
  endSession,
  heartbeat,
  interruptSession,
  mySessions,
} from "../../services/shopping/shopping.service.js";
import { authedProcedure, router } from "../trpc.js";

export const shoppingRouter = router({
  claim: authedProcedure
    .input(claimInputSchema)
    .mutation(({ ctx, input }) => claimLists(ctx, ctx.user.id, input)),

  heartbeat: authedProcedure
    .input(heartbeatInputSchema)
    .mutation(({ ctx, input }) => heartbeat(ctx, ctx.user.id, input)),

  end: authedProcedure
    .input(endSessionInputSchema)
    .mutation(({ ctx, input }) => endSession(ctx, ctx.user.id, input)),

  interrupt: authedProcedure
    .input(interruptSessionInputSchema)
    .mutation(({ ctx, input }) => interruptSession(ctx, ctx.user.id, input)),

  mine: authedProcedure
    .input(mySessionsInputSchema)
    .query(({ ctx, input }) => mySessions(ctx, ctx.user.id, input)),

  active: authedProcedure
    .input(listIdInputSchema)
    .query(({ ctx, input }) => activeSession(ctx, ctx.user.id, input.listId)),

  recent: authedProcedure.query(({ ctx }) => recentSessions(ctx, ctx.user.id)),

  purchases: authedProcedure
    .input(sessionPurchasesInputSchema)
    .query(({ ctx, input }) => sessionPurchases(ctx, ctx.user.id, input)),
});
