import type { NextRequest } from "next/server";
import { withHub, withLocal } from "@/lib/server/local/routes";

/** What a batch would install. Starts nothing. */
export const GET = ({ nextUrl }: NextRequest) => withHub(async (local) => local.installPlan(nextUrl.searchParams.get("model")));

/** Starts the files that the user approved in the review. */
export const POST = (request: Request) =>
  withLocal(async (local) => {
    const { model, items, folder } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    local.install(model, items, folder);
  });
